import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { RetryTetFile } from "./RetryFileDelivery";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { FileReader, useLoadedDocument } from "../features/files/FileReader";
import { FileDetails } from "./FileDetails";
import { fileVersionLabel, goneFileState } from "./fileState";
import { nostrekaTetClient as tet } from "./tetClient";
import { loadTetFile, tetFileParams, tetFiles, type TetFileParams } from "./tetFiles";

/** A file from Tet's conversation, in exactly the version its message sent. */
export function TetFileScreen({ route }: StaticScreenProps<TetFileParams>) {
  const { messageId, fileId, name, mime } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const { contact, catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  // The computer whose rules the links and images of a Markdown file follow.
  const environmentId = catalog ? EnvironmentId.make(catalog.homeEnvironmentId) : null;
  const conversation = tetFiles(contact);
  const sent = conversation.files.find(
    (file) => file.messageId === messageId && file.id === fileId,
  );
  const newer = sent && conversation.newer(sent);
  const { attachment, document } = useLoadedDocument(
    { id: fileId, name, mimeType: mime },
    environmentId,
    (signal) => loadTetFile(messageId, sent ?? { id: fileId, name, mime }, signal),
  );
  const state = sent && conversation.state(sent);
  return (
    <FileReader
      file={{ name, mimeType: mime }}
      subtitle={[
        gt`Attachment`,
        ...(sent?.version === undefined ? [] : [fileVersionLabel(sent.version)]),
      ].join(" · ")}
      details={
        sent && state ? (
          <FileDetails
            state={document.failure === "gone" ? goneFileState(state) : state}
            source={sent.source}
            retry={<RetryTetFile file={sent} />}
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
      document={document}
      nativeSource={attachment && { attachment }}
      environmentId={environmentId}
    />
  );
}
