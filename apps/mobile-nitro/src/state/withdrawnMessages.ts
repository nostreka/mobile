import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./registry.ts";

type WithdrawnMessage = Pick<
  OrchestrationV2ConversationMessage,
  "text" | "context" | "attachments"
>;

/** apps/mobile's withdrawn messages: the last one out of each thread's queue. */
export const withdrawnMessagesAtom = Atom.make<Readonly<Record<string, WithdrawnMessage>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("nitro:withdrawn-messages"),
);

export function offerWithdrawnMessage(threadKey: string, message: WithdrawnMessage): void {
  appAtomRegistry.set(withdrawnMessagesAtom, {
    ...appAtomRegistry.get(withdrawnMessagesAtom),
    [threadKey]: message,
  });
}

export function forgetWithdrawnMessage(threadKey: string, message?: WithdrawnMessage): void {
  const { [threadKey]: withdrawn, ...rest } = appAtomRegistry.get(withdrawnMessagesAtom);
  if (withdrawn === undefined || (message !== undefined && withdrawn !== message)) return;
  appAtomRegistry.set(withdrawnMessagesAtom, rest);
}
