import { readFileRef, type FileRef } from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { useSyncExternalStore } from "react";
import {
  writeGeneratedAttachmentFile,
  writeStreamedAttachmentFile,
  type AttachmentPreviewFile,
} from "../lib/attachmentDownload";
import { legacyRef } from "./fileRef";
import { forgetReadFailure, knownReadFailure, noteReadFailure } from "./missingFiles";
import { base64ToBytes } from "./remoteClient";
import { isSaved, readSentFile, savedFileKey } from "./sentFile";
import { nostrekaTetClient as tet, isTetCallError, TetCallError } from "./tetClient";

/** Reads one version from Tet's library. Without `versionId` the home picks it. */
export async function openSaved(
  spaceId: string,
  id: string,
  versionId: string | undefined,
  signal: AbortSignal,
) {
  const saved = await tet.call<{ name: string; mime: string; base64: string; fileRef?: unknown }>(
    "openSaved",
    spaceId,
    { id, versionId },
    signal,
  );
  const fileRef =
    readFileRef(saved.fileRef) ??
    (versionId ? legacyRef(spaceId, "saved", id, versionId) : undefined);
  if (fileRef && (fileRef.spaceId !== spaceId || (versionId && fileRef.revisionId !== versionId)))
    throw new Error("Missing file");
  return {
    name: saved.name,
    mime: saved.mime,
    base64: saved.base64,
    ...(fileRef && { fileRef }),
  };
}

type SavedChunk = { offset: number; size: number; sha256: string; base64: string };

export async function loadSavedCopy(
  spaceId: string,
  id: string,
  versionId: string,
  file: { name: string; mimeType: string; sizeBytes?: number | undefined },
  signal: AbortSignal,
  progress?: (done: number, total: number) => void,
) {
  const chunks = tet.getSnapshot().catalog?.savedChunkVersion === 1;
  if (!chunks || (file.sizeBytes ?? 0) <= 20 * 1024 * 1024) {
    try {
      const { mime, base64 } = await openSaved(spaceId, id, versionId, signal);
      const copy = await writeGeneratedAttachmentFile({
        attachment: { name: file.name, mimeType: mime },
        bytes: base64ToBytes(base64),
      });
      return { copy, mime };
    } catch (error) {
      if (!chunks || !isTetCallError(error) || error.status !== 413) throw error;
    }
  }
  const { File } = await import("expo-file-system");
  let sha256: string | undefined;
  const copy = await writeStreamedAttachmentFile({
    attachment: file,
    write: async (append) => {
      let size: number | undefined;
      let offset = 0;
      do {
        if (signal.aborted) throw new Error("Aborted.");
        const chunk = await tet.call<SavedChunk>(
          "savedChunk",
          spaceId,
          { id, versionId, offset },
          signal,
        );
        size ??= chunk.size;
        sha256 ??= chunk.sha256;
        const bytes = base64ToBytes(chunk.base64);
        if (
          !Number.isSafeInteger(size) ||
          size < 0 ||
          chunk.size !== size ||
          chunk.sha256 !== sha256 ||
          chunk.offset !== offset ||
          bytes.length !== Math.min(size - offset, 512 * 1024)
        )
          throw new Error("Invalid file chunk.");
        await append(bytes);
        offset += bytes.length;
        progress?.(offset, size);
      } while (offset < size);
    },
  });
  try {
    if (signal.aborted || (await new File(copy.uri).digest("SHA-256")) !== sha256)
      throw new Error("Incomplete download.");
    return { copy, mime: file.mimeType };
  } catch (error) {
    copy.dispose();
    throw error;
  }
}

/** Brings a local copy of a sent file; `fromMessage` reads the message's own copy. */
export async function loadSentFile(
  file: {
    readonly name: string;
    readonly mimeType: string;
    readonly sizeBytes?: number | undefined;
    readonly fileRef?: FileRef | undefined;
  },
  signal: AbortSignal,
  fromMessage: () => Promise<AttachmentPreviewFile>,
) {
  const savedKey = savedFileKey(file.fileRef);
  return readSentFile({
    fileRef: file.fileRef,
    libraryOnline: tet.getSnapshot().grant === "online",
    signal,
    fromMessage: async () => {
      // The library said so before it went out of reach.
      const status = savedKey === undefined ? null : knownReadFailure(savedKey);
      if (status !== null) throw new TetCallError({ status, message: "Missing file" });
      return fromMessage();
    },
    fromLibrary: async (fileRef) => {
      try {
        const { spaceId, itemId, revisionId } = fileRef;
        const { copy } = await loadSavedCopy(spaceId, itemId, revisionId, file, signal);
        forgetReadFailure(savedFileKey(fileRef)!);
        return copy;
      } catch (error) {
        noteReadFailure(savedFileKey(fileRef)!, error);
        throw error;
      }
    },
  });
}

/** Media plays from its message, in pieces; the library sends a file whole. */
export const readsFromLibrary = (file: {
  readonly name: string;
  readonly mimeType: string;
  readonly fileRef?: FileRef | undefined;
}) => isSaved(file.fileRef) && !["image", "audio", "video"].includes(filePreviewKind(file));

/**
 * Whether a thread's file is among the `missing` ones. A document counts by its saved version alone;
 * media also by the message it plays from.
 */
export function isThreadFileMissing(
  missing: ReadonlySet<string>,
  file: Parameters<typeof readsFromLibrary>[0] & { readonly id: string },
) {
  const savedKey = savedFileKey(file.fileRef);
  return (
    (savedKey !== undefined && missing.has(savedKey)) ||
    (!readsFromLibrary(file) && missing.has(file.id))
  );
}

const isLibraryOnline = () => tet.getSnapshot().grant === "online";

/** Whether `file` opens even while the computer that sent it is off. */
export function useOpensFromLibrary(file: Parameters<typeof readsFromLibrary>[0]) {
  return useSyncExternalStore(tet.subscribe, isLibraryOnline) && readsFromLibrary(file);
}
