import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { messageForDraft } from "@t3tools/client-runtime/state/own-messages";
import {
  type ChatAttachment,
  type ChatFileAttachment,
  type ComposerContextRecord,
  type OrchestrationV2ConversationMessage,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { videoMimeType } from "@t3tools/shared/video";
import { msg } from "gt-i18n";

import { m } from "../../i18n/messages.ts";
import { randomUUID, t3Platform } from "../../platform/native.ts";
import { refreshAssetUrl } from "../../state/assets.ts";
import {
  discardAttachmentFiles,
  type DraftAttachment,
  draftImportsPending,
  readDraftAttachments,
  restoreDraftAttachments,
} from "../../state/composerAttachments.ts";
import {
  flushComposerDrafts,
  readComposerDraft,
  restoreComposerDraft,
  waitForComposerDraftsLoaded,
} from "../../state/composerDrafts.ts";
import { queueComposerDraft } from "./Composer.tsx";

export type SentMessage = Pick<
  OrchestrationV2ConversationMessage,
  "text" | "context" | "attachments"
>;

export interface SentMessageCopy {
  readonly text: string;
  readonly records: ReadonlyArray<ComposerContextRecord>;
  readonly attachments: ReadonlyArray<DraftAttachment>;
}

const isFileAttachment = (attachment: ChatAttachment): attachment is ChatFileAttachment =>
  attachment.type === "file";

function draftIsEmpty(key: string): boolean {
  return (
    readComposerDraft(key).text.trim() === "" &&
    readDraftAttachments(key).length === 0 &&
    !draftImportsPending(key)
  );
}

export async function threadDraftIsEmpty(ref: ScopedThreadRef): Promise<boolean> {
  await waitForComposerDraftsLoaded();
  return draftIsEmpty(scopedThreadKey(ref));
}

async function copyAttachment(
  ref: ScopedThreadRef,
  attachment: ChatAttachment,
): Promise<DraftAttachment> {
  const { name, mimeType } = attachment;
  const unreadable = () => new Error(m(msg`Could not read '${{ name }}'.`));
  const url = await refreshAssetUrl(ref.environmentId, {
    _tag: "attachment",
    attachmentId: attachment.id,
    fileName: name,
  });
  // The copy goes through memory.
  if (url === null || attachment.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES) throw unreadable();
  const response = await fetch(url);
  if (!response.ok) throw unreadable();
  const bytes = await response.arrayBuffer();
  const id = randomUUID();
  const path = `composer-attachments/${id}-${name.replace(/[^\w.-]/g, "_")}`;
  await t3Platform().writeCacheFileBytes(path, bytes);
  const source = isFileAttachment(attachment) ? attachment.source : undefined;
  return {
    id,
    kind:
      attachment.type === "image" ? "image" : videoMimeType(attachment) === null ? "file" : "video",
    path,
    name,
    mimeType,
    sizeBytes: bytes.byteLength,
    width: 0,
    height: 0,
    thumbnailPath: "",
    ...(source ? { source } : {}),
  };
}

/** Reads a sent message back with its files; throws, leaving nothing behind, when one is gone. */
export async function copySentMessage(
  ref: ScopedThreadRef,
  message: SentMessage,
): Promise<SentMessageCopy> {
  const { text, context, attachments } = messageForDraft(message);
  const records = context?.records.filter((record) => !("attachmentId" in record)) ?? [];
  // Files are tiles in this composer, so the words that named them go.
  const files = new Set(
    context?.records.flatMap((record) => ("attachmentId" in record ? [record.contextId] : [])),
  );
  const copies: DraftAttachment[] = [];
  try {
    for (const attachment of attachments) copies.push(await copyAttachment(ref, attachment));
  } catch (error) {
    discardAttachmentFiles(copies);
    throw error;
  }
  return {
    text: replaceComposerContextReferences(text, (reference) =>
      files.has(reference.contextId) ? "" : reference.source,
    ).trim(),
    records,
    attachments: copies,
  };
}

/** Saves the message as the thread's draft. False, changing nothing, once there is a newer one. */
export async function restoreIntoEmptyDraft(
  ref: ScopedThreadRef,
  copy: SentMessageCopy,
): Promise<boolean> {
  await waitForComposerDraftsLoaded();
  const key = scopedThreadKey(ref);
  if (!draftIsEmpty(key)) {
    discardAttachmentFiles(copy.attachments);
    return false;
  }
  restoreComposerDraft(key, copy.text, copy.records);
  restoreDraftAttachments(key, ref.environmentId, copy.attachments);
  // The open composer keeps its own text.
  queueComposerDraft(ref, readComposerDraft(key).text);
  await flushComposerDrafts();
  return true;
}
