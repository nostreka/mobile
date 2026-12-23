import type { ComposerContextRecord } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { discardAttachmentFiles, type DraftAttachment } from "./draftAttachment.ts";
import { appAtomRegistry } from "./registry.ts";

/** A message read back from the host, its files copied into the app's cache. */
export interface SentMessageCopy {
  readonly text: string;
  readonly records: ReadonlyArray<ComposerContextRecord>;
  readonly attachments: ReadonlyArray<DraftAttachment>;
}

/** apps/mobile's withdrawn messages: a copy of the last one out of each thread's queue. */
export const withdrawnMessagesAtom = Atom.make<Readonly<Record<string, SentMessageCopy>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("nitro:withdrawn-messages"),
);

/** Ends the offer and hands its copied files to the caller. */
export function takeWithdrawnMessage(threadKey: string): SentMessageCopy | undefined {
  const { [threadKey]: withdrawn, ...rest } = appAtomRegistry.get(withdrawnMessagesAtom);
  if (withdrawn !== undefined) appAtomRegistry.set(withdrawnMessagesAtom, rest);
  return withdrawn;
}

export function forgetWithdrawnMessage(threadKey: string): void {
  discardAttachmentFiles(takeWithdrawnMessage(threadKey)?.attachments ?? []);
}

export function offerWithdrawnMessage(threadKey: string, message: SentMessageCopy): void {
  forgetWithdrawnMessage(threadKey);
  appAtomRegistry.set(withdrawnMessagesAtom, {
    ...appAtomRegistry.get(withdrawnMessagesAtom),
    [threadKey]: message,
  });
}
