import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useFocusEffect,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { previewStreamControlLabel } from "@t3tools/client-runtime/preview/server-browser-stream";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { NoTabAccess } from "../features/browser/BrowserPreviewRouteScreen";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import { uuidv4 } from "../lib/uuid";
import { environmentThreadShells } from "../state/threads";
import { isUninvited, nostrekaBrowserTabs, remotePageUrl } from "./browserTabs";
import type { BrowserCatalogTab } from "./connect/browser-page.mjs";
import { AccessNotice } from "./KeptSignIns";
import { useLandscapeColors } from "./Landscape";
import { invitedThread } from "./pageInvites";
import { pageSite } from "./pageNeed";
import { tabKey } from "./remotePages.mjs";
import { useWaitingPages, useWatchedPages, watchTetPages } from "./remotePagesStore";
import { remoteTabRow } from "./shell";
import { Action, styles } from "./TetControls";
import { Heading, TetPage } from "./TetPage";
import { Toggle } from "./TetReminderEditor";
import { useConnectSession } from "./useConnectSession";
import { useHiddenTetThreads, useReading, useThreadSpaces } from "./useReading";

const SETUP_GUIDE = "https://github.com/nostreka/nostreka/blob/main/HOST.md#install-browser";
/** A shorter list is faster to read than to search. */
const SEARCH_FROM = 6;

type ThreadRef = { readonly environmentId: string; readonly threadId: string };

type RemoteTabsScreenProps = StaticScreenProps<
  | (Partial<ThreadRef> & {
      /** Fills in the address. Only the person opens it. */
      readonly url?: string;
    })
  | undefined
>;

/** The pages open in the owner's Browsers, their own and those of their agents. The list streams none of them. */
export function RemoteTabsScreen({ route }: RemoteTabsScreenProps) {
  const { url = "", environmentId, threadId } = route.params ?? {};
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const browsers = useSyncExternalStore(
    nostrekaBrowserTabs.subscribe,
    nostrekaBrowserTabs.browsers,
  );
  const { phase } = useConnectSession();
  const [version, setVersion] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the store of page requests to Tet
  useEffect(() => watchTetPages(), []);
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
        <>
          <NoTabAccess Notice={AccessNotice} />
          <AccessNotice
            action={
              <View style={styles.buttons}>
                <Action
                  label={gt`Set up remote tabs`}
                  onPress={() =>
                    navigation.dispatch(StackActions.push("SettingsFleet", { page: "add-browser" }))
                  }
                />
                <Action
                  label={gt`How to set up Browser`}
                  onPress={() => void tryOpenExternalUrl(SETUP_GUIDE)}
                />
              </View>
            }
          >
            {gt`Remote tabs run in Browser on a computer that stays on. You can start a page here and go on with it on another device.`}
          </AccessNotice>
        </>
      ) : (
        browsers.map((id, index) => (
          <BrowserPages
            key={id}
            browser={id}
            name={browsers.length > 1 ? `Browser ${id.slice(0, 8)}` : null}
            url={index === 0 ? url : ""}
            thread={environmentId && threadId ? { environmentId, threadId } : null}
            version={version}
            onRetry={() => setVersion((current) => current + 1)}
          />
        ))
      )}
    </TetPage>
  );
}

type Shells = ReadonlyArray<EnvironmentThreadShell | null>;
const NO_SHELLS = Atom.make<Shells>([]);
const shellsOf = (tabs: ReadonlyArray<BrowserCatalogTab>) =>
  Atom.make((get): Shells =>
    tabs.map(({ environmentId, remote }) =>
      isUninvited(remote)
        ? null
        : get(
            environmentThreadShells.quietThreadShellAtom({
              environmentId: EnvironmentId.make(environmentId),
              threadId: remote.thread,
            }),
          ),
    ),
  );

const showsPage = ({ environmentId, remote }: BrowserCatalogTab) => ({
  environmentId,
  threadId: remote.thread,
  tabId: remote.tab,
  remoteBrowser: remote,
});

function BrowserPages({
  browser,
  name,
  url,
  thread,
  version,
  onRetry,
}: {
  browser: string;
  name: string | null;
  url: string;
  thread: ThreadRef | null;
  version: number;
  onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const hidden = useHiddenTetThreads();
  const { state } = useReading();
  const { isPrivate, spaceOf } = useThreadSpaces();
  const waiting = useWaitingPages();
  const outdated = useSyncExternalStore(
    nostrekaBrowserTabs.subscribe,
    () => nostrekaBrowserTabs.access(browser) === "unsupported",
  );
  const [search, setSearch] = useState("");
  const [closing, setClosing] = useState(false);
  const [result, setResult] = useState<{
    readonly version: number;
    readonly loaded: {
      readonly tabs: ReadonlyArray<BrowserCatalogTab>;
      readonly personal: boolean;
      readonly shells: Atom.Atom<Shells>;
    } | null;
  } | null>(null);
  // Also reads the list again when the person comes back from a page.
  useFocusEffect(
    useCallback(() => {
      let current = true;
      void Promise.all([
        nostrekaBrowserTabs.catalog(browser),
        nostrekaBrowserTabs.personalTabs(browser),
      ])
        .then(
          ([tabs, personal]) => ({ tabs, personal, shells: shellsOf(tabs) }),
          () => null,
        )
        .then((loaded) => {
          if (current) setResult({ version, loaded });
        });
      return () => {
        current = false;
      };
    }, [browser, version]),
  );
  const loading = result?.version !== version;
  const loaded = result?.loaded;
  const shells = useAtomValue(loaded?.shells ?? NO_SHELLS);
  if (!result || (loading && !loaded))
    return (
      <View style={{ gap: 8 }}>
        {name ? <Heading>{name}</Heading> : null}
        <AccessNotice>{gt`Loading…`}</AccessNotice>
      </View>
    );
  if (!loaded)
    return (
      <View style={{ gap: 8 }}>
        {name ? <Heading>{name}</Heading> : null}
        <AccessNotice
          action={
            <View style={styles.buttons}>
              <Action label={gt`Try again`} onPress={onRetry} />
            </View>
          }
        >
          {outdated ? gt`Update Browser to see its tabs.` : gt`Browser is unavailable.`}
        </AccessNotice>
      </View>
    );
  const { tabs, personal } = loaded;
  const rows = tabs.map((tab, index) => {
    const shell = shells[index] ?? null;
    // Until placements are known, nobody can tell which threads are private.
    const row = remoteTabRow(
      tab,
      hidden ?? [],
      state,
      isPrivate,
      spaceOf,
      hidden === null ? null : (shell?.lineage ?? null),
    );
    const site = row.page ? pageSite(row.page.origin) : "";
    const title =
      row.thread === "unknown"
        ? gt`Browser`
        : row.page
          ? row.page.title || site || gt`New tab`
          : gt`Private page`;
    const label =
      row.thread === "none"
        ? gt`Only you`
        : row.thread === "private"
          ? gt`Private thread`
          : row.thread === "tet"
            ? "Tet"
            : row.thread === "listed"
              ? shell?.title
              : null;
    const facts = [
      ...(site && site !== title ? [site] : []),
      ...(label ? [label] : []),
      previewStreamControlLabel(
        { controller: tab.controller, canOperate: true, generation: 0, dialog: null },
        m,
      ),
    ];
    return {
      tab,
      title,
      facts,
      shell: row.thread === "unknown" || shell?.archivedAt ? null : shell,
      note:
        row.thread === "none"
          ? null
          : !shell || shell.archivedAt
            ? gt`Thread unavailable`
            : row.reachable
              ? null
              : gt`The computer with its thread is offline.`,
      waits: waiting.has(tabKey(tab.remote) ?? ""),
    };
  });
  const query = search.trim().toLocaleLowerCase();
  const shown = rows
    .filter(({ title, facts }) => [title, ...facts].join(" ").toLocaleLowerCase().includes(query))
    .sort((a, b) => Number(b.waits) - Number(a.waits) || a.tab.idle - b.tab.idle);
  // Browser cannot know that an agent asked the person for something on its page.
  const unused = shown.filter(({ tab, waits }) => tab.canCloseUnused && !waits);
  const closeUnused = async () => {
    setClosing(true);
    const closed = await nostrekaBrowserTabs.closeUnused(
      browser,
      unused.map(({ tab }) => tab),
    );
    setClosing(false);
    onRetry();
    const left = unused.length - closed;
    if (left)
      Dialog.alert(
        gt`${plural({ count: left }, { one: part`${{ count: left }} tab was not closed`, other: part`${{ count: left }} tabs were not closed` })}`,
        gt`A tab stays open when it is in use again or Browser is unavailable.`,
      );
  };
  const waits = rows.filter((row) => row.waits).length;
  const count = tabs.length;
  return (
    <View style={{ gap: 8 }}>
      {name ? <Heading>{name}</Heading> : null}
      {personal ? (
        <NewRemoteTab key={url} browser={browser} initialUrl={url} thread={thread} />
      ) : url || !count ? (
        <AccessNotice>{gt`Update Browser to open your own tabs in it.`}</AccessNotice>
      ) : null}
      {count === 0 ? (
        <AccessNotice>
          {personal
            ? gt`No remote tabs are open. Open a page here and go on with it on another device.`
            : gt`No remote tabs are open.`}
        </AccessNotice>
      ) : (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, marginTop: 8 }}>
            {[
              gt`${plural({ count }, { one: part`${{ count }} open tab`, other: part`${{ count }} open tabs` })}`,
              ...(waits
                ? [
                    gt`${plural({ count: waits }, { one: part`${{ count: waits }} waits for you`, other: part`${{ count: waits }} wait for you` })}`,
                  ]
                : []),
            ].join(" · ")}
          </Text>
          {count >= SEARCH_FROM || search ? (
            <TextInput
              accessibilityLabel={gt`Search remote tabs`}
              placeholder={gt`Search remote tabs`}
              placeholderTextColor={colors.muted}
              autoCorrect={false}
              value={search}
              onChangeText={setSearch}
              style={[styles.input, { color: colors.text, backgroundColor: colors.quiet }]}
            />
          ) : null}
          {unused.length ? (
            <View style={styles.buttons}>
              <Action
                label={
                  closing ? gt`Closing…` : gt`Close unused agent tabs (${{ count: unused.length }})`
                }
                disabled={closing || loading}
                onPress={() => void closeUnused()}
              />
            </View>
          ) : null}
          {shown.length ? (
            <View accessibilityState={{ busy: loading }} style={{ opacity: loading ? 0.6 : 1 }}>
              {shown.map((row) => (
                <PageRow key={tabKey(row.tab.remote)} {...row} />
              ))}
            </View>
          ) : (
            <AccessNotice>{gt`No results`}</AccessNotice>
          )}
        </>
      )}
    </View>
  );
}

/** Opens a page of the person's own. No agent sees it unless they say so. */
function NewRemoteTab({
  browser,
  initialUrl,
  thread,
}: {
  browser: string;
  initialUrl: string;
  thread: ThreadRef | null;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const [address, setAddress] = useState(initialUrl);
  const [invites, setInvites] = useState(false);
  const [state, setState] = useState<"idle" | "opening" | "address" | "failed">("idle");
  // A reply can get lost after the page has opened, so a retry must ask for the same one.
  const attempt = useRef<{ readonly url: string; readonly ref: string } | null>(null);
  const target = thread && invitedThread(thread.environmentId, thread.threadId);
  const open = async () => {
    if (state === "opening") return;
    const url = remotePageUrl(address);
    if (url === null) return setState("address");
    setState("opening");
    if (attempt.current?.url !== url) attempt.current = { url, ref: uuidv4() };
    let page: BrowserCatalogTab;
    try {
      page = await nostrekaBrowserTabs.openPersonal(browser, url, attempt.current.ref);
    } catch {
      return setState("failed");
    }
    attempt.current = null;
    if (invites && target) {
      try {
        page = await nostrekaBrowserTabs.invite(page, target, uuidv4());
      } catch {
        Dialog.alert(
          gt`The agent doesn’t see this page yet`,
          gt`The page is open. Choose Invite agent above it to try again.`,
        );
      }
    }
    setState("idle");
    setAddress("");
    // The person can have left the list while Browser was opening the page.
    if (navigation.isFocused()) navigation.navigate("ThreadBrowserPreview", showsPage(page));
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <TextInput
          accessibilityLabel={gt`Address for a new remote tab`}
          placeholder={gt`Open a web address`}
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          textContentType="URL"
          returnKeyType="go"
          selectTextOnFocus
          editable={state !== "opening"}
          value={address}
          onChangeText={(value) => {
            setAddress(value);
            if (state !== "opening") setState("idle");
          }}
          onSubmitEditing={() => void open()}
          style={[styles.input, { flex: 1, color: colors.text, backgroundColor: colors.quiet }]}
        />
        <Action
          label={
            state === "opening" ? gt`Opening…` : gt({ context: "verb, opens a web page" })`Open`
          }
          disabled={state === "opening" || !address.trim()}
          onPress={() => void open()}
        />
      </View>
      {target ? (
        <Toggle
          label={gt`The agent in this thread sees the page`}
          value={invites}
          disabled={state === "opening"}
          onChange={setInvites}
        />
      ) : null}
      {state === "address" || state === "failed" ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {state === "address"
            ? gt`Remote tabs open only public https addresses.`
            : gt`Could not open the page. Try again.`}
        </Text>
      ) : null}
    </View>
  );
}

function PageRow({
  tab,
  title,
  facts,
  shell,
  note,
  waits,
}: {
  tab: BrowserCatalogTab;
  title: string;
  facts: readonly string[];
  shell: EnvironmentThreadShell | null;
  note: string | null;
  waits: boolean;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const select = useSelectWorkspaceDetail();
  const { remote } = tab;
  const environmentId = EnvironmentId.make(tab.environmentId);
  useWatchedPages(environmentId, remote.thread, shell?.hasPendingUserInput === true);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderBottomColor: colors.line,
        borderBottomWidth: 1,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => navigation.navigate("ThreadBrowserPreview", showsPage(tab))}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: 44,
          paddingVertical: 10,
          gap: 4,
          justifyContent: "center",
          backgroundColor: pressed ? colors.surface : undefined,
        })}
      >
        <Text numberOfLines={2} style={{ fontWeight: "600", color: colors.accent, fontSize: 16 }}>
          {title}
        </Text>
        {waits ? (
          <Text style={{ color: colors.question, fontWeight: "600" }}>
            {gt`An agent waits for you here`}
          </Text>
        ) : null}
        <Text numberOfLines={3} style={{ color: colors.muted }}>
          {facts.join(" · ")}
        </Text>
        {note ? <Text style={{ color: colors.muted }}>{note}</Text> : null}
      </Pressable>
      {shell ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open thread`}
          onPress={() =>
            select({ name: "Thread", params: { environmentId, threadId: remote.thread } })
          }
          style={styles.action}
        >
          <SymbolView name="bubble.left" size={20} tintColor={colors.text} />
        </Pressable>
      ) : null}
    </View>
  );
}
