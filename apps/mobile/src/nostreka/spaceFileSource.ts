import { writeStreamedAttachmentFile } from "../lib/attachmentDownload";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import { loadSavedCopy } from "./savedFile";
import type { CollectionEntry } from "./spaceCollection";
import { downloadSpaceFile, openSpaceFiles, type TransferProgress } from "./spaceFiles";

/** Brings a local copy of a file from a folder, or of exactly `revisionId` from the library. */
export async function loadCollectionFile(
  entry: CollectionEntry,
  revisionId: string,
  signal: AbortSignal,
  progress: TransferProgress = () => {},
) {
  const { spaceId, name } = entry;
  if (entry.source === "library") {
    const mimeType =
      hostPreviewMimeTypeFromExtension(name.slice(name.lastIndexOf("."))) ??
      "application/octet-stream";
    return loadSavedCopy(spaceId, entry.itemId, revisionId, { name, mimeType }, signal, progress);
  }
  const [path, mime] =
    entry.source === "folder" ? [entry.file.path, entry.file.mime] : [entry.path, ""];
  const files = await openSpaceFiles(spaceId, signal);
  const copy = await writeStreamedAttachmentFile({
    attachment: { name, mimeType: mime },
    write: (append) => downloadSpaceFile(files, path, append, signal, progress),
  });
  return { copy, mime };
}
