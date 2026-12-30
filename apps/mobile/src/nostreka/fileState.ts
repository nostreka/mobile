import { isPdfFile } from "../lib/filePreview";
import { canRetryDelivery, type FileDelivery, type FileRef } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";

export type FileNotice = "missing" | "pending" | "failed" | "conflict" | "newer";

export interface FileState {
  /** The one thing its card says. Null while there is nothing a person must know. */
  readonly notice: FileNotice | null;
  readonly newer: boolean;
  /** Confirmed only. An unknown delivery is never called saved. */
  readonly saved: boolean;
  /** False while its own save is under way or failed, so nobody saves a second copy. */
  readonly savable: boolean;
}

type DeliveredFile = {
  readonly fileRef?: FileRef | undefined;
  readonly delivery?: FileDelivery | undefined;
};

export function retryOperation(file: DeliveredFile) {
  const { delivery } = file;
  return delivery && canRetryDelivery(delivery) && fileState(file).notice === "failed"
    ? delivery.operationId
    : undefined;
}

export function fileState(
  file: DeliveredFile | null | undefined,
  currentRevisionId = file?.fileRef?.currentRevisionId,
): FileState {
  if (!file) return { notice: "missing", newer: false, saved: false, savable: false };
  const ref = file.fileRef;
  const delivery =
    ref?.delivery ?? (file.delivery?.state !== "confirmed" ? file.delivery?.state : undefined);
  const newer = ref !== undefined && ref.revisionId !== currentRevisionId;
  const unsaved = delivery === "pending" || delivery === "failed";
  return {
    notice:
      delivery === "failed" && file.delivery?.reason === "conflict"
        ? "conflict"
        : unsaved
          ? delivery
          : newer
            ? "newer"
            : null,
    newer,
    saved: delivery === "confirmed",
    savable: !unsaved,
  };
}

/** What is left to say once a read showed that the file is gone, whatever its message promised. */
export const goneFileState = (state: FileState): FileState => ({
  ...state,
  notice: "missing",
  saved: false,
  savable: false,
});

export function fileNoticeLabel(notice: FileNotice, resolve: MessageResolver): string {
  switch (notice) {
    case "missing":
      return resolve(msg({ context: "a file that cannot be opened any more" })`Unavailable`);
    case "pending":
      return resolve(msg({ context: "a file being saved" })`Saving…`);
    case "conflict":
      return resolve(msg("Not saved · Version conflict"));
    case "failed":
      return resolve(msg({ context: "a file whose save failed" })`Not saved`);
    case "newer":
      return resolve(msg("Newer version available"));
  }
}

/** "PDF", "DOCX" or, for a name without an extension, "File". */
export function fileTypeLabel(
  file: { readonly name: string; readonly mimeType?: string },
  resolve: MessageResolver,
): string {
  if (isPdfFile(file)) return "PDF";
  return (
    file.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() ??
    resolve(msg({ context: "generic file type label" })`File`)
  );
}

export const fileVersionLabel = (version: number | string) => `v${version}`;

const itemKey = (ref: FileRef) => JSON.stringify([ref.spaceId, ref.itemId]);

/**
 * The files of a conversation, oldest first. A message keeps the `currentRevisionId` known when it
 * was sent, so the last message with a file knows best which of its versions is current.
 */
export function conversationFiles<T extends { readonly fileRef?: FileRef | undefined }>(
  files: ReadonlyArray<T>,
) {
  const current = new Map<string, string>();
  for (const { fileRef } of files)
    if (fileRef) current.set(itemKey(fileRef), fileRef.currentRevisionId);
  const currentRevision = (file: { readonly fileRef?: FileRef | undefined }) =>
    file.fileRef && (current.get(itemKey(file.fileRef)) ?? file.fileRef.currentRevisionId);
  return {
    files,
    state: (file: { readonly fileRef?: FileRef | undefined }) =>
      fileState(file, currentRevision(file)),
    /** The newer version of `file`, when a loaded message has it. */
    newer: (file: { readonly fileRef?: FileRef | undefined }): T | undefined => {
      const { fileRef } = file;
      const revision = currentRevision(file);
      if (!fileRef || revision === fileRef.revisionId) return undefined;
      return files.findLast(
        (other) =>
          other.fileRef !== undefined &&
          other.fileRef.revisionId === revision &&
          itemKey(other.fileRef) === itemKey(fileRef),
      );
    },
  };
}
export type ConversationFiles<T extends { readonly fileRef?: FileRef | undefined }> = ReturnType<
  typeof conversationFiles<T>
>;
