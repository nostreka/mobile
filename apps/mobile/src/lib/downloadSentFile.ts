import { translatableError } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { refreshAssetUrl } from "../state/assets";
import { downloadAttachmentForPreview } from "./attachmentDownload";

/** Brings a message's attachment from its computer to a local copy. */
export async function downloadSentFile(
  environmentId: EnvironmentId,
  file: { readonly id: string; readonly name: string; readonly mimeType: string },
  signal: AbortSignal,
) {
  const { id: attachmentId, name: fileName, mimeType } = file;
  const resource = { _tag: "attachment", attachmentId, fileName, mimeType } as const;
  const url = await refreshAssetUrl(environmentId, resource, signal);
  const copy = url && (await downloadAttachmentForPreview({ url, attachment: file, signal }));
  if (!copy) throw translatableError(msg("Reconnect to this computer and try again."));
  return copy;
}
