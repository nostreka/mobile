import {
  writeGeneratedAttachmentFile,
  writeStreamedAttachmentFile,
} from "../lib/attachmentDownload";
import { base64ToBytes } from "./remoteClient";
import { openSaved } from "./savedFile";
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
    const { mime, base64 } = await openSaved(spaceId, entry.itemId, revisionId, signal);
    const copy = await writeGeneratedAttachmentFile({
      attachment: { name, mimeType: mime },
      bytes: base64ToBytes(base64),
    });
    return { copy, mime };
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
