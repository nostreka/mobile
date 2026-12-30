import { RetryThreadFile } from "../../nostreka/RetryFileDelivery";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  clampFileAttachmentUploadBytes,
  formatAttachmentSize,
} from "@t3tools/client-runtime/state/attachments";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import { useGT, useMessages } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";
import { loadThreadFile } from "../../lib/downloadSentFile";
import { isFileBackedComposerAttachment } from "../../lib/composerImages";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { ShowInFiles } from "../../nostreka/ShowInFiles";
import { FileDetails } from "../../nostreka/FileDetails";
import { retryOperation, fileVersionLabel, goneFileState } from "../../nostreka/fileState";
import { readsFromLibrary } from "../../nostreka/savedFile";
import { threadFilesAtom } from "../../nostreka/threadFiles";
import { useRefreshAssetUrl } from "../../state/assets";
import { useEnvironmentServerConfig } from "../../state/entities";
import { removeComposerDraftAttachment, useComposerDraft } from "../../state/use-composer-drafts";
import { FileReader, useLoadedDocument } from "./FileReader";
import { threadFileParams, type AttachmentFileRouteParams } from "./threadFileParams";
import { isZipFile, ZipArchiveView } from "./ZipArchiveView";

type AttachmentFileScreenProps = StaticScreenProps<AttachmentFileRouteParams>;

export function AttachmentFileScreen(props: AttachmentFileScreenProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const params = props.route.params;
  const environmentId = params.environmentId?.trim()
    ? EnvironmentId.make(params.environmentId)
    : null;
  const threadId = params.threadId ? ThreadId.make(params.threadId) : null;
  const threadKey =
    environmentId && threadId !== null ? scopedThreadKey(environmentId, threadId) : null;
  const sizeBytes = Number.parseInt(params.sizeBytes, 10) || 0;
  const draftKey = params.draftKey ?? null;
  const draft = useComposerDraft(draftKey);
  const draftAttachment = draftKey
    ? draft.attachments.find((entry) => entry.id === params.attachmentId)
    : undefined;
  const localAttachment =
    draftAttachment && isFileBackedComposerAttachment(draftAttachment) ? draftAttachment : null;
  const conversation = useAtomValue(threadFilesAtom(threadKey ?? ""));
  const sent = draftKey
    ? undefined
    : conversation.files.find((file) => file.id === params.attachmentId);
  const load =
    sent && environmentId && readsFromLibrary(sent)
      ? (signal: AbortSignal) => loadThreadFile(environmentId, sent, signal)
      : null;
  const { attachment, document } = useLoadedDocument(
    { ...params, id: params.attachmentId, sizeBytes },
    environmentId,
    load,
    localAttachment,
  );
  const newer = sent && conversation.newer(sent);
  const removeFromDraft = () => {
    if (!draftKey) return;
    removeComposerDraftAttachment(draftKey, params.attachmentId);
    if (navigation.canGoBack()) navigation.goBack();
  };
  const subtitle = [
    draftKey ? gt`Draft attachment` : gt`Attachment`,
    ...(sent?.version === undefined ? [] : [fileVersionLabel(sent.version)]),
    ...(sizeBytes > 0 ? [formatAttachmentSize(sizeBytes, messages, locale)] : []),
  ].join(" · ");
  const state = sent && conversation.state(sent);
  const operationId = sent && retryOperation(sent);
  const details =
    sent && state ? (
      <>
        <ShowInFiles
          name={sent.name}
          fileRef={sent.fileRef}
          thread={environmentId && threadId ? { environmentId, threadId } : undefined}
        />
        <FileDetails
          state={document.failure === "gone" ? goneFileState(state) : state}
          source={sent.source}
          retry={
            environmentId && threadId && operationId ? (
              <RetryThreadFile
                environmentId={environmentId}
                threadId={threadId}
                operationId={operationId}
                name={sent.name}
              />
            ) : null
          }
          onOpenNewer={
            newer && environmentId
              ? () =>
                  navigation.dispatch(
                    StackActions.push(
                      "ThreadAttachment",
                      threadFileParams(environmentId, threadId, newer),
                    ),
                  )
              : undefined
          }
        />
      </>
    ) : null;
  const refresh = useRefreshAssetUrl(environmentId, document.resource);
  const capabilities = useEnvironmentServerConfig(environmentId)?.environment.capabilities;

  if (document.kind === "archive" && isZipFile(params) && !document.error && !document.failure) {
    return (
      <ZipArchiveView
        name={params.name}
        subtitle={subtitle}
        details={details}
        sizeBytes={sizeBytes}
        uri={document.uri}
        isLocal={attachment !== null}
        refresh={refresh}
        environmentId={environmentId}
        // Entries go to the thread's chat composer, also from a question-answer draft.
        draftKey={threadKey ?? draftKey}
        maxAttachmentBytes={
          capabilities?.attachmentUploads && capabilities.fileAttachments
            ? clampFileAttachmentUploadBytes(capabilities.fileAttachments.maxUploadBytes)
            : undefined
        }
        onSave={() => void document.share()}
        onRemove={draftKey ? removeFromDraft : null}
      />
    );
  }

  return (
    <FileReader
      file={params}
      title={voiceMessageDuration({ ...params, sizeBytes }) === null ? params.name : gt`Audio`}
      subtitle={subtitle}
      details={details}
      document={document}
      nativeSource={
        attachment
          ? { attachment }
          : environmentId && { environmentId, resource: document.resource }
      }
      environmentId={environmentId}
      htmlRender={params.htmlRender === "1"}
      closeWithViewer={draftKey !== null}
      onRemove={draftKey ? removeFromDraft : undefined}
    />
  );
}
