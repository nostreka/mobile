import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { LoadedFileReader } from "../features/files/FileReader";
import { writeGeneratedAttachmentFile } from "../lib/attachmentDownload";
import { FileDetails } from "./FileDetails";
import { fileVersionLabel } from "./fileState";
import { noteReadFailure } from "./missingFiles";
import { base64ToBytes } from "./remoteClient";
import { loadSentFile } from "./savedFile";
import { nostrekaTetClient as tet } from "./tetClient";
import { tetFileKey, tetFileParams, tetFiles, type TetFileParams } from "./tetFiles";

/** A file from Tet's conversation, in exactly the version its message sent. */
export function TetFileScreen({ route }: StaticScreenProps<TetFileParams>) {
  const { messageId, fileId, name, mime } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const { contact, catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const conversation = tetFiles(contact);
  const sent = conversation.files.find(
    (file) => file.messageId === messageId && file.id === fileId,
  );
  const newer = sent && conversation.newer(sent);
  const load = (signal: AbortSignal) =>
    loadSentFile({ name, mimeType: mime, fileRef: sent?.fileRef }, signal, async () => {
      try {
        const { base64 } = await tet.contactFile(messageId, fileId, signal);
        return await writeGeneratedAttachmentFile({
          attachment: { name, mimeType: mime },
          bytes: base64ToBytes(base64),
        });
      } catch (error) {
        noteReadFailure(tetFileKey(messageId, fileId), error);
        throw error;
      }
    });
  return (
    <LoadedFileReader
      file={{ id: fileId, name, mimeType: mime }}
      subtitle={[
        gt`Attachment`,
        ...(sent?.version === undefined ? [] : [fileVersionLabel(sent.version)]),
      ].join(" · ")}
      details={
        sent ? (
          <FileDetails
            state={conversation.state(sent)}
            source={sent.source}
            onOpenNewer={
              newer
                ? () =>
                    navigation.dispatch(
                      StackActions.push("TetFile", tetFileParams(newer.messageId, newer)),
                    )
                : undefined
            }
          />
        ) : null
      }
      environmentId={catalog ? EnvironmentId.make(catalog.homeEnvironmentId) : null}
      load={load}
    />
  );
}
