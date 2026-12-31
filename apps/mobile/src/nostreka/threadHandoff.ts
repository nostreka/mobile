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
import { orchestrationEnvironment } from "../state/orchestration";
import { environmentServerConfigsAtom } from "../state/server";
import { environmentShell } from "../state/shell";
import { threadHandoffEnvironment } from "../state/threadHandoff";
import { environmentThreadShells } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { handoffAbandoned, handoffArrived, type handoffBlock } from "./shell";
import { handoffOf } from "./threadPlace";
import { useAtomValue } from "@effect/atom-react";
import {
  isTetConflict,
  nostrekaTetClient as tet,
  type TetHandoff,
  type TetOpenHandoff,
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
    block === "tet-conversation"
      ? gt`Tet's own conversation stays on the computer where Tet runs.`
      : block === "tet-offline"
        ? gt`Tet has to be online before this thread can move.`
        : block === "host-update"
          ? gt`This thread is in another Space than Personal. Update Nostreka AI on its computer to move it.`
          : block === "follows-thread"
            ? gt`This thread stays with its main thread, in the same Space. Move the main thread instead.`
            : null;
}

/** Tet's own conversation lives with Tet, so it never moves. */
export const useIsTetConversation = (environmentId: string | null, threadId: string | null) =>
  useSyncExternalStore(
    tet.subscribe,
    () =>
      environmentId !== null &&
      threadId !== null &&
      tet.isTetContactThread(environmentId, threadId),
  );

/** Why this thread cannot move now, in words, or null. */
export function useHandoffBlocked(environmentId: EnvironmentId, threadId: ThreadId): string | null {
  const text = useBlockText();
  const reserves = useAtomValue(reservesAtom(environmentId));
  return text(
    useSyncExternalStore(
      tet.subscribe,
      () => handoffOf({ environmentId, threadId }, reserves).block,
    ),
  );
}

/** Why a computer cannot take the thread as it is, in the app's language when the host names it. */
export function useHandoffReason() {
  const gt = useGT();
  const needsFullAccess = gt`Adding the project needs a full-access link.`;
  const reasons = new Map([
    ["link_expired", gt`The link to this computer expired.`],
    ["not_answering", gt`Not answering right now.`],
    ["read_only", gt`This link is read-only, so nothing can be moved over it.`],
    [
      "no_commit",
      gt`This thread's folder is not a Git repository with a commit, so it cannot move.`,
    ],
    ["project_missing", gt`This thread's project is not there yet.`],
    ["several_projects", gt`Several projects there have this repository. Choose one.`],
    ["full_access_required", needsFullAccess],
    // The same reason from a host that sends no code.
    ["Adding a project requires a full-access link.", needsFullAccess],
    ["choose_project", gt`Choose the destination project for this thread.`],
  ]);
  return ({ reason, reasonCode }: Pick<ThreadHandoffOption, "reason" | "reasonCode">) =>
    reason === null ? null : (reasons.get(reasonCode ?? reason) ?? reason);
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
    const ref = { environmentId, threadId: input.threadId };
    // Only the shell says whether the thread follows another one, and with it which Space it is in.
    if (!appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref)))
      return refuse(gt`This thread was deleted or is no longer available.`);
    const reserves = appAtomRegistry.get(reservesAtom(environmentId));
    const { spaceId, block } = handoffOf(ref, reserves);
    const blocked = text(block);
    if (blocked !== null || spaceId === null) return refuse(blocked ?? "");
    const carriesProject = tet.hasProject(ref);
    if (spaceId === "personal" && !(reserves && (tet.continuesImport(ref) || carriesProject)))
      return start(target);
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

/** Moves seen waiting on a connected computer. Going away from there means they were cancelled. */
const pending = new Set<string>();

function outcome(get: Atom.AtomContext, reservation: TetOpenHandoff): boolean | undefined {
  const sourceId = EnvironmentId.make(reservation.handoffFrom.environmentId);
  const targetId = EnvironmentId.make(reservation.environmentId);
  const threadId = ThreadId.make(reservation.threadId);
  const isLive = (id: EnvironmentId) => get(environmentShell.statusAtom(id)) === "live";
  const shell = get(
    environmentThreadShells.threadShellAtom({
      environmentId: sourceId,
      threadId: ThreadId.make(reservation.handoffFrom.threadId),
    }),
  );
  const arrived = handoffArrived(shell?.handoff, reservation);
  if (arrived !== undefined) return arrived;
  const source = shell && isLive(sourceId) ? shell : undefined;
  if (source?.handoff?.handoffId === reservation.handoffId && source.handoff.state === "pending")
    pending.add(reservation.handoffId);
  const now = Date.now();
  if (now < reservation.expires) {
    const timer = setTimeout(() => get.refreshSelf(), reservation.expires - now);
    get.addFinalizer(() => clearTimeout(timer));
  }
  return handoffAbandoned(source, reservation, pending.has(reservation.handoffId), now, () => {
    if (!isLive(targetId)) return undefined;
    // The list on the phone leaves old and archived threads out. This asks the computer itself.
    const titles = get(
      orchestrationEnvironment.threadTitles({
        environmentId: targetId,
        input: { threadIds: [threadId] },
      }),
    );
    return AsyncResult.isSuccess(titles) && !titles.waiting ? threadId in titles.value : undefined;
  });
}

/** Finishes reserved moves once their end is certain, also those this app lost sight of. */
export function installHandoffReservations() {
  const openHandoffs = () => tet.getSnapshot().catalog?.handoffs;
  const catalogAtom = Atom.make(openHandoffs()).pipe(Atom.keepAlive);
  const unfollow = tet.subscribe(() => appAtomRegistry.set(catalogAtom, openHandoffs()));
  const endedAtom = Atom.make((get) =>
    (get(catalogAtom) ?? []).flatMap((reservation) => {
      const arrived = outcome(get, reservation);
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
