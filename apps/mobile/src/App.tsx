import { installPermissionUpdateNotice } from "./features/connection/permissionUpdateNotice";
import { installComposerAttachmentUploads } from "./state/composer-attachment-uploads";
import { installThreadOutboxDelivery } from "./state/threadOutboxDelivery";
import * as Linking from "expo-linking";
import * as Network from "expo-network";
import * as SplashScreen from "expo-splash-screen";
import { requireNativeModule } from "expo";
import { useLocale } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Platform, StatusBar, StyleSheet, View, Modal } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  CommonActions,
  createPathConfigForStaticNavigation,
  createStaticNavigation,
  getActionFromState,
  getStateFromPath,
  type NavigationAction,
  type NavigationState,
} from "@react-navigation/native";
import { pipe } from "effect/Function";
import { FullWindowOverlay } from "react-native-screens";
import { Image } from "expo-image";
import { nostrekaIcon } from "./components/brandAssets";
import { prepareAssetCache } from "./nostreka/hostRouter";
import { offeredScreens } from "./nostreka/leftOut";
import { DeleteThreadHost } from "./nostreka/DeleteThreadSheet";
import { MoveThreadHost } from "./nostreka/MoveThread";
import { ThreadProjectHost } from "./nostreka/ThreadProject";
import { nostrekaTetClient } from "./nostreka/tetClient";
import { ThreadListFilterContext } from "./state/entities";
import { installSignInReturns } from "./nostreka/signInReturns";
import { installHandoffReservations } from "./nostreka/threadHandoff";
import { installHostVerifications, useThreadListFilter } from "./nostreka/useReading";
import { nostrekaOfflineWindow } from "./nostreka/offlineWindow";
import { installPushNotifications, push } from "./nostreka/notifications";
import { encryptedNavigation } from "./nostreka/notificationNavigation";
import { nostrekaConnectSession } from "./nostreka/connectSession";
import { useConnectSession } from "./nostreka/useConnectSession";

import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { ProjectChipIconRasterizer } from "./native/ProjectChipIconImages";
import { ThreadArrangementHost } from "./features/threads/ThreadArrangementSheet";
import * as Dialog from "./components/ui/Dialog";
import { environmentCatalog } from "./connection/catalog";
import { AccountSheetHost } from "./features/layout/account-presentation";
import { CloudAuthProvider } from "./features/cloud/CloudAuthProvider";
import { prepareNativeShowcaseCapture } from "./features/showcase/nativeShowcaseScene";
import { installShowcaseCapture } from "./features/showcase/ShowcaseCaptureCoordinator";
import {
  presentPendingIncomingShare,
  pruneIncomingShareImports,
  startIncomingShareInbox,
} from "./features/sharing/IncomingShareProvider";
import {
  installAgentNotificationNavigation,
  setAgentNotificationPathname,
} from "./features/agent-awareness/notificationNavigation";
import {
  installAppShortcuts,
  republishAppShortcuts,
  recordAppShortcutNavigationState,
} from "./features/shortcuts/appShortcutsRuntime";
import {
  AppearancePreferencesProvider,
  installAppearanceRuntime,
  useAppearancePreferences,
} from "./features/settings/appearance/AppearancePreferencesProvider";
import { installAgentThreadRowLayout } from "./features/threads/agentThreadRowLayout";
import { RootStack, rootPathnameFromState, workspaceLocationFromState } from "./Stack";
import { I18nProvider } from "./i18n/I18nProvider";
import { appAtomRegistry } from "./state/atom-registry";
import { subscribeComposerDraftModelReconciliation } from "./state/use-composer-drafts";
import { environmentThreadShells, foregroundReturnsAtom, threadEnvironment } from "./state/threads";
import { environmentShell, shellCachesReadAtom } from "./state/shell";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import { consumeInitialAppURL, restoreDraftLinkState, shouldHandleAppLink } from "./lib/appLinking";
import { consumeAndroidLaunchIntent } from "./native/androidLaunchIntent";
import { hasCloudPublicConfig } from "./features/cloud/publicConfig";
import { takeScheduledTaskNewLink } from "./features/settings/scheduled-task-editor-state";
import {
  pairingFormLinkAction,
  startDevAutoConnect,
  withoutPairingTarget,
} from "./features/connection/devAutoConnect";
import {
  resolvePendingNewTaskPromptLink,
  takeNewTaskPromptLink,
} from "./features/prompt-links/newTaskPromptLink";
import {
  resolvePendingThreadPromptLink,
  takeThreadPromptLink,
} from "./features/prompt-links/threadPromptLink";
import {
  disposeOnFoundationReplace,
  type FoundationHotModule,
} from "./lib/foundation-fast-refresh";
import {
  holdLaunchSplashForWelcome,
  launchSplashWelcomeHeld,
  markLaunchSplashHidden,
  useLaunchSplashWelcomeHeld,
} from "./lib/launch-splash";
import { useMobileNavigationTheme } from "./lib/useMobileNavigationTheme";
import { installUiRuntimeMemoryWarningGc } from "./lib/useUiRuntimeMemoryWarningGc";
import { SubscriptionUsageCoordinator } from "./widgets/SubscriptionUsageCoordinator";
import { FleetPassphraseNotice } from "./features/settings/FleetPassphraseNotice";
import { ConnectDeviceApprovalCoordinator } from "./features/connection/ConnectDeviceApprovalCoordinator";
import { installSubscriptionUsageRefresh } from "./widgets/useSubscriptionUsage";
import { GlobalVoiceInputControl } from "./features/voice-input/GlobalVoiceInputControl";
import {
  launchSplashHomeRowsPending,
  pairingDestination,
  settleLaunchSplashHomeRows,
  splashCanHide,
  useLaunchSplashHomeRowsPending,
} from "./features/home/home-launch-splash";
import {
  restoreSettingsLinkState,
  settingsLinkAction,
} from "./features/settings/settings-navigation";
import {
  hydrateWorkspaceSelections,
  launchWorkspaceURL,
  markWorkspaceThreadReopened,
  recordWorkspaceSelections,
  settingsLinkPage,
} from "./features/layout/workspace/workspace-selection-store";
import { workspaceDetailLinkAction } from "./features/layout/workspace/workspace-detail-selection";
import { NativeLayoutMetricsProvider } from "./native/native-layout-metrics";
import {
  attachRootNavigation,
  flushRootNavigationQueue,
  linkToRootPath,
  rootNavigationRef,
  whenRootNavigationReady,
} from "./lib/rootNavigation";
import { dispatchRootStackReset } from "./lib/root-stack-reset";
import { pruneNewTaskFlowStates } from "./features/threads/new-task-flow-state";
import { pruneNewTaskBranchCheckouts } from "./features/threads/NewTaskDraftRouteScreen";
import { installAppUpdateChecks } from "./features/updates/app-updates";
import { perfProbe } from "./features/development/perf-probe-hooks";

import "../global.css";

if (process.env.EXPO_PUBLIC_SHOWCASE === "1") {
  prepareNativeShowcaseCapture();
}

void hydrateWorkspaceSelections();

const linkingConfig = {
  initialRouteName: "Home",
  screens: offeredScreens(
    createPathConfigForStaticNavigation(RootStack, { initialRouteName: "Home" }) ?? {},
  ),
} as const;

function getAppStateFromPath(path: string) {
  return pipe(
    // Not the paths React Navigation passes: it lists every screen, also those we leave out.
    getStateFromPath(path, linkingConfig),
    (state) => restoreDraftLinkState(state, path),
    (state) => restoreSettingsLinkState(state, settingsLinkPage()),
    takeThreadPromptLink,
    takeNewTaskPromptLink,
    withoutPairingTarget,
    startDevAutoConnect,
    takeScheduledTaskNewLink,
  );
}

const appLinking = {
  prefixes: [
    Linking.createURL("/"),
    "nostreka://",
    "nostreka-dev://",
    "nostreka-preview://",
    ...(process.env.EXPO_PUBLIC_NOSTREKA_APP_HOST
      ? [`https://${process.env.EXPO_PUBLIC_NOSTREKA_APP_HOST}`]
      : []),
  ],
  config: { initialRouteName: "Home" },
  filter: (url: string) => shouldHandleAppLink(url, hasCloudPublicConfig()),
  getInitialURL: async () =>
    (await consumeInitialAppURL({
      getInitialURL: () => Linking.getInitialURL(),
      clearInitialURL: () => Linking.clearInitialURL(),
      consumeNativeLaunchIntent: () => consumeAndroidLaunchIntent("url"),
      cloudConfigured: hasCloudPublicConfig(),
      isAndroid: Platform.OS === "android",
    })) ?? (await launchWorkspaceURL()),
  getActionFromState: (
    state: Parameters<typeof getActionFromState>[0],
    options: Parameters<typeof getActionFromState>[1],
  ): ReturnType<typeof getActionFromState> => {
    const current = rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined;
    const selection = workspaceDetailLinkAction(state);
    // A link to a chat is a choice of that chat, also when the app had reopened that same chat.
    if (selection?.payload.detail.name === "Thread") markWorkspaceThreadReopened(undefined);
    return (
      // Our router handles the selection; React Navigation's type only lists its own actions.
      (selection as ReturnType<typeof getActionFromState>) ??
      pairingFormLinkAction(state, current) ??
      settingsLinkAction(state, current) ??
      getActionFromState(state, options)
    );
  },
  getStateFromPath: getAppStateFromPath,
};

function appLinkAction(href: string): NavigationAction {
  const state = getAppStateFromPath(href);
  if (!state) throw new Error(`Failed to parse the href to a navigation state (${href}).`);
  return appLinking.getActionFromState(state, linkingConfig) ?? CommonActions.reset(state);
}

function linkToAppPath(href: string): void {
  linkToRootPath(href, appLinkAction);
}

const Navigation = createStaticNavigation(RootStack);

function handleNavigationStateChange(state: NavigationState | undefined): void {
  recordWorkspaceSelections(state);
  presentPendingIncomingShare();
  resolvePendingNewTaskPromptLink(state);
  resolvePendingThreadPromptLink(state);
  if (!state) return;
  // A launch that opens another route has no Home rows for the splash to wait for.
  if (state.routes[state.index]?.name !== "Home") settleLaunchSplashHomeRows();
  setAgentNotificationPathname(workspaceLocationFromState(state).pathname);
  recordAppShortcutNavigationState(state);
  pruneNewTaskFlowStates(state);
  pruneNewTaskBranchCheckouts(state);
  pruneIncomingShareImports(state);
}

function handleNavigationReady(): void {
  handleNavigationStateChange(rootNavigationRef.getRootState());
  flushRootNavigationQueue();
}

declare const module: { readonly hot?: FoundationHotModule } | undefined;

/** Counts returns from the background, not Control Center or the app switcher. */
function installForegroundReturns(): () => void {
  let backgrounded = AppState.currentState === "background";
  if (backgrounded) {
    nostrekaTetClient.setForeground(false);
    nostrekaConnectSession.setForeground(false);
  }
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "background") {
      backgrounded = true;
      nostrekaTetClient.setForeground(false);
      nostrekaConnectSession.setForeground(false);
    }
    if (state !== "active") return;
    if (backgrounded) appAtomRegistry.update(foregroundReturnsAtom, (count) => count + 1);
    nostrekaOfflineWindow.refresh();
    if (!backgrounded) return;
    backgrounded = false;
    nostrekaTetClient.setForeground(true);
    nostrekaConnectSession.setForeground(true);
    void nostrekaConnectSession.retryNow().catch(() => {});
  });
  return () => subscription.remove();
}

/** Tells Connect when the network returns or moves, for example from Wi-Fi to cellular. */
function installNetworkChanges(): () => void {
  let previous: Network.NetworkState | undefined;
  void Network.getNetworkStateAsync().then(
    (state) => (previous ??= state),
    () => {},
  );
  const subscription = Network.addNetworkStateListener((state) => {
    const changed =
      previous && (previous.isConnected !== state.isConnected || previous.type !== state.type);
    previous = state;
    if (changed && state.isConnected)
      void nostrekaConnectSession.handleNetworkChange().catch(() => {});
  });
  return () => subscription.remove();
}

nostrekaOfflineWindow.start();
nostrekaTetClient.start();
if (AppState.currentState === "background") {
  nostrekaTetClient.setForeground(false);
  nostrekaConnectSession.setForeground(false);
}
void prepareAssetCache().catch(() => {});
void nostrekaConnectSession.initialize().catch(() => {
  console.warn("Nostreka Connect could not restore the device profile.");
});

const appServiceDisposers = [
  installUiRuntimeMemoryWarningGc(),
  installForegroundReturns(),
  installNetworkChanges(),
  installHostVerifications(),
  installHandoffReservations(),
  subscribeComposerDraftModelReconciliation({
    registry: appAtomRegistry,
    threadShellAtom: environmentThreadShells.threadShellAtom,
    threadRefsAtom: environmentThreadShells.threadRefsAtom,
    shellStateAtom: environmentShell.stateAtom,
    pendingThreadIdsAtom: threadEnvironment.pendingThreadIdsAtom,
  }),
  installAppearanceRuntime(),
  installAgentThreadRowLayout(),
  installSubscriptionUsageRefresh(),
  installPermissionUpdateNotice(),
  installThreadOutboxDelivery(),
  installComposerAttachmentUploads(),
  startIncomingShareInbox(),
  installPushNotifications(),
  installAgentNotificationNavigation(linkToAppPath, push ? encryptedNavigation : undefined),
  installAppShortcuts(linkToAppPath),
  installSignInReturns(),
  installAppUpdateChecks(),
  installShowcaseCapture(rootPathnameFromState),
];
disposeOnFoundationReplace(typeof module === "undefined" ? undefined : module.hot, () => {
  for (const dispose of appServiceDisposers) dispose();
});

// Cached shells are local reads that end in a fraction of this time; the limit keeps a failed
// read, or a list that does not lay out, from holding the splash screen.
const SPLASH_WAIT_MS = 1_500;

function ConnectLaunch() {
  const { phase } = useConnectSession();
  const empty = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) =>
    catalog.isReady ? catalog.entries.size === 0 : undefined,
  );
  const pending = empty === undefined || phase === "idle";
  const launched = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Session loss and removal of the last Fleet registration can arrive in either order.
  useLayoutEffect(() => {
    if (pending) return;
    const destination = pairingDestination(phase, empty, launched.current);
    launched.current = true;
    if (!destination) return;
    let cancelled = false;
    whenRootNavigationReady(() => {
      if (cancelled) return;
      const state = rootNavigationRef.getRootState();
      if (!state) return;
      const { routes } = state;
      const current = routes.at(-1)?.name;
      if (current === "Welcome" || current === "ConnectOnboarding") return;
      if (destination === "launch" && (routes.length !== 1 || current !== "Home")) return;
      holdLaunchSplashForWelcome();
      // The stack key owns the iOS controller that presents Welcome and its pairing sheets.
      dispatchRootStackReset(rootNavigationRef, state, {
        ...state,
        index: 1,
        routes: [
          routes.find((route) => route.name === "Home") ?? { name: "Home" },
          { name: "Welcome" },
        ],
      });
    });
    return () => {
      cancelled = true;
    };
  }, [pending, empty, phase]);

  return <SplashScreenCoordinator welcomePending={pending} />;
}

function PrivacyCover() {
  const [state, setState] = useState(AppState.currentState);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cover native sheets as well as chat while the OS captures the app switcher snapshot.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", setState);
    return () => subscription.remove();
  }, []);
  if (state !== "inactive" && state !== "background") return null;
  const cover = (
    <View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: "#12151b", alignItems: "center", justifyContent: "center" },
      ]}
    >
      <Image source={nostrekaIcon()} style={{ width: 84, height: 84, borderRadius: 20 }} />
    </View>
  );
  return Platform.OS === "ios" ? (
    <FullWindowOverlay>{cover}</FullWindowOverlay>
  ) : (
    <Modal animationType="none" statusBarTranslucent navigationBarTranslucent>
      {cover}
    </Modal>
  );
}

function SplashScreenCoordinator({
  welcomePending = false,
}: {
  readonly welcomePending?: boolean;
}) {
  const { isReady } = useAppearancePreferences();
  const shellCachesRead = useAtomValue(shellCachesReadAtom);
  const homeRowsPending = useLaunchSplashHomeRowsPending();
  const [waitEnded, setWaitEnded] = useState(false);
  const welcomeHeld = useLaunchSplashWelcomeHeld();
  const hidden = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the limit on how long the native splash screen waits for cached shells and their rows
  useEffect(() => {
    const timer = setTimeout(() => setWaitEnded(true), SPLASH_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the native splash screen once preferences have loaded and the cached rows are laid out
  useEffect(() => {
    const canHide = splashCanHide({
      preferencesReady: isReady,
      shellCachesRead,
      // Home holds the splash in a layout effect of the commit that gives it rows. That can be
      // this commit, after this render read the store.
      homeRowsPending: homeRowsPending || launchSplashHomeRowsPending(),
      waitEnded,
    });
    if (!canHide || hidden.current || (welcomePending && !waitEnded)) return;
    // Launch chose Welcome in a layout effect of this commit; wait for it to draw frame 0.
    if (welcomeHeld || launchSplashWelcomeHeld()) return;
    hidden.current = true;
    settleLaunchSplashHomeRows();
    void SplashScreen.hide();
    markLaunchSplashHidden();
  }, [isReady, shellCachesRead, homeRowsPending, waitEnded, welcomeHeld, welcomePending]);

  return null;
}

function QuickActionsLanguage() {
  const locale = useLocale();
  const publishedLocale = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the launcher keeps quick action titles from the last publish, so a language switch republishes them
  useEffect(() => {
    if (Platform.OS !== "android" || publishedLocale.current === locale) return;
    publishedLocale.current = locale;
    republishAppShortcuts();
  }, [locale]);
  return null;
}

export default function App() {
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <CloudAuthProvider>
        <AppearancePreferencesProvider>
          <I18nProvider>
            <AppContent />
          </I18nProvider>
        </AppearancePreferencesProvider>
      </CloudAuthProvider>
    </RegistryContext.Provider>
  );
}

function AppContent() {
  const { themeAppearance } = useAppearancePreferences();
  const navigationTheme = useMobileNavigationTheme();
  const filter = useThreadListFilter();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- matches the Android navigation bar to the app theme, as StatusBar does for the status bar
  useEffect(() => {
    if (Platform.OS !== "android") return;
    void requireNativeModule<{ setNavigationBarStyle(light: boolean): Promise<void> }>(
      "T3NativeControls",
    ).setNavigationBarStyle(themeAppearance === "light");
  }, [themeAppearance]);

  return (
    <>
      <ThreadListFilterContext value={filter}>
        <ConnectLaunch />
        <QuickActionsLanguage />
        <SubscriptionUsageCoordinator />
        <ConnectDeviceApprovalCoordinator />
        <GestureHandlerRootView
          className="flex-1"
          onTouchStartCapture={perfProbe?.touchStart}
          onTouchEndCapture={perfProbe?.touchEnd}
          onTouchCancelCapture={perfProbe?.touchEnd}
        >
          <KeyboardProvider statusBarTranslucent>
            <SafeAreaProvider>
              <StatusBar barStyle={themeAppearance === "dark" ? "light-content" : "dark-content"} />
              {/* native-stack needs the theme's dark flag to select dark native headers. */}
              <GlobalVoiceInputControl>
                <NativeLayoutMetricsProvider>
                  <Navigation
                    ref={attachRootNavigation}
                    linking={appLinking}
                    onReady={handleNavigationReady}
                    theme={navigationTheme}
                    onStateChange={handleNavigationStateChange}
                  />
                  <Dialog.Host />
                  <FleetPassphraseNotice />
                  <ThreadArrangementHost />
                  <MoveThreadHost />
                  <ThreadProjectHost />
                  <DeleteThreadHost />
                  <AccountSheetHost />
                  <ProjectChipIconRasterizer />
                </NativeLayoutMetricsProvider>
              </GlobalVoiceInputControl>
              <OverlayPortalHost />
              <PrivacyCover />
            </SafeAreaProvider>
          </KeyboardProvider>
        </GestureHandlerRootView>
      </ThreadListFilterContext>
    </>
  );
}
