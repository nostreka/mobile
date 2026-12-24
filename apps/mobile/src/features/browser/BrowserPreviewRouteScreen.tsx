import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import * as Dialog from "../../components/ui/Dialog";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EnvironmentId,
  type PreviewSessionSnapshot,
  RemoteBrowserDescriptor,
  ThreadId,
} from "@t3tools/contracts";
import { normalizePreviewUrl, previewPdfAssetUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import { useContentTopInset } from "../../components/ui/useBarInset";

import { useAppForeground } from "../../lib/appState";

import { nostrekaBrowserTabs } from "../../nostreka/browserTabs";
import { PageHelpText } from "../../nostreka/RemotePageBar";
import { useConnectSession, useIsConnectHost } from "../../nostreka/useConnectSession";
import { type Asked, type PageView, requestOf, tabKey } from "../../nostreka/remotePages.mjs";
import {
  dispatchPages,
  pagesState,
  usePageVisit,
  useRemotePage,
  useWatchedPages,
} from "../../nostreka/remotePagesStore";
import { useRefreshThreadBrowserTabs, useThreadServerBrowserTabs } from "../../state/preview";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserChrome } from "./BrowserBar";
import { FleetConfirmation } from "../settings/ComputerSettingsRouteScreen";
import { BrowserTabMenu } from "./BrowserTabMenu";
import { browserTabTitle, browserTabUrl, latestBrowserTab } from "./browserTabs";
import {
  PreviewStreamWebView,
  type PreviewPictureInPictureState,
  type PreviewStreamRef,
} from "./PreviewStreamWebView";

const NO_PICTURE_IN_PICTURE: PreviewPictureInPictureState = { supported: false, active: false };

const ACCESS_WAIT_MS = 10_000;

type BrowserPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly tabId?: string;
  /** The exact page to show. Unlike a request, it never takes control. */
  readonly remoteBrowser?: RemoteBrowserDescriptor;
  /** The request that the person followed here. `followPage` has already told the store. */
  readonly request?: string;
  readonly visit?: string;
}>;

// A link can put anything in the route.
const decodeRemote = Schema.decodeUnknownOption(RemoteBrowserDescriptor);

export function BrowserPreviewRouteScreen({ route }: BrowserPreviewRouteScreenProps) {
  const navigation = useNavigation();
  const onClose = () => navigation.goBack();
  const { environmentId, threadId } = route.params;
  if (!environmentId?.trim() || !threadId?.trim()) {
    return <BrowserUnavailableScreen onClose={onClose} />;
  }
  const remote = Option.getOrNull(decodeRemote(route.params.remoteBrowser));
  return (
    <BrowserPreviewScreen
      key={`${route.params.request ?? ""}:${route.params.visit ?? ""}:${tabKey(remote ?? undefined) ?? ""}`}
      initialRemote={remote}
      requestId={route.params.request ?? null}
      environmentId={EnvironmentId.make(environmentId)}
      threadId={ThreadId.make(threadId)}
      initialTabId={route.params.tabId ?? null}
      onClose={onClose}
    />
  );
}

function BrowserUnavailableScreen({ onClose }: { readonly onClose: () => void }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: contentTopInset, paddingBottom: insets.bottom }}
    >
      <SheetHeader
        title={gt({ context: "screen title" })`Browser`}
        onClose={onClose}
        accessibilityLabel={gt`Close browser`}
      />
    </View>
  );
}

/** A named tab, before or without the host's list of tabs. Browser knows it by itself. */
const tabOf = (
  remote: RemoteBrowserDescriptor,
  navStatus: PreviewSessionSnapshot["navStatus"],
): PreviewSessionSnapshot => ({
  threadId: remote.thread,
  tabId: remote.tab,
  navStatus,
  canGoBack: false,
  canGoForward: false,
  runtime: "server",
  remoteBrowser: remote,
  updatedAt: "",
});

function BrowserPreviewScreen({
  requestId,
  environmentId,
  threadId,
  initialTabId,
  initialRemote,
  onClose,
}: {
  readonly requestId: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initialTabId: string | null;
  readonly initialRemote: RemoteBrowserDescriptor | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const resolveMessage = useMessages();
  const { themeVariables } = useAppearancePreferences();
  const prepared = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const focused = useIsFocused();
  const foreground = useAppForeground();
  // Android draws the keyboard over the page. iOS tells the page about it.
  const keyboardHeight = useKeyboardState((state) =>
    Platform.OS === "android" && state.isVisible ? state.height : 0,
  );
  const [selectedTabId, setSelectedTabId] = useState(initialRemote?.tab ?? initialTabId);
  // A tab that opens without waiting for the host's list: the one of a request or of the list of remote tabs, or a page opened again.
  const [direct, setDirect] = useState(() => {
    const asked = requestId === null ? undefined : requestOf(pagesState(), requestId);
    if (asked) {
      const { remoteBrowser, origin } = asked.page;
      return tabOf(remoteBrowser, { _tag: "Success", url: origin, title: "" });
    }
    return initialRemote && tabOf(initialRemote, { _tag: "Idle" });
  });
  const [pictureInPicture, setPictureInPicture] = useState(NO_PICTURE_IN_PICTURE);
  const [streaming, setStreaming] = useState(false);
  const [canControl, setCanControl] = useState(false);
  const [gecko, setGecko] = useState(false);
  const connect = useIsConnectHost(environmentId);
  const streamRef = useRef<PreviewStreamRef>(null);
  const { tabs: listed, loaded } = useThreadServerBrowserTabs({
    environmentId,
    threadId,
    enabled: true,
  });
  const [closingTabId, setClosingTabId] = useState<string | null>(null);
  const tabs = listed.filter((entry) => entry.tabId !== closingTabId);
  const refreshTabs = useRefreshThreadBrowserTabs({ environmentId, threadId });
  // A window opened by the page shows as soon as the host lists it.
  const [followedTabId, setFollowedTabId] = useState<string | null>(null);
  // A window can leave the list before its view hears that it closed.
  const [openerTabId, setOpenerTabId] = useState<string | null>(null);
  // Another tab of the same thread never stands in for the one that was named.
  const directKey = direct && selectedTabId === direct.tabId ? tabKey(direct.remoteBrowser) : null;
  const named =
    directKey === null
      ? undefined
      : (tabs.find((entry) => tabKey(entry.remoteBrowser) === directKey) ?? direct ?? undefined);
  const tab =
    tabs.find((entry) => entry.tabId === followedTabId) ??
    named ??
    tabs.find((entry) => entry.tabId === selectedTabId) ??
    tabs.find((entry) => entry.tabId === openerTabId) ??
    latestBrowserTab(tabs);
  const remote = tab?.remoteBrowser;
  const hasNamed = named !== undefined;
  const remoteTab = tabKey(remote);
  const page = useRemotePage(remoteTab);
  useWatchedPages(environmentId, threadId, remoteTab !== null);
  usePageVisit(remoteTab);
  const again = page.again !== null && typeof page.again === "object" ? page.again : null;
  if (tab && again && again.tab !== tab.tabId) {
    const { remoteBrowserState: _, ...opened } = tab;
    setDirect({ ...opened, tabId: again.tab, remoteBrowser: again });
    setSelectedTabId(again.tab);
  }
  const browserAccess = useSyncExternalStore(nostrekaBrowserTabs.subscribe, () =>
    remote ? nostrekaBrowserTabs.access(remote.browser) : "ready",
  );
  // Until the phone is connected, nobody knows what it may open.
  const { phase } = useConnectSession();
  const reconnecting = ["idle", "unlocked", "connecting", "offline"].includes(phase);
  const [lostTabId, setLostTabId] = useState<string | null>(null);
  const pdfUri =
    tab?.navStatus._tag === "Success" ? previewPdfAssetUrl(tab.navStatus.url, httpBaseUrl) : null;
  const tabId = tab?.tabId ?? null;
  if (tabId !== null && tabId !== selectedTabId && !again) {
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setSelectedTabId(tabId);
  }
  if (followedTabId !== null && followedTabId === tabId) setFollowedTabId(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the focused route through the navigator once the thread has no browser tabs left
  useEffect(() => {
    if (focused && loaded && tabs.length === 0 && !hasNamed) onClose();
  }, [focused, loaded, tabs.length, hasNamed, onClose]);
  const onPictureInPicture = (state: PreviewPictureInPictureState, detail?: string) => {
    setPictureInPicture({ supported: state.supported, active: state.active });
    if (detail) Dialog.alert(resolveMessage(msg("Picture in picture is unavailable")), detail);
  };
  const selectTab = (next: string) => {
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setFollowedTabId(null);
    setOpenerTabId(null);
    setSelectedTabId(next);
  };
  const live = (focused && foreground) || pictureInPicture.active;

  const ready = streaming && (remoteTab ? page.mine && !page.pending : canControl);
  const command: PreviewStreamRef["command"] = (input) => streamRef.current?.command(input);
  const showPictureInPicture =
    // Android WebView cannot play video in picture in picture.
    Platform.OS === "ios" &&
    // Leaving the app ends a stream over Connect, so the relay carries no frames in the background.
    !connect &&
    pictureInPicture.supported &&
    (pictureInPicture.active || pdfUri === null);

  return (
    // The route spans the Duo's rail, so the screen insets its own sides.
    <SafeAreaView
      edges={["left", "right"]}
      style={{
        flex: 1,
        paddingBottom: keyboardHeight,
        backgroundColor: themeVariables["--color-sheet-solid"],
      }}
    >
      <BrowserChrome
        key={tab ? `address:${tab.tabId}` : "address"}
        scrollsUnderBar={false}
        bar={{
          url: tab ? browserTabUrl(tab) : "",
          editable: ready,
          canGoBack: ready && (tab?.canGoBack ?? false),
          onClose,
          onBack: () => command({ type: "history", delta: -1 }),
          onReload: () => command({ type: "reload" }),
          onSubmit: (value) => {
            const url = normalizedOrNull(value);
            if (url === null)
              Dialog.alert(
                resolveMessage(msg("Could not open this address")),
                resolveMessage(msg("Enter an http or https URL.")),
              );
            else if (gecko && !/^https:\/\/[^/:]+\.[^/:]+(?:\/|$)/.test(url))
              Dialog.alert(
                resolveMessage(msg("Could not open this address")),
                resolveMessage(msg("Firefox opens only public https addresses here.")),
              );
            else command({ type: "navigate", url });
          },
          trailing: (
            <>
              {showPictureInPicture ? (
                <ControlPill
                  icon={{
                    ios: pictureInPicture.active ? "pip.exit" : "pip.enter",
                    android: "visibility",
                  }}
                  accessibilityLabel={
                    pictureInPicture.active ? gt`Exit picture in picture` : gt`Picture in picture`
                  }
                  onPress={() => streamRef.current?.togglePictureInPicture()}
                />
              ) : null}
              {tabs.length > 1 ? (
                <Menu
                  accessible
                  accessibilityLabel={gt({ context: "browser tabs menu" })`Tabs`}
                  accessibilityRole="button"
                  actions={tabs.map((entry) => ({
                    id: entry.tabId,
                    title: browserTabTitle(entry, resolveMessage),
                    subtitle: browserTabUrl(entry),
                    state: entry.tabId === tabId ? "on" : "off",
                  }))}
                  onPressAction={({ nativeEvent }) => selectTab(nativeEvent.event)}
                >
                  <ControlPill
                    icon="square.on.square"
                    accessibilityLabel={gt({ context: "browser tabs menu" })`Tabs`}
                  />
                </Menu>
              ) : null}
              {tab ? (
                <BrowserTabMenu
                  environmentId={environmentId}
                  tab={tab}
                  streaming={streaming}
                  gecko={gecko}
                  onPaste={ready && !gecko ? () => streamRef.current?.paste() : undefined}
                  onReleaseControl={
                    ready && !remote ? () => command({ type: "releaseControl" }) : undefined
                  }
                  onClosing={(closing) => {
                    setClosingTabId(closing);
                    if (closing !== null && closing === direct?.tabId) setDirect(null);
                  }}
                />
              ) : null}
            </>
          ),
        }}
      >
        {({ onScrollDirection }) =>
          tab && remote && browserAccess !== "ready" ? (
            <WithHelp request={page.request}>
              {browserAccess === "denied" ? (
                <NoTabAccess />
              ) : (
                <TabNotice>
                  {reconnecting ? gt`Reconnecting…` : gt`This tab opens in Nostreka on a computer.`}
                </TabNotice>
              )}
            </WithHelp>
          ) : tab && remote && (tab.remoteBrowserState === "expired" || lostTabId === tabId) ? (
            <WithHelp request={page.request}>
              <ExpiredTab
                again={page.again}
                onOpen={() =>
                  dispatchPages({
                    type: "reopen",
                    tab: { environmentId, remote },
                    shown: page.shown,
                  })
                }
              />
            </WithHelp>
          ) : tab ? (
            live ? (
              <PreviewStreamWebView
                key={`stream:${tab.tabId}`}
                environmentId={environmentId}
                threadId={threadId}
                tabId={tab.tabId}
                pdfUri={remote ? null : pdfUri}
                remoteBrowser={remote}
                onGone={() => setLostTabId(tab.tabId)}
                onKeptSignIns={() => navigation.navigate("TetIntegrations")}
                onFollow={(next) => {
                  setFollowedTabId(next);
                  setOpenerTabId(tab.tabId);
                  refreshTabs();
                }}
                ref={streamRef}
                interactive
                background={themeVariables["--color-sheet-solid"]}
                onPictureInPicture={onPictureInPicture}
                onStreamingChange={setStreaming}
                onScrollDirection={onScrollDirection}
                onControl={(control) => {
                  setCanControl(control?.controller === "you");
                  setGecko(control?.gecko === true);
                }}
              />
            ) : (
              <View className="flex-1" />
            )
          ) : (
            <View className="flex-1 items-center justify-center">
              {focused && foreground ? (
                <AppActivityIndicator color={themeVariables["--color-icon"]} />
              ) : null}
            </View>
          )
        }
      </BrowserChrome>
    </SafeAreaView>
  );
}

/** The request stays above a page that cannot show itself. */
function WithHelp({
  request,
  children,
}: {
  readonly request: Asked | null;
  readonly children: ReactNode;
}) {
  return (
    <View className="flex-1">
      {request ? (
        <View className="border-b border-secondary-border px-3 py-2">
          <PageHelpText instruction={request.instruction} />
        </View>
      ) : null}
      {children}
    </View>
  );
}

interface NoticeProps {
  readonly children: string;
  readonly action?: ReactNode;
}

function TabNotice({ children, action }: NoticeProps) {
  return (
    <View className="flex-1 items-center justify-center gap-4 px-6">
      <AppText
        accessibilityLiveRegion="polite"
        className="text-center text-sm text-foreground-muted"
      >
        {children}
      </AppText>
      {/* A button aligns itself to the start of its parent. */}
      {action ? <View>{action}</View> : null}
    </View>
  );
}

/** A device paired before remote tabs came to it gets them with the passphrase. One that was turned off does not. */
export function NoTabAccess({
  Notice = TabNotice,
}: {
  readonly Notice?: (props: NoticeProps) => ReactNode;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const [state, setState] = useState<"idle" | "asking" | "waiting" | "off">("idle");
  if (state === "waiting") {
    return (
      <View className="min-h-11 flex-1 items-center justify-center">
        <AppActivityIndicator color={themeVariables["--color-icon"]} />
      </View>
    );
  }
  if (state === "off") {
    return (
      <Notice>
        {gt`Access to remote tabs is off for this device. Turn it on in Fleet in Nostreka on a computer.`}
      </Notice>
    );
  }
  return (
    <>
      <Notice
        action={
          <Button
            label={gt`Refresh Fleet access`}
            tone="secondary"
            onPress={() => setState("asking")}
          />
        }
      >
        {gt`This device has no access to remote tabs yet. Enter the Fleet passphrase to get it.`}
      </Notice>
      {state === "asking" ? (
        <FleetConfirmation
          onCancel={() => setState("idle")}
          onSuccess={() => {
            // Access replaces this screen when it arrives.
            setState("waiting");
            setTimeout(() => setState("off"), ACCESS_WAIT_MS);
          }}
        />
      ) : null}
    </>
  );
}

/** Browser keeps the address of a lost page, so the page can come back as a new tab. */
function ExpiredTab({
  again,
  onOpen,
}: {
  readonly again: PageView["again"];
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  return (
    <TabNotice
      action={
        <Button
          label={gt`Open again`}
          tone="secondary"
          disabled={again === "opening"}
          onPress={onOpen}
        />
      }
    >
      {again === "failed"
        ? gt`Couldn’t open this page again. Ask the agent to open it.`
        : gt`This remote tab has expired. Unsaved changes are gone.`}
    </TabNotice>
  );
}

function normalizedOrNull(value: string): string | null {
  try {
    return normalizePreviewUrl(value);
  } catch {
    return null;
  }
}
