import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./atom-registry";
import type { SentMessage } from "./restore-sent-message";

/** The message last taken out of each thread's queue, while it can still come back. */
export const withdrawnMessagesAtom = Atom.make<Readonly<Record<string, SentMessage>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:withdrawn-messages"),
);

export function offerWithdrawnMessage(threadKey: string, message: SentMessage): void {
  appAtomRegistry.set(withdrawnMessagesAtom, {
    ...appAtomRegistry.get(withdrawnMessagesAtom),
    [threadKey]: message,
  });
}

export function forgetWithdrawnMessage(threadKey: string, message?: SentMessage): void {
  const current = appAtomRegistry.get(withdrawnMessagesAtom);
  const { [threadKey]: withdrawn, ...rest } = current;
  if (withdrawn === undefined || (message !== undefined && withdrawn !== message)) return;
  appAtomRegistry.set(withdrawnMessagesAtom, rest);
}
