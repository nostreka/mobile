import type { MessageId, RunId, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { resolveUserMessagePresentation } from "../userMessage.ts";
import { parseThreadKey, threadKey } from "./entities.ts";
import {
  type EnvironmentThreadShell,
  type ThreadRunSummary,
  threadRuntimeIsActive,
  type ThreadStructure,
} from "./models.ts";
import { deriveThreadStructureRuntime } from "./threadExecution.ts";
import type { EnvironmentThreadStatus } from "./threadState.ts";

type OpeningMessage = Parameters<typeof resolveUserMessagePresentation>[0] & {
  readonly id: MessageId;
};

/**
 * The message a thread opens at: the last one the person wrote, so the answer reads from its
 * start. What arrived without them asking opens at its own first message, where the line stands.
 */
export function openingMessageId(
  messages: ReadonlyArray<OpeningMessage>,
  newsId: MessageId | null,
): MessageId | null {
  const news = newsId === null ? -1 : messages.findIndex(({ id }) => id === newsId);
  const asked = (news === -1 ? messages : messages.slice(0, news)).findLast(
    ({ role }) => role === "user",
  );
  if (news === -1) return asked?.id ?? null;
  return asked && resolveUserMessagePresentation(asked).attribution === null ? asked.id : newsId;
}

/**
 * Whether the loaded thread has the turn its list row shows, and its end. A thread left a moment
 * ago reopens as live before it hears what it missed.
 */
export function hasListedRun(
  runs: ReadonlyArray<{ readonly id: RunId; readonly completedAt: unknown }>,
  listed: Pick<ThreadRunSummary, "runId" | "completedAt"> | null,
): boolean {
  if (listed === null) return true;
  const run = runs.find(({ id }) => id === listed.runId);
  return run !== undefined && (listed.completedAt === null || run.completedAt !== null);
}

/**
 * What an open thread does now, or null while it shows only what this device kept of it. It comes
 * with the rows; a screen's own props can still describe the kept thread when they arrive.
 */
export function createThreadCurrentAtom(atoms: {
  readonly statusAtom: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThreadStatus>;
  readonly quietThreadAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<{ readonly projection: ThreadStructure } | null>;
  readonly threadShellAtom: (
    ref: ScopedThreadRef,
  ) => Atom.Atom<Pick<
    EnvironmentThreadShell,
    "latestRun" | "hasPendingApprovals" | "hasPendingUserInput"
  > | null>;
}) {
  const family = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    return Atom.make((get): "idle" | "busy" | null => {
      const projection = get(atoms.quietThreadAtom(ref))?.projection;
      if (get(atoms.statusAtom(ref)) !== "live" || !projection) return null;
      const shell = get(atoms.threadShellAtom(ref));
      if (!hasListedRun(projection.runs, shell?.latestRun ?? null)) return null;
      return threadRuntimeIsActive(deriveThreadStructureRuntime(projection)) ||
        projection.runtimeRequests.some((request) => request.status === "pending") ||
        shell?.hasPendingApprovals === true ||
        shell?.hasPendingUserInput === true
        ? "busy"
        : "idle";
    }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`thread-current:${key}`));
  });
  return (ref: ScopedThreadRef) => family(threadKey(ref));
}

export interface ThreadOpening {
  /** Null opens at the end. */
  readonly messageId: MessageId | null;
  readonly isFinal: boolean;
}

/**
 * Where to open now, or null to leave the list alone. Rows from the cache place it for the time
 * being; the first live ones decide, unless the person took over the position before they came.
 */
export function nextThreadOpening(
  current: ThreadOpening | null,
  next: {
    readonly messageId: MessageId | null;
    readonly isLive: boolean;
    readonly isTakenOver: boolean;
  },
): ThreadOpening | null {
  const { messageId, isLive, isTakenOver } = next;
  if (current === null) return { messageId, isFinal: isLive || isTakenOver };
  if (current.isFinal || isTakenOver || !isLive) return null;
  return { messageId, isFinal: true };
}
