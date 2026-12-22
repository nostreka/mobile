import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { FilePreviewModal } from "../components/ui/FilePreviewModal";
import {
  writeGeneratedAttachmentFile,
  type AttachmentPreviewFile,
} from "../lib/attachmentDownload";
import { base64ToBytes } from "./remoteClient";
import { useLandscapeColors } from "./Landscape";
import { SaveToSpace } from "./SaveToSpace";
import type { SpaceSave } from "./spaceFiles";
import { nostrekaTetClient as tet, type TetContactFile } from "./tetClient";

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

export function TetAttachment({
  file,
  messageId,
  spaceId = "personal",
  disabled,
}: {
  file: Pick<TetContactFile, "id" | "name" | "mime">;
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
  file: { name: string; mime: string };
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
