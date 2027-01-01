import type { EnvironmentId } from "@t3tools/contracts";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { PdfPreview } from "../../components/PdfPreview";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { useContentTopInset } from "../../components/ui/useBarInset";
import type { useAttachmentDocument } from "../../lib/attachmentDocument";
import { isNostrekaRemoteUrl } from "../../nostreka/hostRouter";
import { HtmlRenderWebView } from "../threads/HtmlRenderWebView";
import { AudioFilePreview } from "./AudioFilePreview";
import { DelimitedFilePreview } from "./DelimitedFilePreview";
import { EpubFilePreview } from "./EpubFilePreview";
import { FileMarkdownPreview } from "./FileMarkdownPreview";
import { FilePreviewLoading, FilePreviewNotice } from "./FilePreviewFeedback";
import { SourceFileSurface } from "./SourceFileSurface";
import { WorkspaceFileWebPreview } from "./WorkspaceFileWebPreview";

export function nativeViewerKind(kind: ReturnType<typeof useAttachmentDocument>["kind"]) {
  if (kind === "image") return "image" as const;
  if (kind === "pdf") return "pdf" as const;
  if (kind === "video" || kind === "unsupported") return "document" as const;
  return null;
}

export function AttachmentDocumentBody(props: {
  readonly document: Pick<
    ReturnType<typeof useAttachmentDocument>,
    | "kind"
    | "activeMode"
    | "uri"
    | "content"
    | "table"
    | "error"
    | "needsText"
    | "retry"
    | "revision"
  > &
    Partial<
      Pick<ReturnType<typeof useAttachmentDocument>, "failure" | "share" | "sharing" | "refresh">
    >;
  readonly name: string;
  /** The page a PDF opens on. */
  readonly page?: number | undefined;
  readonly environmentId: EnvironmentId | null;
  readonly htmlRender: boolean;
  readonly nativeViewer: "pending" | "open" | "closed" | "unavailable" | null;
  readonly nativeError: string | null;
  readonly onOpenNative: () => void;
  readonly onOpenLink?: ((href: string) => void) | undefined;
}) {
  const { document } = props;
  const gt = useGT();
  const headerInset = useContentTopInset();
  const { share, failure } = document;
  if (failure === "gone" || failure === "failed") {
    return (
      <View className="flex-1 items-center justify-center bg-sheet px-6">
        <EmptyState
          title={gt`File unavailable`}
          {...(failure === "gone"
            ? { detail: gt`This file is no longer available.` }
            : {
                detail: gt`Couldn't open this file. Its computer may be offline or the file may be gone.`,
                actionLabel: gt`Try again`,
                onAction: document.retry,
              })}
        />
      </View>
    );
  }
  const noPreview = (detail: string, viewer?: "primary" | "secondary") => {
    const open = viewer ? (
      <Button tone={viewer} label={gt`Open in file viewer`} onPress={props.onOpenNative} />
    ) : null;
    return (
      <View className="flex-1 items-center justify-center bg-sheet px-6">
        <EmptyState
          title={gt`No preview for this format`}
          detail={detail}
          action={
            <View className="gap-2">
              {viewer === "primary" ? open : null}
              {share ? (
                <Button
                  tone={viewer === "primary" ? "secondary" : "primary"}
                  label={gt`Download or share`}
                  loading={document.sharing ?? false}
                  onPress={() => void share()}
                />
              ) : null}
              {viewer === "secondary" ? open : null}
            </View>
          }
        />
      </View>
    );
  };
  if (failure === "not-text") return noPreview(gt`Download or share it to open it in another app.`);
  if (document.error) {
    return (
      <View className="flex-1 items-center justify-center bg-sheet px-6">
        <EmptyState
          title={gt`File unavailable`}
          detail={document.error}
          actionLabel={gt`Try again`}
          onAction={document.retry}
        />
      </View>
    );
  }
  if (props.nativeViewer === "pending" || props.nativeViewer === "open") {
    return <FilePreviewLoading message={gt`Opening in file viewer...`} />;
  }
  // ZIP text entries are read into memory and have no file URI.
  if (document.needsText ? !document.content : !document.uri) {
    return <FilePreviewLoading message={gt`Loading file...`} />;
  }
  if (document.needsText && document.content) {
    const { content, table } = document;
    return (
      <View className="flex-1 bg-sheet" style={{ paddingTop: content.truncated ? headerInset : 0 }}>
        {content.truncated ? (
          <FilePreviewNotice title={gt`Partial file`}>
            {gt`Preview limited to the first 1 MB. Save or share the file to read it in full.`}
          </FilePreviewNotice>
        ) : null}
        {table && document.activeMode === "table" ? (
          <DelimitedFilePreview table={table} />
        ) : document.activeMode === "markdown" && props.environmentId ? (
          <FileMarkdownPreview
            cwd=""
            relativePath=""
            environmentId={props.environmentId}
            threadId={null}
            markdown={content.text}
            captured
            onOpenLink={props.onOpenLink}
          />
        ) : (
          <SourceFileSurface contents={content.text} path={props.name} selectable />
        )}
      </View>
    );
  }
  if (!document.uri) return null;
  if (document.kind === "epub")
    return <EpubFilePreview key={document.uri} uri={document.uri} name={props.name} />;
  if (document.kind === "audio") {
    return <AudioFilePreview key={document.revision} uri={document.uri} onRetry={document.retry} />;
  }
  if (document.kind === "html") {
    // A page of its own origin cannot load from Connect, and a local copy must not get a file origin.
    return props.htmlRender ||
      !/^https?:/.test(document.uri) ||
      isNostrekaRemoteUrl(document.uri) ? (
      <HtmlRenderWebView key={document.uri} uri={document.uri} title={props.name} nested={false} />
    ) : (
      <WorkspaceFileWebPreview uri={document.uri} />
    );
  }
  if (document.kind === "pdf" && props.nativeViewer === null)
    return (
      <View className="flex-1" style={{ paddingTop: headerInset }}>
        <PdfPreview
          key={document.uri}
          uri={props.page ? `${document.uri}#page=${props.page}` : document.uri}
          {...(document.refresh ? { refreshUri: document.refresh } : {})}
        />
      </View>
    );
  if (document.kind === "image" && props.nativeViewer === null)
    return (
      <Pressable
        className="flex-1"
        style={{ paddingTop: headerInset }}
        accessibilityRole="imagebutton"
        accessibilityLabel={props.name}
        onPress={props.onOpenNative}
      >
        <Image source={document.uri} contentFit="contain" style={{ flex: 1 }} />
      </Pressable>
    );
  return props.nativeError
    ? noPreview(props.nativeError, "secondary")
    : noPreview(gt`This format opens in the file viewer.`, "primary");
}
