import { nostrekaTetClient as tet, type TetCatalog, type TetThreadRef } from "./tetClient";

/** Whether the person stopped a conversation from looking decisions up. An older home has no such choice. */
export function lookupOffIn(
  catalog: Pick<TetCatalog, "lookupOff"> | null | undefined,
  thread: TetThreadRef | "tet",
): boolean | undefined {
  const off = catalog?.lookupOff;
  if (!off) return undefined;
  if (thread === "tet") return off.tet;
  return off.threads.some(
    ({ environmentId, threadId }) =>
      environmentId === thread.environmentId && threadId === thread.threadId,
  );
}

export async function setLookupOff(thread: TetThreadRef | "tet", off: boolean) {
  const ref =
    thread === "tet"
      ? undefined
      : { source: "seszat", environmentId: thread.environmentId, threadId: thread.threadId };
  await tet.call("conversationLookup", "personal", { ...(ref ? { ref } : {}), off });
  // The home has the choice by now, so a list that fails to load is no failure of the switch.
  await tet.refreshCatalog().catch(() => undefined);
}
