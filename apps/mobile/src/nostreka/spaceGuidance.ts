import { markedTextEnglish, type MarkedText } from "@t3tools/client-runtime/errors";
import type { OrchestrationMessageContext } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";
import { nostrekaTetClient } from "./tetClient";

/**
 * Leaves the person's own rules out of a message to an archived or unknown Space, as the desktop
 * does. A Space that is only kept apart from the others still gets them.
 * `thread` is the one the home places in a Space, as `placedThread` finds it.
 * Decided when the message leaves, since the thread can move while it waits in the outbox.
 */
export function withSpaceGuidance(
  thread: { readonly environmentId: string; readonly threadId: string },
  context: OrchestrationMessageContext | undefined,
  /** The Space a new thread is meant for, since the home may not list it yet. */
  meant?: string,
): OrchestrationMessageContext | undefined {
  if (nostrekaTetClient.messageRules(thread, meant) === "open") return context;
  return { version: 1, records: [], ...context, excludePersonalGuidance: true };
}

/** Why a thread takes no messages any more: Tet had it in an isolated Space, and its access ended. */
export const NO_TET_ACCESS = msg(
  "This device no longer has access to Tet, which keeps this thread in its Space. Add access to write here.",
);

export class TetAccessError extends Schema.TaggedError<TetAccessError>()("TetAccessError", {}) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }
  get i18nMessage(): MarkedText {
    return [NO_TET_ACCESS];
  }
}

export const isTetAccessError = Schema.is(TetAccessError);

/** Why a thread that carries on another one did not start: nobody confirmed its Space. */
export const NO_TET_ANSWER = msg(
  "Tet could not keep the new thread in the same Space, so it was not started. Try again.",
);
