import { translatableError } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, FileRef } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { noteReadFailure } from "../nostreka/missingFiles";
import { loadSentFile, readsFromLibrary } from "../nostreka/savedFile";
import { refreshAssetUrl } from "../state/assets";
import { downloadAttachmentForPreview } from "./attachmentDownload";

interface SentFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly fileRef?: FileRef | undefined;
}

/** Brings a message's attachment from its computer to a local copy. */
async function downloadSentFile(environmentId: EnvironmentId, file: SentFile, signal: AbortSignal) {
  const { id: attachmentId, name: fileName, mimeType } = file;
  const resource = { _tag: "attachment", attachmentId, fileName, mimeType } as const;
  const url = await refreshAssetUrl(environmentId, resource, signal).catch((error: unknown) => {
    noteReadFailure(attachmentId, error);
    throw error;
  });
  const copy = url && (await downloadAttachmentForPreview({ url, attachment: file, signal }));
  if (!copy) throw translatableError(msg("Reconnect to this computer and try again."));
  return copy;
}

/** Brings a local copy of a thread's file: a saved document from the library, the rest from its message. */
export function loadThreadFile(environmentId: EnvironmentId, file: SentFile, signal: AbortSignal) {
  const fromMessage = () => downloadSentFile(environmentId, file, signal);
  return readsFromLibrary(file) ? loadSentFile(file, signal, fromMessage) : fromMessage();
}

export async function shareThreadFile(
  environmentId: EnvironmentId,
  file: SentFile,
  signal: AbortSignal,
  sourceIdentifier: string,
) {
  const copy = await loadThreadFile(environmentId, file, signal);
  try {
    await copy.share(signal, sourceIdentifier);
  } finally {
    copy.dispose();
  }
}
