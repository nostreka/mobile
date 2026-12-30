import { readFileRef, type FileRef } from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { useSyncExternalStore } from "react";
import { writeGeneratedAttachmentFile } from "../lib/attachmentDownload";
import { legacyRef } from "./fileRef";
import { noteReadFailure } from "./missingFiles";
import { base64ToBytes } from "./remoteClient";
import { isSaved, readSentFile, savedFileKey } from "./sentFile";
import { nostrekaTetClient as tet } from "./tetClient";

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

/** Brings a local copy of a sent file; `fromMessage` reads the message's own copy. */
export async function loadSentFile<T extends { uri: string; dispose: () => void }>(
  file: {
    readonly name: string;
    readonly mimeType: string;
    readonly fileRef?: FileRef | undefined;
  },
  signal: AbortSignal,
  fromMessage: () => Promise<T>,
) {
  return readSentFile<{ uri: string; dispose: () => void }>({
    fileRef: file.fileRef,
    libraryOnline: tet.getSnapshot().grant === "online",
    signal,
    fromMessage,
    fromLibrary: async (fileRef) => {
      try {
        const { spaceId, itemId, revisionId } = fileRef;
        const { base64 } = await openSaved(spaceId, itemId, revisionId, signal);
        return await writeGeneratedAttachmentFile({
          attachment: file,
          bytes: base64ToBytes(base64),
        });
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

const isLibraryOnline = () => tet.getSnapshot().grant === "online";

/** Whether `file` opens even while the computer that sent it is off. */
export function useOpensFromLibrary(file: Parameters<typeof readsFromLibrary>[0]) {
  return useSyncExternalStore(tet.subscribe, isLibraryOnline) && readsFromLibrary(file);
}
