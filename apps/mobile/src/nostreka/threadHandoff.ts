import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  ThreadHandoffError,
  ThreadId,
  type ThreadHandoffOption,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";

import { appAtomRegistry } from "../state/atom-registry";
import { environmentServerConfigsAtom } from "../state/server";
import { threadHandoffEnvironment } from "../state/threadHandoff";
import { environmentThreadShells } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { handoffArrived, handoffBlock } from "./shell";
import { useAtomValue } from "@effect/atom-react";
import {
  isTetConflict,
  nostrekaTetClient as tet,
  threadSpaceId,
  type TetHandoff,
} from "./tetClient";

const isHandoffError = Schema.is(ThreadHandoffError);

const reservesAtom = Atom.family((environmentId: string) =>
  Atom.make(
    (get) =>
      get(environmentServerConfigsAtom).get(EnvironmentId.make(environmentId))?.environment
        .capabilities.threadHandoffReservation === true,
  ),
);

function useBlockText() {
  const gt = useGT();
  return (block: ReturnType<typeof handoffBlock>) =>
    block === "tet-offline"
      ? gt`Tet has to be online before this thread can move.`
      : block === "host-update"
        ? gt`This thread is in another Space than Personal. Update Nostreka AI on its computer to move it.`
        : null;
}

/** Why this thread cannot move now, in words, or null. */
export function useHandoffBlocked(environmentId: string, threadId: string): string | null {
  const spaceId = useSyncExternalStore(tet.subscribe, () =>
    threadSpaceId(tet.getSnapshot(), environmentId, threadId),
  );
  const text = useBlockText();
  return text(handoffBlock(spaceId, useAtomValue(reservesAtom(environmentId))));
}

/** Why a computer cannot take the thread as it is, in the app's language when the host names it. */
export function useHandoffReason() {
  const gt = useGT();
  const reasons = new Map([
    ["link_expired", gt`The link to this machine expired.`],
    ["not_answering", gt`Not answering right now.`],
    ["read_only", gt`This link is read-only, so nothing can be moved over it.`],
    [
      "no_commit",
      gt`This thread's folder is not a Git repository with a commit, so it cannot move.`,
    ],
    ["project_missing", gt`This thread's project is not there yet.`],
    ["several_projects", gt`Several projects there have this repository. Choose one.`],
    ["full_access_required", gt`Adding the project needs a full-access link.`],
    ["choose_project", gt`Choose the destination project for this thread.`],
  ]);
  return ({ reason, reasonCode }: Pick<ThreadHandoffOption, "reason" | "reasonCode">) =>
    reason === null ? null : (reasons.get(reasonCode ?? "") ?? reason);
}

const finishing = new Set<string>();

/** Tells Tet how a reserved move ended. An unanswered call is repeated while the catalog lists it. */
async function finish(reservation: TetHandoff, arrived: boolean) {
  if (finishing.has(reservation.handoffId)) return;
  finishing.add(reservation.handoffId);
  await tet.finishHandoff(reservation, arrived).catch(() => undefined);
  finishing.delete(reservation.handoffId);
}

/** Starts a move, first giving a thread outside Personal its place in the same Space there. */
export function useStartHandoff() {
  const gt = useGT();
  const text = useBlockText();
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  return async (
    target: Parameters<typeof start>[0],
  ): Promise<Awaited<ReturnType<typeof start>>> => {
    const { environmentId, input } = target;
    const refuse = (message: string) =>
      AsyncResult.fail(new ThreadHandoffError({ reason: "refused", message }));
    const spaceId = threadSpaceId(tet.getSnapshot(), environmentId, input.threadId);
    const blocked = text(handoffBlock(spaceId, appAtomRegistry.get(reservesAtom(environmentId))));
    if (blocked !== null || spaceId === null) return refuse(blocked ?? "");
    if (spaceId === "personal") return start(target);
    let reservation: Awaited<ReturnType<typeof tet.reserveHandoff>>;
    try {
      reservation = await tet.reserveHandoff(spaceId, input.environmentId, {
        environmentId,
        threadId: input.threadId,
      });
    } catch (error) {
      return refuse(
        isTetConflict(error)
          ? gt`The thread's Space changed. Try again.`
          : gt`Tet could not keep this thread in its Space, so it was not moved. Try again.`,
      );
    }
    if (reservation === null)
      return refuse(gt`Update Nostreka AI on the computer where Tet runs to move this thread.`);
    const result = await start({
      environmentId,
      input: {
        ...input,
        handoffId: reservation.handoffId,
        ...(reservation.excludePersonalGuidance ? { excludePersonalGuidance: true as const } : {}),
      },
    });
    if (result._tag === "Success") {
      const arrived = handoffArrived(result.value, reservation);
      if (arrived !== undefined) void finish(reservation, arrived);
    } else {
      // A refusal comes before anything leaves. Any other error can hide a move that went through,
      // so the thread itself answers for it below.
      const error = squashAtomCommandFailure(result);
      if (isHandoffError(error) && error.reason !== "failed") void finish(reservation, false);
    }
    return result;
  };
}

/** Finishes reserved moves once their thread shows the end, also those this app lost sight of. */
export function installHandoffReservations() {
  const openHandoffs = () => tet.getSnapshot().catalog?.handoffs;
  const catalogAtom = Atom.make(openHandoffs()).pipe(Atom.keepAlive);
  const unfollow = tet.subscribe(() => appAtomRegistry.set(catalogAtom, openHandoffs()));
  const endedAtom = Atom.make((get) =>
    (get(catalogAtom) ?? []).flatMap((reservation) => {
      const { environmentId, threadId } = reservation.handoffFrom;
      const shell = get(
        environmentThreadShells.threadShellAtom({
          environmentId: EnvironmentId.make(environmentId),
          threadId: ThreadId.make(threadId),
        }),
      );
      const arrived = handoffArrived(shell?.handoff, reservation);
      return arrived === undefined ? [] : [{ reservation, arrived }];
    }),
  );
  const unsubscribe = appAtomRegistry.subscribe(
    endedAtom,
    (ended) => {
      for (const { reservation, arrived } of ended) void finish(reservation, arrived);
    },
    { immediate: true },
  );
  return () => {
    unfollow();
    unsubscribe();
  };
}
