import type { OrchestrationMessageContext } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { isTetContactThreadIn, nostrekaTetClient } from "./tetClient";

/**
 * Leaves the person's own rules out of a message to a Space kept apart, as the desktop does.
 * `thread` is the conversation's root, which is what the home places in a Space.
 * Decided when the message leaves, since the thread can move while it waits in the outbox.
 */
export function withSpaceGuidance(
  thread: { readonly environmentId: string; readonly threadId: string },
  context: OrchestrationMessageContext | undefined,
  /** Where a new thread is meant to be, since the home may not list it yet. */
  spaceId?: string,
): OrchestrationMessageContext | undefined {
  const { catalog, isolatedThreads } = nostrekaTetClient.getSnapshot();
  const space = spaceId && catalog?.spaces.find(({ id }) => id === spaceId);
  const isolated = space && (space.archived || space.seesOthers === false);
  if (!isolated && !isTetContactThreadIn(isolatedThreads, thread.environmentId, thread.threadId))
    return context;
  return { version: 1, records: [], ...context, excludePersonalGuidance: true };
}

/** Why a thread takes no messages any more: Tet had it in a closed Space, and its access ended. */
export const NO_TET_ACCESS = msg(
  "This device no longer has access to Tet, which keeps this thread in its Space. Add access to write here.",
);

/** Why a thread that carries on another one did not start: nobody confirmed its Space. */
export const NO_TET_ANSWER = msg(
  "Tet could not keep the new thread in the same Space, so it was not started. Try again.",
);
