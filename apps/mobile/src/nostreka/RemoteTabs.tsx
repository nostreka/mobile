import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { previewStreamControlLabel } from "@t3tools/client-runtime/preview/server-browser-stream";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { NoTabAccess } from "../features/browser/BrowserPreviewRouteScreen";
import { useQuietThreadShell } from "../state/entities";
import { nostrekaBrowserTabs } from "./browserTabs";
import type { BrowserCatalogTab } from "./connect/browser-page.mjs";
import { AccessNotice } from "./KeptSignIns";
import { useLandscapeColors } from "./Landscape";
import { pageSite } from "./pageNeed";
import { tabKey } from "./remotePages.mjs";
import { remoteTabRow } from "./shell";
import { Action, styles } from "./TetControls";
import { Heading, TetPage } from "./TetPage";
import { useConnectSession } from "./useConnectSession";
import { useHiddenTetThreads, useReading, useThreadSpaces } from "./useReading";

/** The pages open in the owner's Browsers, across threads. The list streams none of them. */
export function RemoteTabsScreen() {
  const gt = useGT();
  const colors = useLandscapeColors();
  const browsers = useSyncExternalStore(
    nostrekaBrowserTabs.subscribe,
    nostrekaBrowserTabs.browsers,
  );
  const { phase } = useConnectSession();
  const [version, setVersion] = useState(0);
  return (
    <TetPage
      title={gt`Remote tabs`}
      action={
        browsers?.length ? (
          <Pressable
            style={styles.action}
            accessibilityRole="button"
            accessibilityLabel={gt`Refresh remote tabs`}
            onPress={() => setVersion((current) => current + 1)}
          >
            <SymbolView name="arrow.clockwise" size={20} tintColor={colors.text} />
          </Pressable>
        ) : null
      }
    >
      {browsers === null ? (
        <AccessNotice>
          {["idle", "unlocked", "connecting", "offline"].includes(phase)
            ? gt`Reconnecting…`
            : phase === "connected"
              ? gt`Update Connect to see remote tabs on this device.`
              : gt`Sign in to Nostreka to see remote tabs.`}
        </AccessNotice>
      ) : browsers.length === 0 ? (
        <NoTabAccess Notice={AccessNotice} />
      ) : (
        browsers.map((id) => (
          <BrowserPages
            key={id}
            browser={id}
            name={browsers.length > 1 ? `Browser ${id.slice(0, 8)}` : null}
            version={version}
            onRetry={() => setVersion((current) => current + 1)}
          />
        ))
      )}
    </TetPage>
  );
}

function BrowserPages({
  browser,
  name,
  version,
  onRetry,
}: {
  browser: string;
  name: string | null;
  version: number;
  onRetry: () => void;
}) {
  const gt = useGT();
  const hidden = useHiddenTetThreads();
  const { state } = useReading();
  const { isPrivate, spaceOf } = useThreadSpaces();
  const outdated = useSyncExternalStore(
    nostrekaBrowserTabs.subscribe,
    () => nostrekaBrowserTabs.access(browser) === "unsupported",
  );
  const [result, setResult] = useState<{
    readonly version: number;
    readonly tabs: ReadonlyArray<BrowserCatalogTab> | null;
  } | null>(null);
  // Also reads the list again when the person comes back from a page.
  useFocusEffect(
    useCallback(() => {
      let current = true;
      void nostrekaBrowserTabs
        .catalog(browser)
        .catch(() => null)
        .then((tabs) => {
          if (current) setResult({ version, tabs });
        });
      return () => {
        current = false;
      };
    }, [browser, version]),
  );
  const loading = result?.version !== version;
  const tabs = result?.tabs;
  return (
    <View style={{ gap: 8 }}>
      {name ? <Heading>{name}</Heading> : null}
      {/* Until placements are known, nobody can tell which pages are private. */}
      {!result || hidden === null || (loading && !tabs) ? (
        <AccessNotice>{gt`Loading…`}</AccessNotice>
      ) : !tabs ? (
        <AccessNotice
          action={
            <View style={styles.buttons}>
              <Action label={gt`Try again`} onPress={onRetry} />
            </View>
          }
        >
          {outdated ? gt`Update Browser to see its tabs.` : gt`Browser is unavailable.`}
        </AccessNotice>
      ) : tabs.length === 0 ? (
        <AccessNotice>{gt`No remote tabs are open.`}</AccessNotice>
      ) : (
        <View accessibilityState={{ busy: loading }} style={{ opacity: loading ? 0.6 : 1 }}>
          {[...tabs]
            .sort((a, b) => a.idle - b.idle)
            .map((tab) => (
              <PageRow
                key={tabKey(tab.remote)}
                tab={tab}
                rowFor={(lineage) => remoteTabRow(tab, hidden, state, isPrivate, spaceOf, lineage)}
              />
            ))}
        </View>
      )}
    </View>
  );
}

function PageRow({
  tab: { remote, environmentId, controller },
  rowFor,
}: {
  tab: BrowserCatalogTab;
  rowFor: (lineage: EnvironmentThreadShell["lineage"] | null) => ReturnType<typeof remoteTabRow>;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const shell = useQuietThreadShell({
    environmentId: EnvironmentId.make(environmentId),
    threadId: remote.thread,
  });
  const { page, thread, reachable } = rowFor(shell?.lineage ?? null);
  const unavailable =
    !shell || shell.archivedAt || shell.settledAt
      ? gt`Thread unavailable`
      : !reachable
        ? gt`This page can’t open now, because its computer is unavailable.`
        : null;
  const site = page ? pageSite(page.origin) : "";
  const title =
    thread === "unknown"
      ? gt`Browser`
      : page
        ? page.title || site || gt`New tab`
        : gt`Private page`;
  const label =
    thread === "private"
      ? gt`Private thread`
      : thread === "tet"
        ? "Tet"
        : thread === "listed"
          ? shell?.title
          : null;
  const facts = [
    ...(site && site !== title ? [site] : []),
    ...(label ? [label] : []),
    previewStreamControlLabel({ controller, canOperate: true, generation: 0, dialog: null }, m),
  ];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!unavailable }}
      disabled={!!unavailable}
      onPress={() =>
        navigation.navigate("ThreadBrowserPreview", {
          environmentId,
          threadId: remote.thread,
          tabId: remote.tab,
          remoteBrowser: remote,
        })
      }
      style={({ pressed }) => ({
        minHeight: 44,
        paddingVertical: 10,
        gap: 4,
        justifyContent: "center",
        borderBottomColor: colors.line,
        borderBottomWidth: 1,
        backgroundColor: pressed ? colors.surface : undefined,
      })}
    >
      <Text
        numberOfLines={2}
        style={{
          fontWeight: "600",
          color: unavailable ? colors.text : colors.accent,
          fontSize: 16,
        }}
      >
        {title}
      </Text>
      <Text numberOfLines={3} style={{ color: colors.muted }}>
        {facts.join(" · ")}
      </Text>
      {unavailable && <Text style={{ color: colors.muted }}>{unavailable}</Text>}
    </Pressable>
  );
}
