import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isListedThreadLineage, ThreadId } from "@t3tools/contracts";

import { appAtomRegistry } from "../state/atom-registry";
import { environmentThreadShells } from "../state/threads";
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

/** Whether a thread takes no messages, since access to the Tet that had it in a closed Space ended. */
export function refusesThread(thread: Placed) {
  const { environmentId, threadId } = placedThread(thread);
  return nostrekaTetClient.refusesMessages(environmentId, threadId);
}

/** The ID for a thread that carries on the one at `place`: the home's, or `own` for Personal. */
export async function continuationId(place: TetThreadRef, own: string) {
  return ThreadId.make((await nostrekaTetClient.reserveBeside(place)) ?? own);
}
