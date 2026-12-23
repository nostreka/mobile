import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./atom-registry";
import {
  type ComposerDraftContent,
  scheduleUnusedComposerAttachmentCleanup,
} from "./use-composer-drafts";

/** A copy of the message last taken out of each thread's queue, while it can still come back. */
export const withdrawnMessagesAtom = Atom.make<Readonly<Record<string, ComposerDraftContent>>>(
  {},
).pipe(Atom.keepAlive, Atom.withLabel("mobile:withdrawn-messages"));

/** Ends the offer and hands its copied files to the caller. */
export function takeWithdrawnMessage(threadKey: string): ComposerDraftContent | undefined {
  const { [threadKey]: withdrawn, ...rest } = appAtomRegistry.get(withdrawnMessagesAtom);
  if (withdrawn !== undefined) appAtomRegistry.set(withdrawnMessagesAtom, rest);
  return withdrawn;
}

export function forgetWithdrawnMessage(threadKey: string): void {
  scheduleUnusedComposerAttachmentCleanup(takeWithdrawnMessage(threadKey)?.attachments ?? []);
}

export function offerWithdrawnMessage(threadKey: string, message: ComposerDraftContent): void {
  forgetWithdrawnMessage(threadKey);
  appAtomRegistry.set(withdrawnMessagesAtom, {
    ...appAtomRegistry.get(withdrawnMessagesAtom),
    [threadKey]: message,
  });
}
