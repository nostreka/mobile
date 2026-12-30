import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT,
  htmlRenderFileName,
  htmlRenderFrameHeight,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  readHtmlRenderImageRequest,
  type HtmlRenderReference,
  type HtmlRenderTheme,
} from "@t3tools/shared/htmlRender";
import { T, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { Platform, Pressable, View, type ColorValue } from "react-native";
import { File } from "expo-file-system";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { AppText as Text } from "../../components/ui/AppText";
import { mobileHtmlRenderTheme } from "../../lib/htmlRenderTheme";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { isNostrekaRemoteUrl, nostrekaHostRouter } from "../../nostreka/hostRouter";
import { isLocalUri } from "../../lib/attachmentDocument";
import { useAssetUrlState, useRefreshAssetUrl } from "../../state/assets";
import { fileNoticeLabel, fileVersionLabel } from "../../nostreka/fileState";
import { useOpensFromLibrary } from "../../nostreka/savedFile";
import { ThreadFilesContext } from "../../nostreka/threadFiles";
import { threadFileParams } from "../files/threadFileParams";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";

const ROW_BOTTOM_MARGIN = 8;
const ACTION_ROW_HEIGHT = 32;
const FULL_SCREEN_GUTTER = 16;

export function htmlRenderRowHeight(frameHeight: number) {
  return ACTION_ROW_HEIGHT + frameHeight + ROW_BOTTOM_MARGIN;
}

export function useHtmlRenderTheme() {
  const { themeId, themeAppearance, themeVariables, systemColorsActive } =
    useAppearancePreferences();
  return mobileHtmlRenderTheme({
    themeId,
    appearance: themeAppearance,
    variables: themeVariables,
    systemColors: systemColorsActive,
    platform: Platform.OS,
  });
}

function postTheme(view: WebView<object> | null, theme: HtmlRenderTheme) {
  view?.injectJavaScript(
    `window.postMessage(${JSON.stringify(htmlRenderThemeMessage(theme))}, "*"); true;`,
  );
}

const OVERFLOW_MESSAGE_TYPE = "t3-html-render-overflow";

const OVERFLOW_SCRIPT = `(function(){var last;function report(){var d=document.documentElement,b=document.body;var x=Math.max(d.scrollWidth,b?b.scrollWidth:0)>window.innerWidth+1,y=Math.max(d.scrollHeight,b?b.scrollHeight:0)>window.innerHeight+1,o=x+","+y;if(o===last)return;last=o;window.ReactNativeWebView.postMessage(JSON.stringify({type:${JSON.stringify(OVERFLOW_MESSAGE_TYPE)},x:x,y:y}));}report();if(window.ResizeObserver){var r=new ResizeObserver(report);r.observe(document.documentElement);if(document.body)r.observe(document.body);}window.addEventListener("resize",report);})();true;`;

type Overflow = { readonly x: boolean; readonly y: boolean };

const NO_OVERFLOW: Overflow = { x: false, y: false };

function readOverflowMessage(message: unknown): Overflow | null {
  return typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OVERFLOW_MESSAGE_TYPE &&
    "x" in message &&
    typeof message.x === "boolean" &&
    "y" in message &&
    typeof message.y === "boolean"
    ? { x: message.x, y: message.y }
    : null;
}

function parseMessage(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function imagePreviewSource(message: unknown): FilePreviewSource | null {
  const request = readHtmlRenderImageRequest(message);
  if (request === undefined) return null;
  const gallery = request.images.map((image) => ({
    kind: "image" as const,
    uri: image.src,
    name: image.name,
  }));
  const selected = gallery[request.index];
  return selected ? { ...selected, gallery } : null;
}

// Inline HTML loses the server's CSP sandbox header. Keep the untrusted document in an opaque frame.
// WebKit can report the outer page as loaded before the frame's document exists, so the frame gets
// the latest theme again once it loads.
async function framedHtmlPage(uri: string, signal: AbortSignal) {
  const response = isLocalUri(uri)
    ? new File(uri)
    : await nostrekaHostRouter.fetch(uri, { signal });
  if ("ok" in response && !response.ok) throw new Error("HTML preview unavailable");
  const html = await response.text();
  const srcdoc = JSON.stringify(html).replaceAll("<", "\\u003c");
  return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style>
<iframe sandbox="allow-scripts allow-forms allow-popups allow-downloads" referrerpolicy="no-referrer"></iframe>
<script>
const frame = document.querySelector("iframe");
let theme;
frame.addEventListener("load", () => {
  if (theme) frame.contentWindow.postMessage(theme, "*");
});
window.addEventListener("message", event => {
  if (event.source === window) {
    theme = event.data;
    frame.contentWindow.postMessage(theme, "*");
  }
  if (event.source !== frame.contentWindow) return;
  if (event.data?.method === "ui/open-link") {
    const url = event.data.params?.url;
    if (document.activeElement === frame && navigator.userActivation?.isActive &&
        typeof url === "string" && /^https?:/.test(url)) window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  window.ReactNativeWebView.postMessage(JSON.stringify(event.data));
});
frame.srcdoc = ${srcdoc};
</script>`;
}

const withoutFragment = (url: string) => url.split("#", 1)[0];

export function HtmlRenderWebView(props: {
  readonly uri: string;
  readonly title: string;
  readonly nested: boolean;
  readonly onLoadError?: () => void;
}) {
  const theme = useHtmlRenderTheme();
  const openLink = useOpenPullRequest();
  const [initialTheme] = useState(theme);
  const [generation, setGeneration] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [overflow, setOverflow] = useState(NO_OVERFLOW);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const webView = useRef<WebView<object>>(null);
  const crashes = useRef(0);
  const shownTheme = useRef<HtmlRenderTheme | null>(null);
  const remote = isNostrekaRemoteUrl(props.uri) || isLocalUri(props.uri);
  const [page, setPage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const onLoadError = useEffectEvent(() => {
    setFailed(true);
    props.onLoadError?.();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The native WebView cannot resolve the Connect host. Cancel the fetch with its keyed view.
  useEffect(() => {
    if (!remote || failed || page !== null) return;
    const controller = new AbortController();
    void framedHtmlPage(props.uri, controller.signal).then(
      (html) => {
        if (!controller.signal.aborted) setPage(html);
      },
      () => {
        if (!controller.signal.aborted) onLoadError();
      },
    );
    return () => controller.abort();
  }, [remote, props.uri, failed, page]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts theme changes into the already loaded WebView
  useEffect(() => {
    if (shownTheme.current === null || shownTheme.current === theme) return;
    shownTheme.current = theme;
    postTheme(webView.current, theme);
  }, [theme]);
  const restart = () => {
    crashes.current += 1;
    if (crashes.current > 1) {
      props.onLoadError?.();
      return;
    }
    shownTheme.current = null;
    setLoaded(false);
    setOverflow(NO_OVERFLOW);
    setGeneration((value) => value + 1);
  };
  if (remote && page === null) {
    return (
      <View className="flex-1 items-center justify-center">
        {failed ? (
          <Pressable
            accessibilityRole="button"
            className="items-center gap-2 p-4"
            onPress={() => setFailed(false)}
          >
            <Text>
              <T>Page unavailable</T>
            </Text>
            <Text>
              <T>Try again</T>
            </Text>
          </Pressable>
        ) : (
          <AppActivityIndicator />
        )}
      </View>
    );
  }
  const source =
    page === null ? { uri: props.uri + htmlRenderThemeFragment(initialTheme) } : { html: page };
  const scrollable = remote || !props.nested || overflow.x || overflow.y;
  return (
    <View
      style={
        props.nested
          ? { flex: 1 }
          : {
              flex: 1,
              paddingHorizontal: FULL_SCREEN_GUTTER,
              backgroundColor: theme.variables["--background"],
            }
      }
    >
      <WebView<object>
        key={generation}
        ref={webView}
        source={source}
        {...(remote ? { originWhitelist: ["*"] } : {})}
        accessibilityLabel={props.title}
        style={{ flex: 1, backgroundColor: "transparent" }}
        allowsInlineMediaPlayback
        contentInsetAdjustmentBehavior={props.nested ? "never" : "automatic"}
        bounces={!props.nested}
        showsVerticalScrollIndicator={!props.nested}
        showsHorizontalScrollIndicator={!props.nested}
        scrollEnabled={scrollable}
        decelerationRate={webViewDecelerationRate}
        // Android's patched WebView always keeps horizontal drags. Only pages
        // with vertical overflow hold vertical drags until they reach an edge.
        nestedScrollEnabled={props.nested && (remote || overflow.y)}
        overScrollMode={props.nested ? "never" : "always"}
        onShouldStartLoadWithRequest={(request) =>
          request.isTopFrame === false ||
          (remote
            ? request.url === "about:blank" || request.url === "about:srcdoc"
            : withoutFragment(request.url) === withoutFragment(props.uri))
        }
        onOpenWindow={(event) => {
          const url = event.nativeEvent.targetUrl;
          if (/^https?:/i.test(url)) void openLink(url);
        }}
        onLoadEnd={() => {
          setLoaded(true);
          shownTheme.current = theme;
          if (remote || theme !== initialTheme) postTheme(webView.current, theme);
        }}
        onError={props.onLoadError}
        onHttpError={props.onLoadError}
        onContentProcessDidTerminate={restart}
        onRenderProcessGone={restart}
        injectedJavaScript={
          remote
            ? "true;"
            : props.nested
              ? OVERFLOW_SCRIPT + HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT
              : HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT
        }
        onMessage={(event: WebViewMessageEvent) => {
          const message = parseMessage(event.nativeEvent.data);
          const image = imagePreviewSource(message);
          if (image !== null) {
            setPreview(image);
            return;
          }
          const next = props.nested ? readOverflowMessage(message) : null;
          if (next !== null) setOverflow(next);
        }}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
      {loaded ? null : (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <AppActivityIndicator />
        </View>
      )}
    </View>
  );
}

export function ThreadHtmlRender(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly render: HtmlRenderReference;
  readonly frameWidth: number;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const messages = useMessages();
  const { attachmentId, title, version } = props.render;
  const { notice } = useContext(ThreadFilesContext).state(props.render);
  const about = [
    "HTML",
    ...(version === undefined ? [] : [fileVersionLabel(version)]),
    ...(notice ? [fileNoticeLabel(notice, messages)] : []),
  ];
  const height = htmlRenderFrameHeight(props.render, props.frameWidth);
  const fileName = htmlRenderFileName(title);
  const opensFromLibrary = useOpensFromLibrary({
    name: fileName,
    mimeType: "text/html",
    fileRef: props.render.fileRef,
  });
  const resource = {
    _tag: "attachment" as const,
    attachmentId,
    fileName,
    mimeType: "text/html",
    disposition: "inline" as const,
  };
  const asset = useAssetUrlState(props.environmentId, resource);
  const refresh = useRefreshAssetUrl(props.environmentId, resource);
  // Signed URLs are re-minted periodically; following them would reload the page.
  const [uri, setUri] = useState<string | null>(null);
  if (uri === null && asset._tag === "Success") setUri(asset.url);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retried = useRef(false);
  const handleLoadError = () => {
    if (retried.current) {
      setFailed(true);
      return;
    }
    retried.current = true;
    void refresh().then((next) => {
      if (next === null) setFailed(true);
      else if (next !== uri) setUri(next);
      else setAttempt((value) => value + 1);
    });
  };

  return (
    <View style={{ marginBottom: ROW_BOTTOM_MARGIN }}>
      <View style={{ height: ACTION_ROW_HEIGHT }} className="flex-row items-start gap-2">
        <PierreEntryIcon path={fileName} kind="file" size={16} style={{ marginTop: 6 }} />
        {/* The list knows this row's height in advance, so its text cannot grow past one line. */}
        <View className="min-w-0 flex-1 flex-row gap-1.5 pt-1.5">
          <Text
            className="min-w-0 shrink font-t3-medium text-xs text-foreground"
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
          >
            {title}
          </Text>
          <Text
            className="shrink-0 text-xs text-foreground-muted"
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
          >
            {about.join(" · ")}
          </Text>
        </View>
        {(uri !== null && !failed) || opensFromLibrary ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[gt`Open ${{ title }}`, ...about].join(", ")}
            hitSlop={8}
            className="h-7 w-7 items-center justify-center rounded-full border border-border/60 bg-card/80"
            onPress={() =>
              navigation.navigate(
                "ThreadAttachment",
                threadFileParams(props.environmentId, props.threadId, {
                  id: attachmentId,
                  name: fileName,
                  mimeType: "text/html",
                  sizeBytes: 0,
                  htmlRender: true,
                }),
              )
            }
          >
            <SymbolView
              name="arrow.up.left.and.arrow.down.right"
              size={12}
              tintColor={props.iconColor}
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>
      <View style={{ height }}>
        {uri !== null && !failed ? (
          <HtmlRenderWebView
            key={`${uri}:${attempt}`}
            uri={uri}
            title={title}
            nested
            onLoadError={handleLoadError}
          />
        ) : failed || asset._tag === "Failure" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Reload ${{ title }}`}
            className="flex-1 items-center justify-center"
            onPress={() => {
              retried.current = false;
              setFailed(false);
              if (uri === null) void refresh().then((next) => next !== null && setUri(next));
            }}
          >
            <Text className="text-sm text-foreground-muted">
              <T>Page unavailable</T>
            </Text>
          </Pressable>
        ) : (
          <View className="flex-1 items-center justify-center">
            <AppActivityIndicator />
          </View>
        )}
      </View>
    </View>
  );
}
