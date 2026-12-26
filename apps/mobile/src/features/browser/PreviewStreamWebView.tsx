import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { Button } from "../../components/ui/Button";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import * as Dialog from "../../components/ui/Dialog";
import geckoViewer from "@t3tools/mobile-gecko-viewer";
import previewStreamScript from "@t3tools/mobile-preview-stream";
import {
  previewStreamControlLabel,
  previewStreamHostSetupMessage,
  type PreviewStreamControl,
  type PreviewStreamDownload,
  type PreviewStreamFileChooser,
  type PreviewStreamInput,
  type PreviewStreamSelectMenu,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import type {
  EnvironmentId,
  PreviewStreamHostSetup,
  RemoteBrowserDescriptor,
} from "@t3tools/contracts";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { type M, getMessages, msg, useGT, useLocale, useMessages } from "gt-react-native";
import { AccessibilityInfo, Platform, Pressable, TextInput, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { LegendList } from "@legendapp/list/react-native";
import { WebView } from "react-native-webview";
import * as Clipboard from "expo-clipboard";

import { AppText } from "../../components/ui/AppText";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { Sheet } from "../../components/ui/Sheet";
import { PdfPreview } from "../../components/PdfPreview";
import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import { removePickerCacheFiles } from "../../lib/composerImages";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { isNostrekaRemoteUrl, nostrekaHostRouter } from "../../nostreka/hostRouter";
import { createMediaBridge } from "../../nostreka/mediaBridge";
import { createSettler } from "../../nostreka/pageSettler";
import { RelayLimitNotice, useRelayLimit } from "../../nostreka/RelayLimit";
import type { BrowserCatalogTab } from "../../nostreka/connect/browser-page.mjs";
import { RemotePageBar } from "../../nostreka/RemotePageBar";
import { type Shown, tabKey } from "../../nostreka/remotePages.mjs";
import { dispatchPages, openPageViewer, useRemotePage } from "../../nostreka/remotePagesStore";
import { BROWSER_STREAM_ACCESS, usePreviewStreamAccess } from "../../state/preview";
import { uuidv4 } from "../../lib/uuid";
import { previewPromptText } from "./previewPromptText";

import {
  previewStreamDocument,
  previewStreamMessage,
  type PreviewStreamConfiguration,
} from "./preview-stream-document";

export interface PreviewStreamRef {
  readonly command: (input: PreviewStreamInput) => void;
  readonly paste: () => void;
  readonly togglePictureInPicture: () => void;
}

export interface PreviewPictureInPictureState {
  readonly supported: boolean;
  readonly active: boolean;
}

/** `gecko` marks a tab in Firefox, which takes fewer commands than Chromium. */
export type PreviewTabControl = PreviewStreamControl & { readonly gecko?: true };

type NativeStreamBridge = {
  readonly ref?: Ref<PreviewStreamRef>;
  readonly onUnauthorized: () => void;
  /** Asks for fresh access after a refusal, once `delayMs` has passed. */
  readonly onRefused: (delayMs: number) => void;
  readonly onGone?: () => void;
  readonly onViewport?: (viewport: { readonly width: number; readonly height: number }) => void;
  /** The direction a drag scrolls the page, every few dozen pixels of it. */
  readonly onScrollDirection?: (direction: "up" | "down") => void;
  readonly onControl?: (control: PreviewTabControl | null) => void;
  readonly onPictureInPicture?: (state: PreviewPictureInPictureState, detail?: string) => void;
  /** True while frames show, so commands reach the page. */
  readonly onStreamingChange?: (streaming: boolean) => void;
  readonly compact?: boolean;
  readonly pdfUri?: string | null;
  readonly environmentId: EnvironmentId;
  /** Set for a tab in the owner's Browser. */
  readonly remoteBrowser?: RemoteBrowserDescriptor | undefined;
  /** The page opened a window, or closed itself: the tab to show next. */
  readonly onFollow?: (page: BrowserCatalogTab) => void;
  /** Opens the list of sites the owner's Browser stays signed in to. */
  readonly onKeptSignIns?: () => void;
  /** The thread that sees a page of the owner's Browser. */
  readonly threadTitle?: string | null;
  /** Lets an agent see the person's own page. */
  readonly onInvite?: () => void;
  readonly onStopSharing?: () => void;
};

async function sendFilesToPage(chooser: PreviewStreamFileChooser, pick: boolean) {
  const body = new FormData();
  const stagedUris: string[] = [];
  if (pick) {
    const { getDocumentAsync } = await import("expo-document-picker");
    const endHandoff = beginForegroundHandoff();
    let result: Awaited<ReturnType<typeof getDocumentAsync>>;
    try {
      result = await getDocumentAsync({ multiple: chooser.multiple, copyToCacheDirectory: true });
    } finally {
      endHandoff();
    }
    for (const asset of result.canceled ? [] : result.assets) {
      stagedUris.push(asset.uri);
      body.append("file", {
        uri: asset.uri,
        name: asset.name,
        type: asset.mimeType ?? "application/octet-stream",
      } as unknown as Blob);
    }
  }
  try {
    const response = await fetch(chooser.uploadUrl, {
      method: "POST",
      body,
      credentials: chooser.credentials ? "include" : "omit",
    });
    if (!response.ok)
      throw new Error(
        (await response.text()) || (await getMessages())(msg("The upload was refused.")),
      );
  } finally {
    await removePickerCacheFiles(stagedUris);
  }
}

function offerDownload(download: PreviewStreamDownload, m: M) {
  Dialog.alert(m(msg`Downloaded ${{ fileName: download.fileName }}`), undefined, [
    { text: m(msg("Not now")), style: "cancel" },
    {
      text: m(msg("Save or share")),
      onPress: () =>
        void downloadAndShareAttachment({
          url: download.url,
          attachment: { name: download.fileName, mimeType: "application/octet-stream" },
          signal: new AbortController().signal,
        }).catch((cause: unknown) =>
          Dialog.alert(
            m(msg("Could not save the download")),
            cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : undefined,
          ),
        ),
    },
  ]);
}

const MAX_REFUSALS = 3;

export function PreviewStreamWebView(
  props: Omit<PreviewStreamConfiguration, "access" | "connect" | "labels"> &
    Omit<NativeStreamBridge, "onUnauthorized" | "onRefused"> & {
      readonly paused?: boolean;
    },
) {
  const host = usePreviewStreamAccess(props.environmentId);
  const { error, refresh, retryAfter } = host;
  const access = props.remoteBrowser ? BROWSER_STREAM_ACCESS : host.access;
  const relayLimit = useRelayLimit(props.environmentId);
  const gt = useGT();
  if (relayLimit && !props.remoteBrowser)
    return <RelayLimitNotice {...relayLimit} compact={props.compact} />;
  if (access && !props.paused) {
    return (
      <AuthorizedPreviewStream
        {...props}
        access={access}
        onUnauthorized={refresh}
        onRefused={retryAfter}
      />
    );
  }
  return (
    <View
      className={
        props.compact
          ? "flex-1 items-center justify-center"
          : "flex-1 items-center justify-center gap-4 px-6"
      }
    >
      {props.compact || !error ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
      {!props.compact && (
        <>
          <AppText
            selectable={!!error}
            className={
              error ? "text-center text-sm text-foreground-muted" : "text-sm text-foreground-muted"
            }
          >
            {error || gt`Connecting to browser...`}
          </AppText>
          {error && (
            <View className="items-center">
              <Button label={gt`Retry`} tone="secondary" onPress={refresh} />
            </View>
          )}
        </>
      )}
    </View>
  );
}

function AuthorizedPreviewStream({
  ref,
  ...props
}: Omit<PreviewStreamConfiguration, "connect" | "labels"> & NativeStreamBridge) {
  const gt = useGT();
  const locale = useLocale();
  const [attempt, setAttempt] = useState(0);
  const [previousAccess, setPreviousAccess] = useState(props.access);
  // Wait for refreshed access, including cookie credentials with unchanged JSON.
  if (props.access !== previousAccess) {
    setPreviousAccess(props.access);
    setAttempt((current) => current + 1);
  }
  const processRetried = useRef(false);
  const unauthorized = useRef(0);
  const connect = isNostrekaRemoteUrl(props.access.httpBase);
  const configuration = JSON.stringify({
    access: props.access,
    connect,
    threadId: props.threadId,
    tabId: props.tabId,
    interactive: props.interactive,
    background: props.background,
    labels: {
      page: gt`Browser page`,
      pageInput: gt`Browser page input`,
      pictureInPictureNotReady: gt`The page has not shown yet. Try again in a moment.`,
      pictureInPictureUnavailable: gt`Picture in picture is unavailable.`,
      emptyPage: gt`No page is open. Enter an address above.`,
      refused: gt`The page did not accept that. Check it and try again.`,
      hidden: props.remoteBrowser
        ? gt`This page is private. Take control to see it.`
        : gt`This page is hidden for now, for example during a private sign-in. It returns when control changes.`,
      viewer: {
        language: locale,
        page: gt`Browser page`,
        password: gt`Password`,
        code: gt`One-time code`,
        private: gt`Choose Private sign-in to type a password, a code or card details.`,
        list: gt`Choose an option`,
        answer: gt`Dialog response`,
        waits: gt`Take control to respond.`,
        leaveQuestion: gt`Leave this page?`,
        leaveHint: gt`Unsaved changes may be lost.`,
        stay: gt({ context: "stays on a web page" })`Stay`,
        leave: gt`Leave page`,
        ok: gt`OK`,
        cancel: gt`Cancel`,
        files: gt`The page asks for a file. You can’t send files from the phone yet.`,
        outlined: gt`The field to fill in is outlined.`,
        lostText: gt`Browser was updated and this page loaded again. The text typed here is gone.`,
        lostPrivate: gt`Browser was updated and this page loaded again. Start the sign-in again.`,
        lostPage: gt`Browser was updated and this page loaded again. Something open on it may be gone.`,
      },
    },
  } satisfies PreviewStreamConfiguration);
  return (
    <PreviewStreamDocumentView
      key={`${attempt}:${configuration}`}
      {...props}
      ref={ref}
      configuration={configuration}
      connectBaseUrl={connect ? props.access.httpBase : null}
      onUnauthorized={() => {
        const refusals = ++unauthorized.current;
        if (refusals >= MAX_REFUSALS) return false;
        props.onRefused(refusals === 1 ? 0 : 1_000 * 2 ** (refusals - 1));
        return true;
      }}
      onRetry={() => {
        processRetried.current = false;
        unauthorized.current = 0;
        // Its access never changes, so only a new view connects again.
        if (props.remoteBrowser) setAttempt((current) => current + 1);
        else props.onUnauthorized();
      }}
      onStreaming={() => {
        processRetried.current = false;
        unauthorized.current = 0;
      }}
      onRecoverProcess={() => {
        if (processRetried.current) return false;
        processRetried.current = true;
        setAttempt((current) => current + 1);
        return true;
      }}
    />
  );
}

function PreviewStreamDocumentView({
  ref,
  configuration,
  connectBaseUrl,
  threadId,
  tabId,
  interactive,
  background,
  compact,
  pdfUri,
  onUnauthorized,
  onGone,
  onFollow,
  onKeptSignIns,
  threadTitle = null,
  onInvite,
  onStopSharing,
  onViewport,
  onScrollDirection,
  onControl,
  onPictureInPicture,
  onStreamingChange,
  onRetry,
  onStreaming,
  onRecoverProcess,
  environmentId,
  remoteBrowser,
}: Omit<NativeStreamBridge, "onUnauthorized" | "onRefused"> & {
  readonly configuration: string;
  /** Set when the stream has to cross the host's Connect channel. */
  readonly connectBaseUrl: string | null;
  readonly threadId: string;
  readonly tabId: string;
  readonly interactive: boolean;
  readonly background: string;
  readonly onUnauthorized: () => boolean;
  readonly onRetry: () => void;
  readonly onStreaming: () => void;
  readonly onRecoverProcess: () => boolean;
}) {
  const navigation = useNavigation();
  const webView = useRef<WebView<object>>(null);
  const [token] = useState(uuidv4);
  const bridge = useRef<ReturnType<typeof createMediaBridge> | null>(null);
  // A tab in the owner's Browser changes hands in remotePagesStore.ts, never through the WebView.
  const settler = useRef<ReturnType<typeof createSettler> | null>(null);
  const remoteTab = tabKey(remoteBrowser);
  const page = useRemotePage(remoteTab);
  // The answer about sharing belongs to the request and the control period it was asked about.
  const [sharing, setSharing] = useState<Shown | null>(null);
  if (
    sharing &&
    (!page.live ||
      page.shown.epoch !== sharing.epoch ||
      page.shown.request !== sharing.request ||
      page.holder?.private !== true)
  )
    setSharing(null);
  const gt = useGT();
  const messages = useMessages();
  const active = useRef(false);
  // A list update brings an equal descriptor in a new object. The stream must not restart for it.
  const openedBrowser = useRef(
    remoteBrowser ? { remote: remoteBrowser, environmentId } : undefined,
  );
  const failed = useRef(false);
  const bootstrapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<"connecting" | "streaming" | "error">("connecting");
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [hostSetup, setHostSetup] = useState<PreviewStreamHostSetup | null>(null);
  const [control, setControl] = useState<PreviewTabControl | null>(null);
  const dialogRef = useRef<PreviewStreamControl["dialog"]>(null);
  const [promptText, setPromptText] = useState("");
  const [password, setPassword] = useState("");
  const [fileChooser, setFileChooser] = useState<PreviewStreamFileChooser | null>(null);
  const [uploadingChooser, setUploadingChooser] = useState<PreviewStreamFileChooser | null>(null);
  const fileChooserBusy = fileChooser !== null && uploadingChooser === fileChooser;
  const answerFileChooser = (pick: boolean) => {
    const chooser = fileChooser;
    if (!chooser || fileChooserBusy) return;
    setUploadingChooser(chooser);
    // A rejected upload leaves the page's chooser open, so keep offering it until one succeeds.
    void sendFilesToPage(chooser, pick)
      .then(
        () => setFileChooser((current) => (current === chooser ? null : current)),
        (cause: unknown) =>
          Dialog.alert(
            messages(msg("Could not send the files to the page")),
            cause instanceof Error
              ? (errorDisplayMessage(cause, messages) ?? cause.message)
              : undefined,
          ),
      )
      .finally(() => setUploadingChooser((current) => (current === chooser ? null : current)));
  };
  const [selectMenu, setSelectMenu] = useState<PreviewStreamSelectMenu | null>(null);
  const command = (input: PreviewStreamInput) =>
    webView.current?.injectJavaScript(
      `window.T3PreviewStream?.command(${JSON.stringify(input)}); true;`,
    );
  // Reads here rather than in the screen: a tab switch during the iOS paste prompt unmounts
  // this view and nulls its WebView ref, so the text can never type into another tab.
  const paste = () =>
    void Clipboard.getStringAsync().then(
      (text) => {
        if (text) command({ type: "text", text });
      },
      () => Dialog.alert(messages(msg("Could not read the clipboard"))),
    );
  const clearBootstrapTimer = () => {
    if (bootstrapTimer.current === null) return;
    clearTimeout(bootstrapTimer.current);
    bootstrapTimer.current = null;
  };
  const fail = (message: string) => {
    if (!active.current || failed.current) return;
    failed.current = true;
    clearBootstrapTimer();
    settler.current?.stop();
    if (remoteTab) dispatchPages({ type: "holder", tab: remoteTab, holder: null });
    bridge.current?.stop();
    webView.current?.injectJavaScript("window.T3PreviewStream?.stop(); true;");
    onStreamingChange?.(false);
    setControl(null);
    setFileChooser(null);
    setSelectMenu(null);
    onControl?.(null);
    setError(message);
    setStatus("error");
  };
  const bootstrapTimedOut = useEffectEvent(() =>
    fail(messages(msg("Browser viewer could not start. Reconnect to try again."))),
  );
  const streamEnded = useEffectEvent(() => {
    onStreamingChange?.(false);
    onControl?.(null);
  });
  const followTab = useEffectEvent((next: BrowserCatalogTab) => onFollow?.(next));
  const refocus = useEffectEvent(() => {
    // The person can have opened another screen while the hand-back was still going on.
    if (!navigation.isFocused()) return;
    webView.current?.requestFocus();
    webView.current?.injectJavaScript("window.T3PreviewStream?.refocus(); true;");
  });
  // The stream lives exactly as long as this view.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the bootstrap timeout and stops the WebView stream when this view unmounts
  useLayoutEffect(() => {
    active.current = true;
    const view = webView.current;
    let closeViewer = () => {};
    if (connectBaseUrl !== null) {
      const media = createMediaBridge(
        nostrekaHostRouter,
        connectBaseUrl,
        { threadId, tabId, interactive },
        (id, event) =>
          view?.injectJavaScript(
            `window.T3PreviewStream?.deliverSocketEvent(${id}, ${JSON.stringify(event)}); true;`,
          ),
        openedBrowser.current && {
          ...openedBrowser.current,
          onFollow: (next) => followTab(next),
        },
      );
      bridge.current = media;
      const opened = openedBrowser.current;
      if (opened) {
        const { wait, ...answers } = createSettler((attempt) =>
          view?.injectJavaScript(`window.T3PreviewStream?.settle(${attempt}); true;`),
        );
        settler.current = { wait, ...answers };
        closeViewer = openPageViewer(opened, {
          settle: wait,
          change: media.change,
          refocus: () => refocus(),
          reveal: (field) =>
            view?.injectJavaScript(
              `window.T3PreviewStream?.reveal(${JSON.stringify(field)}); true;`,
            ),
        });
      }
    }
    bootstrapTimer.current = setTimeout(bootstrapTimedOut, 15_000);
    return () => {
      if (bootstrapTimer.current !== null) clearTimeout(bootstrapTimer.current);
      bootstrapTimer.current = null;
      active.current = false;
      settler.current?.stop();
      settler.current = null;
      closeViewer();
      bridge.current?.stop();
      bridge.current = null;
      view?.injectJavaScript("window.T3PreviewStream?.stop(); true;");
      streamEnded();
    };
  }, [connectBaseUrl, threadId, tabId, interactive]);
  // A covered page takes no key either, whatever keyboard or screen reader sends it. While a question
  // about it is open it only rests, so that what was typed before still arrives.
  const hold = page.exposed ? "cover" : sharing ? "rest" : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- passes the state on to the WebView's document
  useEffect(() => {
    // Before Browser has answered, the document may not be there yet.
    if (page.live)
      webView.current?.injectJavaScript(
        `window.T3PreviewStream?.hold(${JSON.stringify(hold)}); true;`,
      );
  }, [hold, page.live]);
  const source = {
    html: previewStreamDocument(
      configuration,
      previewStreamScript,
      gt`Browser viewer stopped unexpectedly.`,
      connectBaseUrl === null ? null : geckoViewer,
      token,
    ),
    baseUrl: Platform.OS === "android" ? "https://localhost/" : "file:///",
  };
  useImperativeHandle(ref, () => ({
    command,
    paste,
    togglePictureInPicture: () =>
      webView.current?.injectJavaScript("window.T3PreviewStream?.pictureInPicture(); true;"),
  }));
  // Over Connect only Android downloads the file through the channel; the iOS viewer would load the
  // placeholder address. A thumbnail is not worth a whole PDF over the relay.
  const showsPdf = connectBaseUrl === null || (Platform.OS === "android" && !compact);
  const processTerminated = () => {
    if (!active.current || failed.current) return;
    if (!onRecoverProcess()) fail(messages(msg("Browser viewer stopped. Reconnect to try again.")));
  };
  return (
    <View className="flex-1" style={{ backgroundColor: background }}>
      {remoteTab ? (
        <RemotePageBar
          tab={remoteTab}
          control={control}
          page={page}
          sharing={sharing}
          onShare={setSharing}
          onStay={() => {
            dispatchPages({ type: "reload", tab: remoteTab });
            command({ type: "stay" });
          }}
          onKeptSignIns={onKeptSignIns}
          threadTitle={threadTitle}
          onInvite={onInvite}
          onStopSharing={onStopSharing}
        />
      ) : /* With control, the bar's menu offers releasing it, so the row would only take space. */
      !compact && control?.controller !== "you" ? (
        <View className="flex-row items-center justify-between gap-2 border-b border-secondary-border px-3 py-2">
          <AppText className="text-xs text-foreground-muted">
            {previewStreamControlLabel(control, messages)}
          </AppText>
          {control?.canOperate ? (
            <Button
              label={gt`Take control`}
              tone="secondary"
              disabled={control.controller === "another-viewer"}
              onPress={() => command({ type: "takeControl" })}
            />
          ) : null}
        </View>
      ) : null}
      <View
        className="relative flex-1"
        // What the person does while the page changes hands would reach nobody.
        pointerEvents={page.pending || hold ? "none" : "auto"}
      >
        <WebView<object>
          ref={webView}
          accessibilityElementsHidden={hold !== null}
          importantForAccessibility={hold ? "no-hide-descendants" : "auto"}
          source={source}
          originWhitelist={["*"]}
          scrollEnabled={false}
          bounces={false}
          mixedContentMode="always"
          allowUniversalAccessFromFileURLs
          contentInsetAdjustmentBehavior="never"
          setSupportMultipleWindows={false}
          // Tap probes often answer after the finger lifts; iOS would then refuse the keyboard.
          // react-native-webview applies `false` app-wide for good, so only a typing view sets it.
          keyboardDisplayRequiresUserAction={!interactive}
          allowsInlineMediaPlayback
          allowsPictureInPictureMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          style={{ flex: 1, backgroundColor: background }}
          onError={() =>
            fail(messages(msg("Browser viewer could not load. Reconnect to try again.")))
          }
          onHttpError={() =>
            fail(messages(msg("Browser viewer could not load. Reconnect to try again.")))
          }
          onContentProcessDidTerminate={processTerminated}
          onRenderProcessGone={processTerminated}
          onShouldStartLoadWithRequest={(request) =>
            request.url === "about:blank" ||
            request.url === "about:srcdoc" ||
            request.url === source.baseUrl
          }
          onMessage={(event) => {
            if (!active.current || failed.current) return;
            const message = previewStreamMessage(event.nativeEvent.data, token);
            if (message === null) return;
            switch (message.type) {
              case "socket":
                bridge.current?.receive(message);
                return;
              case "control": {
                // Firefox sends its page at full size only, too much for a thumbnail over the relay.
                if (message.gecko && compact) return onGone?.();
                setControl(message);
                if (message.controller !== "you") setSelectMenu(null);
                const previousDialog = dialogRef.current;
                dialogRef.current = message.dialog;
                setPromptText((draft) => previewPromptText(previousDialog, message.dialog, draft));
                setPassword((draft) => previewPromptText(previousDialog, message.dialog, draft));
                onControl?.(message);
                if (remoteTab) dispatchPages({ type: "holder", tab: remoteTab, holder: message });
                return;
              }
              case "revealed":
                if (remoteTab)
                  dispatchPages({
                    type: "revealed",
                    tab: remoteTab,
                    field: message.kept,
                    found: message.found,
                  });
                if (message.found)
                  AccessibilityInfo.announceForAccessibility(
                    messages(msg("The field to fill in is outlined.")),
                  );
                return;
              case "settled":
                settler.current?.answer(message.attempt, message.ok);
                return;
              case "unauthorized":
                if (!onUnauthorized()) {
                  fail(
                    connectBaseUrl === null
                      ? messages(
                          msg(
                            "This session can't open the browser stream. Reconnect to try again.",
                          ),
                        )
                      : messages(
                          msg(
                            "This computer did not open the browser. It may be offline or not allow previews.",
                          ),
                        ),
                  );
                }
                return;
              case "gone":
                setGone(true);
                fail(messages(msg("This tab was closed.")));
                onGone?.();
                return;
              case "hostSetup":
                setHostSetup({ need: message.need, command: message.command });
                fail(previewStreamHostSetupMessage(message, messages));
                return;
              case "viewport":
                onViewport?.(message);
                return;
              case "scroll":
                onScrollDirection?.(message.direction);
                return;
              case "clipboard":
                void Clipboard.setStringAsync(message.text).catch(() => undefined);
                return;
              case "download":
                // Connect carries the picture and input of a tab, not its files.
                if (connectBaseUrl !== null) return;
                offerDownload(message, messages);
                return;
              case "fileChooser":
                if (connectBaseUrl !== null) return;
                setFileChooser(message.chooser);
                return;
              case "selectMenu":
                setSelectMenu(message.menu);
                return;
              case "pictureInPicture":
                onPictureInPicture?.(message, message.detail);
                return;
              case "status":
                if (message.status !== "connecting") clearBootstrapTimer();
                if (message.status === "error") {
                  fail(message.detail ?? messages(msg("Browser stream failed.")));
                  return;
                }
                setStatus(message.status);
                if (message.status === "connecting") {
                  // Dialogs may have closed and reopened while this viewer was disconnected.
                  dialogRef.current = null;
                  setControl(null);
                  onControl?.(null);
                  if (remoteTab) dispatchPages({ type: "holder", tab: remoteTab, holder: null });
                }
                onStreamingChange?.(message.status === "streaming");
                if (message.status === "streaming") onStreaming();
            }
          }}
        />
        {page.exposed ? (
          <View
            className="absolute inset-0 items-center justify-center px-6"
            style={{ backgroundColor: background }}
          >
            {page.pending ? (
              <AppActivityIndicator colorClassName="accent-icon" />
            ) : (
              <AppText
                accessibilityLiveRegion="polite"
                className="text-center text-sm text-foreground-muted"
              >
                {gt`Agents can see this page now. Take it over to go on in private.`}
              </AppText>
            )}
          </View>
        ) : null}
        {pdfUri && showsPdf ? (
          <View className="absolute inset-0">
            <PdfPreview key={pdfUri} uri={pdfUri} />
          </View>
        ) : null}
      </View>
      {!compact && fileChooser && control?.controller === "you" ? (
        <View className="absolute inset-x-3 top-16 gap-3 rounded-xl border border-secondary-border bg-secondary p-4">
          <AppText className="text-sm text-secondary-foreground">
            {fileChooser.multiple ? gt`The page asks for files.` : gt`The page asks for a file.`}
          </AppText>
          <View className="flex-row justify-end gap-3">
            <Button
              label={gt`Cancel`}
              tone="text"
              disabled={fileChooserBusy}
              onPress={() => answerFileChooser(false)}
            />
            <Button
              label={fileChooser.multiple ? gt`Choose files` : gt`Choose file`}
              tone="secondary"
              disabled={fileChooserBusy}
              onPress={() => answerFileChooser(true)}
            />
          </View>
        </View>
      ) : null}
      {!compact && selectMenu && control?.controller === "you" ? (
        <Sheet
          key={selectMenu.id}
          title={gt`Choose an option`}
          onClose={() =>
            setSelectMenu((current) => (current?.id === selectMenu.id ? null : current))
          }
        >
          {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- Sheet content; the sheet keeps its own header handling. */}
          <LegendList
            data={selectMenu.options}
            // The page answers by option index.
            keyExtractor={(_, index) => String(index)}
            extraData={selectMenu}
            estimatedItemSize={48}
            className="flex-1"
            nestedScrollEnabled
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
            renderItem={({ item, index }) => (
              <ListChoiceRow
                label={item.label}
                selected={index === selectMenu.selectedIndex}
                separated={index > 0}
                disabled={item.disabled}
                onPress={() => {
                  setSelectMenu(null);
                  command({ type: "selectMenu", id: selectMenu.id, index });
                }}
              />
            )}
          />
        </Sheet>
      ) : null}
      {!compact && control?.dialog ? (
        <View className="absolute inset-x-3 top-16 gap-3 rounded-xl border border-secondary-border bg-secondary p-4">
          <AppText className="text-sm text-secondary-foreground">{control.dialog.message}</AppText>
          {control.controller === "you" ? (
            <>
              {control.dialog.type === "prompt" ? (
                <TextInput
                  accessibilityLabel={gt`Dialog response`}
                  className="rounded-lg border border-input-border bg-input px-3 py-2 text-foreground"
                  placeholderTextColorClassName="accent-placeholder"
                  selectionColorClassName="accent-focus/32"
                  value={promptText}
                  onChangeText={setPromptText}
                />
              ) : null}
              {control.dialog.type === "auth" ? (
                <>
                  <TextInput
                    accessibilityLabel={gt`Username`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    className="min-h-[48px] rounded-lg border border-input-border bg-input px-3 py-2 text-foreground android:min-h-[50px]"
                    placeholder={gt`Username`}
                    placeholderTextColorClassName="accent-placeholder"
                    selectionColorClassName="accent-focus/32"
                    value={promptText}
                    onChangeText={setPromptText}
                  />
                  <TextInput
                    accessibilityLabel={gt`Password`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    className="min-h-[48px] rounded-lg border border-input-border bg-input px-3 py-2 text-foreground android:min-h-[50px]"
                    placeholder={gt`Password`}
                    placeholderTextColorClassName="accent-placeholder"
                    selectionColorClassName="accent-focus/32"
                    value={password}
                    onChangeText={setPassword}
                  />
                </>
              ) : null}
              <View className="flex-row justify-end gap-3">
                <Button
                  label={gt({ context: "rejects a page dialog" })`Dismiss`}
                  tone="text"
                  onPress={() =>
                    command({
                      type: "dialog",
                      accept: false,
                      authChallengeId: control.dialog?.authChallengeId,
                    })
                  }
                />
                <Button
                  label={gt({ context: "accepts a page dialog" })`Accept`}
                  tone="secondary"
                  onPress={() =>
                    command({
                      type: "dialog",
                      accept: true,
                      ...(control.dialog?.type === "prompt" ? { promptText } : {}),
                      ...(control.dialog?.type === "auth"
                        ? {
                            authChallengeId: control.dialog.authChallengeId,
                            username: promptText,
                            password,
                          }
                        : {}),
                    })
                  }
                />
              </View>
            </>
          ) : (
            <AppText className="text-xs text-foreground-muted">
              {gt`Take control to respond.`}
            </AppText>
          )}
        </View>
      ) : null}
      {status !== "streaming" ? (
        <View
          className="absolute inset-0 items-center justify-center gap-4 px-6"
          style={{ backgroundColor: background }}
        >
          {status === "connecting" ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
          {compact ? null : (
            <AppText
              accessibilityLiveRegion="polite"
              className="text-center text-sm text-foreground-muted"
            >
              {status === "error" ? error : gt`Connecting to browser...`}
            </AppText>
          )}
          {status === "error" && hostSetup && !compact ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Copy ${{ command: hostSetup.command }}`}
              className="w-full flex-row items-center gap-2 rounded-xl border border-secondary-border bg-secondary px-4 py-3"
              onPress={() => {
                void Clipboard.setStringAsync(hostSetup.command).catch(() => undefined);
              }}
            >
              <AppText selectable className="flex-1 font-mono text-sm text-secondary-foreground">
                {hostSetup.command}
              </AppText>
              <AppText className="text-xs text-foreground-muted">
                {gt({ context: "verb" })`Copy`}
              </AppText>
            </Pressable>
          ) : null}
          {status === "error" && !gone && !compact ? (
            <View className="items-center">
              <Button
                label={hostSetup ? gt`Try again` : gt`Reconnect`}
                tone="secondary"
                onPress={onRetry}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
