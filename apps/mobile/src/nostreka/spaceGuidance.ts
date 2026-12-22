import type { OrchestrationMessageContext } from "@t3tools/contracts";
import { isTetContactThreadIn, nostrekaTetClient } from "./tetClient";

/**
 * Leaves the person's own rules out of a message to a Space kept apart, as the desktop does.
 * `thread` is the conversation's root, which is what the home places in a Space.
 * Decided when the message leaves, since the thread can move while it waits in the outbox.
 */
export function withSpaceGuidance(
  thread: { readonly environmentId: string; readonly threadId: string },
  context: OrchestrationMessageContext | undefined,
): OrchestrationMessageContext | undefined {
  const { isolatedThreads } = nostrekaTetClient.getSnapshot();
  if (!isTetContactThreadIn(isolatedThreads, thread.environmentId, thread.threadId)) return context;
  return { version: 1, records: [], ...context, excludePersonalGuidance: true };
}
