import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import {
  isListedThreadLineage,
  ThreadId,
  type EnvironmentId,
  type OrchestrationMessageContext,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { AsyncResult } from "effect/reactivity";

import { appAtomRegistry } from "../state/atom-registry";
import { environmentThreadShells } from "../state/threads";
import { handoffBlock } from "./shell";
import { TetAccessError, withSpaceGuidance } from "./spaceGuidance";
import { nostrekaTetClient, type TetThreadRef } from "./tetClient";

type Placed = Pick<EnvironmentThreadShell, "environmentId" | "id" | "lineage" | "delegatedFrom">;

/**
 * The thread whose Space counts, by the home's own rule: side threads and subagents follow the
 * thread they came from. A fork has its own Space, although its `rootThreadId` is its source's.
 */
export function placedThread(thread: Placed) {
  const seen = new Set<string>();
  for (let current = thread; ;) {
    const { environmentId, id, lineage, delegatedFrom } = current;
    const parentId = isListedThreadLineage(lineage) ? null : lineage.parentThreadId;
    const parent = delegatedFrom
      ? { environmentId: delegatedFrom.environmentId, threadId: delegatedFrom.threadId }
      : parentId && { environmentId, threadId: parentId };
    if (!parent || seen.has(id)) return { environmentId, threadId: id };
    seen.add(id);
    const shell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(parent));
    if (!shell) return parent;
    current = shell;
  }
}

/** `placedThread` for a thread known by its ID. A new or archived one has no shell here. */
export function placeOf(ref: ScopedThreadRef): TetThreadRef {
  const shell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  return shell ? placedThread(shell) : ref;
}

/** A fork goes where the thread on screen is, although its reply may be inherited from another. */
export const forkPlace = ({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectedItem: { readonly sourceThreadId: ThreadId };
}) => placeOf({ environmentId, threadId });

/** The Space a thread takes along to another computer, and what keeps it here instead, or null. */
export function handoffOf(ref: ScopedThreadRef, hostReserves: boolean) {
  const place = placeOf(ref);
  const spaceId = nostrekaTetClient.spaceToMoveWith(place);
  const isTet = nostrekaTetClient.isTetContactThread(ref.environmentId, ref.threadId);
  const follows = place.threadId !== ref.threadId || place.environmentId !== ref.environmentId;
  return { spaceId, block: handoffBlock(spaceId, hostReserves, isTet, follows) };
}

type Leaving = {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly threadId: ThreadId;
    readonly message?: { readonly context?: OrchestrationMessageContext | undefined };
  };
};

/**
 * A command that makes a thread work, run by the rules its Space has at that moment. They can change
 * during any wait before it, so callers need not ask on their own.
 */
export const bySpaceRules =
  <Request extends Leaving, A, E>(
    command: (request: Request) => Promise<AtomCommandResult<A, E>>,
  ) =>
  async (request: Request): Promise<AtomCommandResult<A, E | TetAccessError>> => {
    const { environmentId, input } = request;
    const place = placeOf({ environmentId, threadId: input.threadId });
    if (nostrekaTetClient.messageRules(place) === "refused")
      return AsyncResult.fail(new TetAccessError());
    if (!input.message) return command(request);
    const context = withSpaceGuidance(place, input.message.context);
    return command(
      context
        ? { ...request, input: { ...input, message: { ...input.message, context } } }
        : request,
    );
  };

/** Whether a thread takes no messages, since access to the Tet that had it in an isolated Space ended. */
export function refusesThread(thread: Placed) {
  return nostrekaTetClient.messageRules(placedThread(thread)) === "refused";
}

/** The ID for a thread that carries on the one at `place`: the home's, or `own` for Personal. */
export async function continuationId(place: TetThreadRef, own: string) {
  return ThreadId.make((await nostrekaTetClient.reserveBeside(place)) ?? own);
}
