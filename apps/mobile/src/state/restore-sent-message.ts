import { messageForDraft } from "@t3tools/client-runtime/state/own-messages";
import type {
  ChatAttachment,
  ChatFileAttachment,
  EnvironmentId,
  OrchestrationV2ConversationMessage,
} from "@t3tools/contracts";

import { importAttachment } from "../lib/composerContextClipboard";
import {
  type DraftComposerAttachment,
  removePersistedComposerAttachmentFile,
} from "../lib/composerImages";
import { appAtomRegistry } from "./atom-registry";
import { hasComposerDraftOperations } from "./composerDraftOperations";
import {
  type ComposerDraftContent,
  composerContextImportsAtom,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  waitForComposerDraftsLoaded,
  withFileReferences,
} from "./use-composer-drafts";

export type SentMessage = Pick<
  OrchestrationV2ConversationMessage,
  "text" | "context" | "attachments"
>;

const isFileAttachment = (attachment: ChatAttachment): attachment is ChatFileAttachment =>
  attachment.type === "file";

export async function threadDraftIsEmpty(draftKey: string): Promise<boolean> {
  await waitForComposerDraftsLoaded();
  return draftIsEmpty(draftKey);
}

function draftIsEmpty(draftKey: string): boolean {
  const draft = getComposerDraftSnapshot(draftKey);
  return (
    draft.text.trim() === "" &&
    draft.attachments.length === 0 &&
    !hasComposerDraftOperations(draftKey) &&
    appAtomRegistry.get(composerContextImportsAtom)[draftKey] !== true
  );
}

/** Reads a sent message back with its files; throws, leaving nothing behind, when one is gone. */
export async function copySentMessage(
  environmentId: EnvironmentId,
  message: SentMessage,
): Promise<ComposerDraftContent> {
  const { text, context, attachments } = messageForDraft(message);
  const copies = new Map<string, DraftComposerAttachment>();
  try {
    for (const attachment of attachments) {
      const { id, name, mimeType } = attachment;
      const copy = await importAttachment(
        // A newer computer's own kinds of attachment are still files.
        { kind: attachment.type === "image" ? "image" : "file", attachmentId: id, name, mimeType },
        environmentId,
        new AbortController().signal,
      );
      const source = isFileAttachment(attachment) ? attachment.source : undefined;
      copies.set(id, copy.type === "file" && source ? { ...copy, source } : copy);
    }
  } catch (error) {
    await discardCopies([...copies.values()]);
    throw error;
  }
  // Not every client names a document in the text it sends.
  return withFileReferences({
    text,
    attachments: [...copies.values()],
    ...(context && {
      context: {
        ...context,
        records: context.records.map((record) => {
          const copy = "attachmentId" in record ? copies.get(record.attachmentId) : undefined;
          return copy ? { ...record, attachmentId: copy.id } : record;
        }),
      },
    }),
  });
}

export async function discardCopies(copies: ReadonlyArray<DraftComposerAttachment>): Promise<void> {
  for (const { fileUri } of copies)
    if (fileUri) await removePersistedComposerAttachmentFile(fileUri).catch(() => undefined);
}

/**
 * Saves the message as the thread's draft, which then owns the copies, also when it throws because
 * the draft could not be written. False, changing nothing, once there is a newer one.
 */
export async function restoreIntoEmptyDraft(
  draftKey: string,
  content: ComposerDraftContent,
): Promise<boolean> {
  if (!(await threadDraftIsEmpty(draftKey)) || !draftIsEmpty(draftKey)) return false;
  await mergeComposerDraftContent(draftKey, content);
  return true;
}
