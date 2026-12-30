import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES, type FileRef } from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { imageMimeType } from "@t3tools/shared/image";
import { FilePreviewModal } from "../components/ui/FilePreviewModal";
import {
  writeGeneratedAttachmentFile,
  type AttachmentPreviewFile,
} from "../lib/attachmentDownload";
import {
  createComposerFileAttachment,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../lib/composerImages";
import { uuidv4 } from "../lib/uuid";
import { base64ToBytes } from "./remoteClient";
import { useLandscapeColors } from "./Landscape";
import { SaveToSpace } from "./SaveToSpace";
import type { SpaceSave } from "./spaceFiles";
import {
  isTetConflict,
  isTetOutage,
  nostrekaTetClient as tet,
  type TetContactFile,
  type TetContactMessage,
} from "./tetClient";

const contactFileSave = (
  messageId: string,
  { id, name, mime }: Pick<TetContactFile, "id" | "name" | "mime">,
): SpaceSave => ({
  name,
  async load(signal) {
    const { base64 } = await tet.contactFile(messageId, id, signal);
    return writeGeneratedAttachmentFile({
      attachment: { name, mimeType: mime },
      bytes: base64ToBytes(base64),
    });
  },
});

async function draftCopy(
  messageId: string,
  { id, name, mime }: TetContactFile,
): Promise<DraftComposerAttachment> {
  const { base64 } = await tet.contactFile(messageId, id, new AbortController().signal);
  const bytes = base64ToBytes(base64);
  const cached = await writeGeneratedAttachmentFile({
    attachment: { name, mimeType: mime },
    bytes,
  });
  const copy = await createComposerFileAttachment({
    uri: cached.uri,
    name,
    mimeType: mime,
    sizeBytes: bytes.length,
    maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  }).finally(cached.dispose);
  const { source: _source, ...image } = copy;
  return imageMimeType({ name, mimeType: mime }) === null
    ? copy
    : { ...image, type: "image", previewUri: copy.fileUri };
}

const discardCopies = (copies: ReadonlyArray<DraftComposerAttachment>) => {
  for (const { fileUri } of copies)
    if (fileUri) void removePersistedComposerAttachmentFile(fileUri);
};

async function draftCopies({ id, files }: TetContactMessage) {
  const session = tet.draftSession();
  const copies: DraftComposerAttachment[] = [];
  try {
    for (const file of files)
      copies.push({ ...(await draftCopy(id, file)), fileRef: file.fileRef });
    // The next account's home must not be asked about this one's message.
    if (session !== tet.draftSession()) throw new Error("Signed out.");
  } catch (error) {
    discardCopies(copies);
    throw error;
  }
  return copies;
}

/** Sends the person's message again after its turn failed. */
export async function sendAgain(message: TetContactMessage) {
  const { text, reply, quote, quoteSource } = message;
  const session = tet.draftSession();
  const attachments = await draftCopies(message);
  await tet.queueMessage(
    {
      commandId: uuidv4(),
      text,
      ...(attachments.length ? { attachments } : {}),
      ...(reply ? { reply } : {}),
      ...(quote ? { quote } : {}),
      ...(quoteSource ? { source: quoteSource } : {}),
    },
    session,
  );
}

/**
 * Cancels a queued message and, to `edit` it, puts it back in the draft with its files. When Tet's
 * answer is lost, the draft gets the text all the same, since the message may be gone.
 */
export async function withdrawQueued(
  message: TetContactMessage,
  runId: string,
  edit: boolean,
): Promise<"withdrawn" | "started" | "unconfirmed"> {
  const session = tet.draftSession();
  let outcome: "withdrawn" | "unconfirmed" = "withdrawn";
  // Copied first, so that an unreadable file leaves the message in the queue.
  const attachments = edit ? await draftCopies(message) : [];
  try {
    await tet.cancelQueuedTet(runId, message.id);
  } catch (error) {
    if (!isTetOutage(error)) {
      discardCopies(attachments);
      if (isTetConflict(error)) return "started";
      throw error;
    }
    outcome = "unconfirmed";
  }
  if (edit) await tet.restoreDraft({ text: message.text, attachments }, session);
  return outcome;
}

export function TetAttachment({
  file,
  messageId,
  spaceId = "personal",
  disabled,
}: {
  file: Pick<TetContactFile, "id" | "name" | "mime" | "fileRef">;
  messageId: string;
  /** The Space it comes from. Tet's own conversation is Personal. */
  spaceId?: string;
  disabled: boolean;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
      <View style={{ flexShrink: 1 }}>
        <TetFile
          file={file}
          disabled={disabled}
          load={(signal) => tet.contactFile(messageId, file.id, signal)}
        />
      </View>
      <SaveToSpace source={spaceId} items={() => [contactFileSave(messageId, file)]} />
    </View>
  );
}
export function TetFile({
  file,
  disabled,
  load,
}: {
  file: { name: string; mime: string; fileRef?: FileRef };
  disabled: boolean;
  load: (signal: AbortSignal) => Promise<{ base64: string }>;
}) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<AttachmentPreviewFile | null>(null);
  const download = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel a pending download when the contact file disappears
  useEffect(() => () => download.current?.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the cached file after native preview dismissal
  useEffect(() => () => preview?.dispose(), [preview]);
  const attachment = { name: file.name, mimeType: file.mime };
  const kind = filePreviewKind(attachment, { richDocuments: false });
  const open = async () => {
    if (download.current || disabled) return;
    const controller = new AbortController();
    download.current = controller;
    setLoading(true);
    setFailed(false);
    try {
      const { base64 } = await load(controller.signal);
      if (controller.signal.aborted) return;
      const cached = await writeGeneratedAttachmentFile({
        attachment,
        bytes: base64ToBytes(base64),
      });
      if (controller.signal.aborted) cached.dispose();
      else setPreview(cached);
    } catch {
      setFailed(true);
    }
    download.current = null;
    setLoading(false);
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        disabled={disabled || loading}
        onPress={() => void open()}
        style={{
          minHeight: 44,
          justifyContent: "center",
          backgroundColor: colors.surface,
          padding: 10,
          borderRadius: 10,
        }}
      >
        <Text style={{ color: disabled ? colors.muted : colors.accent }}>
          {file.name}
          {loading ? " …" : ""}
        </Text>
      </Pressable>
      {failed ? (
        <Text
          style={{ color: colors.danger }}
        >{gt`The file could not be loaded. Please try again.`}</Text>
      ) : null}
      <FilePreviewModal
        source={
          preview
            ? {
                ...attachment,
                kind: kind === "image" || kind === "pdf" ? kind : "document",
                uri: preview.uri,
              }
            : null
        }
        onRequestClose={() => setPreview(null)}
      />
    </>
  );
}
