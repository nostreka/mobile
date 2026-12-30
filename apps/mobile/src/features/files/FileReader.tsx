import type { EnvironmentId } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppBar, type AppBarMenu } from "../../components/ui/AppBar";
import { BarStrip } from "../../components/ui/BarStrip";
import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import {
  fileReadFailure,
  useAttachmentDocument,
  type FileReadFailure,
} from "../../lib/attachmentDocument";
import { nativeViewerErrorMessage } from "../../lib/attachmentDownload";
import type { FileBackedComposerAttachment } from "../../lib/composerImages";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AttachmentDocumentBody, nativeViewerKind } from "./AttachmentDocumentBody";

type ReaderDocument = ReturnType<typeof useAttachmentDocument>;

/** A file that fills the screen, under a bar with its name and what `details` says about it. */
export function FileReader(props: {
  readonly file: { readonly name: string; readonly mimeType: string };
  readonly title?: string;
  readonly subtitle: string;
  readonly details?: ReactNode;
  readonly document: ReaderDocument;
  /** What the system's viewer opens. It mints its own URL: a cached one can expire first. */
  readonly nativeSource:
    | { readonly attachment: FileBackedComposerAttachment }
    | { readonly environmentId: EnvironmentId; readonly resource: ReaderDocument["resource"] }
    | null;
  readonly environmentId: EnvironmentId | null;
  readonly htmlRender?: boolean;
  /** Leaves with the system's viewer instead of staying on a page that has nothing to add. */
  readonly closeWithViewer?: boolean;
  readonly onRemove?: (() => void) | undefined;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const { appearance, setCodeWordBreak } = useAppearancePreferences();
  const { document, file, onRemove } = props;
  const [nativeOpen, setNativeOpen] = useState(false);
  // A PDF shows on the page. The other formats only the system can show open over it.
  const nativeKind = document.kind === "pdf" ? null : nativeViewerKind(document.kind);
  const [nativeViewer, setNativeViewer] = useState<
    "pending" | "open" | "closed" | "unavailable" | null
  >(nativeKind ? "pending" : null);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const pendingNativeError = useRef<string | null>(null);
  const handleBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };
  const { uri, content, renderedMode, activeMode, setRendered, share, sharing } = document;
  // A file only the native viewer can show opens it as soon as the file resolves.
  if (nativeViewer === "pending" && uri) {
    setNativeViewer("open");
    setNativeOpen(true);
  }
  const openNative = () => {
    setNativeViewer((current) => (current === null ? null : "open"));
    setNativeOpen(true);
  };
  const nativeSource: FilePreviewSource | null = props.nativeSource && {
    kind: nativeViewerKind(document.kind) ?? "document",
    name: file.name,
    mimeType: file.mimeType,
    ...props.nativeSource,
  };
  const handleNativeClose = () => {
    setNativeOpen(false);
    const message = pendingNativeError.current;
    pendingNativeError.current = null;
    if (nativeViewer === null) {
      if (message) Dialog.alert(messages(msg("Could not open document")), message);
      return;
    }
    if (message) {
      setNativeError(message);
      setNativeViewer("unavailable");
      return;
    }
    if (props.closeWithViewer || document.kind === "image") handleBack();
    else setNativeViewer("closed");
  };
  const fileMenu: AppBarMenu = {
    title: gt`File actions`,
    icon: "ellipsis",
    items: [
      ...(renderedMode
        ? [
            {
              id: "modes",
              inline: true,
              items: [
                {
                  id: "preview",
                  title:
                    renderedMode === "table"
                      ? gt({ context: "file view mode" })`Table`
                      : gt({ context: "file view mode" })`Preview`,
                  icon: renderedMode === "table" ? "tablecells" : "eye",
                  selected: activeMode !== "source",
                  onPress: () => setRendered(true),
                },
                {
                  id: "source",
                  title: gt({ context: "file view mode, raw source text" })`Source`,
                  icon: "doc.text",
                  selected: activeMode === "source",
                  onPress: () => setRendered(false),
                },
              ],
            },
          ]
        : []),
      ...(content && activeMode === "source"
        ? [
            {
              id: "word-wrap",
              title: appearance.codeWordBreak ? gt`Disable word wrap` : gt`Enable word wrap`,
              icon: "text.alignleft",
              onPress: () => setCodeWordBreak(!appearance.codeWordBreak),
            },
          ]
        : []),
      ...(content
        ? [
            {
              id: "copy",
              title: content.truncated ? gt`Copy preview` : gt`Copy contents`,
              icon: "doc.on.doc",
              onPress: () => copyTextWithHaptic(content.text),
            },
          ]
        : []),
      ...(uri
        ? [
            {
              id: "open-viewer",
              title: gt`Open in file viewer`,
              icon: "arrow.up.left.and.arrow.down.right",
              onPress: openNative,
            },
          ]
        : []),
      ...(onRemove
        ? [
            {
              id: "remove",
              title: gt`Remove from draft`,
              icon: "trash",
              destructive: true,
              onPress: onRemove,
            },
          ]
        : []),
    ],
  };
  return (
    <View className="flex-1 bg-sheet">
      <AppBar
        title={props.title ?? file.name}
        subtitle={props.subtitle}
        onBack={handleBack}
        actions={
          uri
            ? [
                {
                  accessibilityLabel: gt`Save or share`,
                  icon: "square.and.arrow.up",
                  loading: sharing,
                  onPress: () => void share(),
                },
              ]
            : []
        }
        menus={fileMenu.items.length ? [fileMenu] : []}
      />
      <BarStrip strip={props.details}>
        <AttachmentDocumentBody
          document={document}
          name={file.name}
          environmentId={props.environmentId}
          htmlRender={props.htmlRender ?? false}
          nativeViewer={nativeViewer}
          nativeError={nativeError}
          onOpenNative={openNative}
        />
      </BarStrip>
      {nativeOpen && nativeSource ? (
        <FilePreviewModal
          source={nativeSource}
          onRequestClose={handleNativeClose}
          onOpenError={(error) => {
            pendingNativeError.current = nativeViewerErrorMessage(error, messages);
          }}
        />
      ) : null}
    </View>
  );
}

type LoadedFile = { readonly uri: string; readonly dispose: () => void };

/**
 * The document of a file read through `load`, which brings a local copy of its bytes. With null
 * the file is read from `environmentId` instead; which of the two is settled when the page opens.
 */
export function useLoadedDocument(
  file: {
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly sizeBytes?: number;
  },
  environmentId: EnvironmentId | null,
  loadFile: ((signal: AbortSignal) => Promise<LoadedFile>) | null,
  /** A draft's file, already on this phone. */
  draft: FileBackedComposerAttachment | null = null,
) {
  const [loads] = useState(loadFile !== null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<
    { readonly uri: string } | { readonly failure: FileReadFailure } | null
  >(null);
  const load = useEffectEvent((signal: AbortSignal) => loadFile?.(signal));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- downloads the file for this page and releases the copy with it
  useEffect(() => {
    if (!loads) return;
    const controller = new AbortController();
    let loaded: LoadedFile | null = null;
    void load(controller.signal)?.then(
      (copy) => {
        if (controller.signal.aborted) return copy.dispose();
        loaded = copy;
        setResult({ uri: copy.uri });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ failure: fileReadFailure(error) });
      },
    );
    return () => {
      controller.abort();
      loaded?.dispose();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Try again starts the download over
  }, [loads, attempt]);
  const { id, name, mimeType, sizeBytes = 0 } = file;
  const uri = result && "uri" in result ? result.uri : null;
  const attachment: FileBackedComposerAttachment | null =
    uri === null ? draft : { id, name, mimeType, type: "file", sizeBytes, fileUri: uri };
  const waiting = loads && uri === null;
  const document = useAttachmentDocument({
    name,
    mimeType,
    sizeBytes,
    environmentId: waiting ? null : environmentId,
    attachment,
    attachmentId: id,
  });
  return {
    attachment,
    document: waiting
      ? {
          ...document,
          uri: null,
          error: null,
          failure: result && "failure" in result ? result.failure : null,
          retry: () => {
            setResult(null);
            setAttempt((value) => value + 1);
          },
        }
      : document,
  };
}

/** A reader for a file that has no address of its own. */
export function LoadedFileReader(props: {
  readonly file: { readonly id: string; readonly name: string; readonly mimeType: string };
  readonly subtitle: string;
  readonly details?: ReactNode;
  /** The computer whose rules the links and images of a Markdown file follow. */
  readonly environmentId: EnvironmentId | null;
  readonly load: (signal: AbortSignal) => Promise<LoadedFile>;
}) {
  const { file, environmentId } = props;
  const { attachment, document } = useLoadedDocument(file, environmentId, props.load);
  return (
    <FileReader
      file={file}
      subtitle={props.subtitle}
      details={props.details}
      nativeSource={attachment && { attachment }}
      environmentId={environmentId}
      document={document}
    />
  );
}
