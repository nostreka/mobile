import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import * as Dialog from "../../components/ui/Dialog";
import {
  useFocusEffect,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  EnvironmentId,
  ThreadId,
  type PreviewSessionSnapshot,
  type RemoteBrowserDescriptor,
} from "@t3tools/contracts";
import { normalizePreviewUrl, previewPdfAssetUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { msg, useGT, useMessages } from "gt-react-native";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Platform, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import { useContentTopInset } from "../../components/ui/useBarInset";

import { isAppForeground, subscribeAppState, useAppForeground } from "../../lib/appState";

import { nostrekaBrowserTabs } from "../../nostreka/browserTabs";
import {
  followedHelp,
  isOver,
  isSameTab,
  leaveHelp,
  type PageHelp,
  reopenedHelp,
  returnToHelp,
} from "../../nostreka/pageRequest";
import { PageHelpText } from "../../nostreka/RemotePageBar";
import { useIsConnectHost } from "../../nostreka/useConnectSession";
import { useWaitingPageRequest } from "../../nostreka/useWaitingPageRequest";
import {
  previewEnvironment,
  useRefreshThreadBrowserTabs,
  useThreadServerBrowserTabs,
} from "../../state/preview";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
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

const REOPENED_TAB_WAIT_MS = 20_000;
const ACCESS_WAIT_MS = 10_000;

type BrowserPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly tabId?: string;
  /** The request that the person followed here, as `follow` in pageRequest.ts named it. */
  readonly help?: string;
}>;

export function BrowserPreviewRouteScreen({ route }: BrowserPreviewRouteScreenProps) {
  const navigation = useNavigation();
  const onClose = () => navigation.goBack();
  const { environmentId, threadId } = route.params;
  if (!environmentId?.trim() || !threadId?.trim()) {
    return <BrowserUnavailableScreen onClose={onClose} />;
  }
  return (
    <BrowserPreviewScreen
      key={route.params.help ?? ""}
      followed={followedHelp(route.params.help)}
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

/** The tab a request names, before or without the host's list of tabs. Browser knows it by itself. */
const tabOfRequest = ({ page }: PageHelp): PreviewSessionSnapshot => ({
  threadId: page.remoteBrowser.thread,
  tabId: page.tabId,
  navStatus: { _tag: "Success", url: page.origin, title: "" },
  canGoBack: false,
  canGoForward: false,
  runtime: "server",
  remoteBrowser: page.remoteBrowser,
  updatedAt: "",
});

function BrowserPreviewScreen({
  followed,
  environmentId,
  threadId,
  initialTabId,
  onClose,
}: {
  readonly followed: PageHelp | undefined;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initialTabId: string | null;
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
  const [selectedTabId, setSelectedTabId] = useState(initialTabId);
  const [help, setHelp] = useState(followed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- times how long the app stays in the background
  useEffect(() => {
    if (!help) return;
    let left = isAppForeground() ? null : Date.now();
    return subscribeAppState(() => {
      if (isAppForeground()) {
        if (left !== null) returnToHelp(help, Date.now() - left);
        left = null;
      } else if (left === null) left = Date.now();
    });
  }, [help]);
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
  // A window opened by the page, or a page opened again, shows as soon as the host lists it.
  const [followedTabId, setFollowedTabId] = useState<string | null>(null);
  // A window can leave the list before its view hears that it closed.
  const [openerTabId, setOpenerTabId] = useState<string | null>(null);
  // Another tab of the same thread never stands in for the one in the request.
  const requested =
    help && selectedTabId === help.page.tabId
      ? (tabs.find((entry) => isSameTab(entry.remoteBrowser, help.page.remoteBrowser)) ??
        tabOfRequest(help))
      : undefined;
  const tab =
    tabs.find((entry) => entry.tabId === followedTabId) ??
    requested ??
    tabs.find((entry) => entry.tabId === selectedTabId) ??
    tabs.find((entry) => entry.tabId === openerTabId) ??
    latestBrowserTab(tabs);
  const remote = tab?.remoteBrowser;
  const hasRequest = requested !== undefined;
  const helpHere = help && isSameTab(remote, help.page.remoteBrowser) ? help : undefined;
  // Leaving the page, also for another tab, ends the way to it. Coming back must not take it from an agent.
  useFocusEffect(useCallback(() => (helpHere ? () => leaveHelp(helpHere) : undefined), [helpHere]));
  const waitingRequest = useWaitingPageRequest(environmentId, threadId, remote);
  const browserAccess = useSyncExternalStore(nostrekaBrowserTabs.subscribe, () =>
    remote ? nostrekaBrowserTabs.access(remote.browser) : "ready",
  );
  const [lostTabId, setLostTabId] = useState<string | null>(null);
  // The lost tab leaves the list before the one that replaces it arrives.
  const [awaitsTab, setAwaitsTab] = useState(false);
  const pdfUri =
    tab?.navStatus._tag === "Success" ? previewPdfAssetUrl(tab.navStatus.url, httpBaseUrl) : null;
  const tabId = tab?.tabId ?? null;
  if (tabId !== null && tabId !== selectedTabId) {
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setSelectedTabId(tabId);
  }
  if (followedTabId !== null && followedTabId === tabId) setFollowedTabId(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the focused route through the navigator once the thread has no browser tabs left
  useEffect(() => {
    if (focused && loaded && tabs.length === 0 && !awaitsTab && !hasRequest) onClose();
  }, [focused, loaded, tabs.length, awaitsTab, hasRequest, onClose]);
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

  const ready = streaming && canControl;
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
                    if (closing === help?.page.tabId) setHelp(undefined);
                  }}
                />
              ) : null}
            </>
          ),
        }}
      >
        {({ onScrollDirection }) =>
          tab && remote && browserAccess !== "ready" ? (
            <WithHelp help={helpHere}>
              {browserAccess === "denied" ? (
                <NoTabAccess />
              ) : (
                <TabNotice>{gt`This tab opens in Nostreka on a computer.`}</TabNotice>
              )}
            </WithHelp>
          ) : tab && remote && (tab.remoteBrowserState === "expired" || lostTabId === tabId) ? (
            <WithHelp help={helpHere}>
              <ExpiredTab
                key={tab.tabId}
                environmentId={environmentId}
                tab={tab}
                onOpened={(next) => {
                  if (helpHere && !isOver(helpHere)) {
                    // The request goes on in the new tab, which needs no list to open.
                    setHelp(reopenedHelp(helpHere, next));
                    setSelectedTabId(next.tab);
                    return;
                  }
                  setFollowedTabId(next.tab);
                  setAwaitsTab(true);
                  setTimeout(() => setAwaitsTab(false), REOPENED_TAB_WAIT_MS);
                }}
              />
            </WithHelp>
          ) : tab ? (
            live ? (
              <PreviewStreamWebView
                key={`stream:${tab.tabId}:${helpHere?.id ?? ""}`}
                help={helpHere}
                waitingRequest={waitingRequest}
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
  help,
  children,
}: {
  readonly help: PageHelp | undefined;
  readonly children: ReactNode;
}) {
  return (
    <View className="flex-1">
      {help && !isOver(help) ? (
        <View className="border-b border-secondary-border px-3 py-2">
          <PageHelpText help={help} />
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
  environmentId,
  tab,
  onOpened,
}: {
  readonly environmentId: EnvironmentId;
  readonly tab: PreviewSessionSnapshot;
  readonly onOpened: (tab: RemoteBrowserDescriptor) => void;
}) {
  const gt = useGT();
  const forget = useAtomCommand(previewEnvironment.close, "browser tab close");
  const [state, setState] = useState<"idle" | "opening" | "failed">("idle");
  const reopen = async () => {
    if (!tab.remoteBrowser) return;
    setState("opening");
    try {
      onOpened(await nostrekaBrowserTabs.reopenTab(tab.remoteBrowser));
      // Closing the lost tab makes its host look for the thread's current ones.
      await forget({
        environmentId,
        input: { threadId: ThreadId.make(tab.threadId), tabId: tab.tabId },
      });
    } catch {
      setState("failed");
    }
  };
  return (
    <TabNotice
      action={
        <Button
          label={gt`Open again`}
          tone="secondary"
          disabled={state === "opening"}
          onPress={() => void reopen()}
        />
      }
    >
      {state === "failed"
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
