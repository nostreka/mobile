import { requireNativeView } from "expo";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View, type ViewProps } from "react-native";
import { WebView } from "react-native-webview";

import { FilePreviewLoading, FilePreviewNotice } from "../features/files/FilePreviewFeedback";
import { nativeAsset } from "../lib/nativeAsset";
import { pdfInitialPage } from "../lib/pdfPreview";
import { webViewDecelerationRate } from "../lib/webViewDecelerationRate";
import { isNostrekaRemoteUrl } from "../nostreka/hostRouter";
import { ControlPill } from "./ui/ControlPill";

const PdfPage = requireNativeView<ViewProps & { readonly url: string; readonly page: number }>(
  "T3NativeControls",
  "PdfPage",
);

export interface PdfPreviewProps {
  /** Opens on the page that its `#page=` names. On iOS only a local file does. */
  readonly uri: string;
  /** Mints a fresh URL for Retry, since a reconnect can move the environment to a new address. */
  readonly refreshUri?: () => Promise<string | null>;
}

export function PdfPreview(props: PdfPreviewProps) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState({ count: 0, uri: props.uri });
  const { uri } = attempt;
  const remote = isNostrekaRemoteUrl(uri);
  const [local, setLocal] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- WKWebView cannot resolve a Connect host, so the file is downloaded and released with the view
  useEffect(() => {
    if (!isNostrekaRemoteUrl(attempt.uri)) return;
    const controller = new AbortController();
    let dispose = () => {};
    void nativeAsset(attempt.uri, controller.signal, "preview.pdf").then(
      (file) => {
        dispose = file.dispose;
        setLocal(file.uri);
      },
      () => {
        if (!controller.signal.aborted) setError(gt`The PDF could not be loaded.`);
      },
    );
    return () => {
      controller.abort();
      dispose();
    };
  }, [attempt, gt]);
  const retry = async () => {
    const next = await props.refreshUri?.().catch(() => null);
    setLocal(null);
    setError(null);
    setAttempt(({ count, uri }) => ({ count: count + 1, uri: next ?? uri }));
  };
  if (error)
    return (
      <View className="flex-1 gap-4 bg-card">
        <FilePreviewNotice title={gt`Could not load PDF`}>{error}</FilePreviewNotice>
        <View className="items-center">
          <ControlPill label={gt`Try again`} variant="pill" onPress={() => void retry()} />
        </View>
      </View>
    );
  if (remote && local === null)
    return <FilePreviewLoading message={gt`Loading PDF...`} background="card" />;
  const page = pdfInitialPage(uri);
  if (page > 1 && uri.startsWith("file:"))
    return (
      <View className="flex-1 bg-card">
        <PdfPage url={uri.split("#", 1)[0]!} page={page} style={{ flex: 1 }} />
      </View>
    );
  return (
    <View className="flex-1 bg-card">
      <WebView
        key={attempt.count}
        source={{ uri: local ?? uri }}
        originWhitelist={["*"]}
        automaticallyAdjustContentInsets={false}
        decelerationRate={webViewDecelerationRate}
        contentInsetAdjustmentBehavior="never"
        startInLoadingState
        onError={(event) =>
          setError(event.nativeEvent.description || gt`The PDF could not be loaded.`)
        }
        onHttpError={(event) =>
          setError(gt`The server returned HTTP ${{ statusCode: event.nativeEvent.statusCode }}.`)
        }
        renderLoading={() => <FilePreviewLoading message={gt`Loading PDF...`} background="card" />}
        style={{ flex: 1, backgroundColor: "transparent" }}
      />
    </View>
  );
}
