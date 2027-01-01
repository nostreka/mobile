import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { type ComponentRef, useRef, useState, useSyncExternalStore } from "react";
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brandHeading } from "../components/brandAssets";
import { SymbolView } from "../components/ui/AppSymbol";
import {
  useHomeRouteVisible,
  useAtomValueWhileVisible,
} from "../features/home/home-route-visibility";
import { useAdaptiveWorkspaceLayout } from "../features/layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../features/layout/workspace/useSelectWorkspaceTab";
import { useNowMinuteMs } from "../lib/clock";
import { uuidv4 } from "../lib/uuid";
import { useDelayedStatus } from "../lib/useDelayedStatus";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import * as Dialog from "../components/ui/Dialog";
import { useActiveNewTask } from "../state/active-new-task";
import { useSidebarRowThreadKey } from "../features/threads/useSidebarRowThreadKey";
import {
  searchThreadShellsAtom,
  steadyNavigationThreadShellsAtom,
  useThreadListOnScreen,
} from "../state/threads";
import { projectlessDraftKey } from "../state/new-task-draft-key";
import {
  clearComposerDraft,
  newTaskComposerDraftsAtom,
  updateComposerDraftSettings,
} from "../state/use-composer-drafts";
import { useLaunchingThreads } from "../state/use-pending-new-tasks";
import { TimelineLandscape, TRAVEL, useLandscapeColors } from "./Landscape";
import {
  draftRows,
  timelineOfflineNotice,
  timeline,
  visibleHostThreads,
  type TimelineRow,
} from "./shell";
import { TetAvatar } from "./TetAvatar";
import { ThreadPageRequests } from "./PageRequests";
import { TetWaitingRow, useOpenWaiting } from "./TetWaiting";
import { labeledSpaceName } from "../i18n/spaceName";
import { nostrekaTetClient, tetWaiting, type TetSpace } from "./tetClient";
import {
  OFFLINE_SHOW_DELAY_MS,
  useHiddenTetThreads,
  useReading,
  useThreadSpaces,
} from "./useReading";
import { HistorySearch, SearchTabs, type SearchScope } from "./TetHistory";
import { Action } from "./TetControls";
import { useReconnect } from "./useReconnect";
import { useConnectSession } from "./useConnectSession";
import {
  enterThreadSelection,
  IDLE_THREAD_SELECTION,
  threadSelectionKey,
  toggleThreadSelection,
  type ThreadSelectionState,
} from "@t3tools/client-runtime/state/thread-selection";
import * as Haptics from "expo-haptics";
import { Dock } from "./Dock";
import { ThreadSelectionBar } from "./ThreadSelectionBar";
import { ThreadResults } from "./ThreadResults";
import { ThreadHistory } from "./ThreadHistory";
import { openThreads } from "./threadList";
import { useRowTime, type ThreadRowContext } from "./ThreadRow";
import { ALL_SPACES } from "./spaceActivity";
import { WaitingBadge } from "./SpaceLists";
import { ListedThread } from "./SpaceThread";
import { useWaiting } from "./useWaiting";
import { ThreadSwipeList } from "./ThreadSwipe";
import { useDraftedThreads } from "./threadDrafts";
import { Menu } from "../components/ui/Menu";
import { useNavigation } from "@react-navigation/native";
import { useThreadListActions } from "../features/home/useThreadListActions";

function TetButton({ onPress }: { onPress: () => void }) {
  const snapshot = useSyncExternalStore(nostrekaTetClient.subscribe, nostrekaTetClient.getSnapshot);
  const colors = useLandscapeColors();
  const name = "Tet";
  const gt = useGT();
  const now = useNowMinuteMs(true);
  // Tasks, sign-ins and requests without their content are not in the conversation this opens.
  const waiting = tetWaiting(snapshot, now).filter(
    (item) =>
      item.kind !== "decision" &&
      item.kind !== "signIn" &&
      !(item.kind === "action" && item.masked),
  ).length;
  const presence = snapshot.grant === "online" ? snapshot.catalog?.contactPresence : undefined;
  const unread =
    snapshot.grant === "online" && snapshot.catalog?.unreadEvents?.some((event) => event.message);
  const down = snapshot.grant === "offline";
  const offline = useDelayedStatus("tet", down || null, OFFLINE_SHOW_DELAY_MS) === true && down;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        waiting ? gt`Tet, waiting for you: ${{ count: waiting }}` : name,
        ...(unread ? [gt`Unread`] : []),
      ].join(", ")}
      onPress={onPress}
      // As wide as its content. On a narrow phone the label of New thread shrinks instead.
      style={[styles.button, { flex: 0, paddingHorizontal: 8 }]}
    >
      <TetAvatar
        waiting={waiting > 0}
        running={presence?.running}
        topic={presence?.topic}
        job={presence?.job}
        offline={offline}
      />
      <Text style={{ color: colors.text, fontWeight: "600" }}>{name}</Text>
      {waiting ? (
        <Text style={{ color: colors.question, fontSize: 13, fontWeight: "600" }}>{waiting}</Text>
      ) : null}
      {unread ? (
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} />
      ) : null}
    </Pressable>
  );
}

// The title's line must fit the landscape's fixed height.
const TITLE_MAX_SCALE = 2;

/** The page of every Space, with the number that waits there for the person. */
function SpacesButton({ visible, onPress }: { visible: boolean; onPress: () => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const count = [...useWaiting(visible).counts.values()].reduce((sum, one) => sum + one, 0);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count ? gt`Spaces, waiting for you: ${{ count }}` : gt`Spaces`}
      onPress={onPress}
      style={[styles.spaces, { backgroundColor: colors.night ? "#233153ee" : "#e2ebfce8" }]}
    >
      <SymbolView name="square.grid.2x2" size={17} tintColor={colors.text} />
      {count ? <WaitingBadge count={count} /> : null}
    </Pressable>
  );
}

function SpaceLink({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.spaceLink,
        { borderColor: colors.line, backgroundColor: pressed ? colors.surface : colors.quiet },
      ]}
    >
      <SymbolView name="square.grid.2x2" size={16} tintColor={colors.accent} />
      <Text style={{ color: colors.text, fontWeight: "500", flexShrink: 1 }}>{label}</Text>
    </Pressable>
  );
}

/** Names a group of open threads. It opens the Space, folds the group and starts a thread there. */
function SpaceHeading({
  space,
  count,
  waiting,
  folded,
  onFold,
  onOpen,
  onStart,
}: {
  space: TetSpace;
  count: number;
  waiting: number;
  folded: boolean;
  onFold: () => void;
  onOpen: () => void;
  onStart: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const name = labeledSpaceName(space, gt) ?? space.id;
  return (
    <View style={styles.heading}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          folded ? gt`Expand ${{ space: name }}` : gt`Collapse ${{ space: name }}`
        }
        accessibilityState={{ expanded: !folded }}
        onPress={onFold}
        style={styles.icon}
      >
        <SymbolView
          name={folded ? "chevron.right" : "chevron.down"}
          size={13}
          tintColor={colors.muted}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open ${{ space: name }}`}
        onPress={onOpen}
        style={styles.headingName}
      >
        <Text
          numberOfLines={1}
          style={{ color: colors.text, fontSize: 15, fontWeight: "600", flexShrink: 1 }}
        >
          {name}
        </Text>
        {folded && waiting ? <WaitingBadge count={waiting} /> : null}
        {folded && !waiting ? (
          <Text style={{ color: colors.muted, fontSize: 13 }}>{count}</Text>
        ) : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`New thread in ${{ space: name }}`}
        onPress={onStart}
        style={styles.icon}
      >
        <SymbolView name="plus" size={16} tintColor={colors.muted} />
      </Pressable>
    </View>
  );
}

function OfflineNotice({ text, offline }: { text: string; offline: readonly EnvironmentId[] }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { trying, reconnect } = useReconnect(offline);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: trying, disabled: trying }}
      disabled={trying}
      onPress={() => void reconnect()}
      style={({ pressed }) => [
        { minHeight: 44, paddingHorizontal: 16, paddingVertical: 10, gap: 2 },
        pressed && { backgroundColor: colors.surface },
      ]}
    >
      <Text style={{ color: colors.muted }}>{text}</Text>
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: trying ? colors.muted : colors.accent, fontWeight: "600" }}
      >
        {trying ? gt`Connecting…` : gt`Try to reconnect`}
      </Text>
    </Pressable>
  );
}

type ListItem =
  | {
      readonly kind: "space";
      readonly space: TetSpace;
      readonly count: number;
      readonly waiting: number;
      readonly folded: boolean;
    }
  | { readonly kind: "gap" }
  | {
      readonly kind: "thread";
      readonly row: TimelineRow;
      readonly first: boolean;
      readonly last: boolean;
      /** The Space its row names, or null under a heading that does. */
      readonly place: TetSpace | null | undefined;
    };

function listItems(
  { pinned, groups, singles, placed }: ReturnType<typeof openThreads>,
  folded: ReadonlySet<string>,
): ListItem[] {
  const thread = (row: TimelineRow, index: number, rows: readonly TimelineRow[]) => ({
    kind: "thread" as const,
    row,
    first: index === 0,
    last: index === rows.length - 1,
    place: placed?.get(row) ?? null,
  });
  return [
    ...pinned.map(thread),
    ...groups.flatMap(({ space, rows }): ListItem[] => [
      {
        kind: "space",
        space,
        count: rows.length,
        waiting: rows.filter((row) => row.questions).length,
        folded: folded.has(space.id),
      },
      ...(folded.has(space.id)
        ? []
        : rows.map((row, index) => ({ ...thread(row, index, rows), place: null }))),
    ]),
    ...(groups.length && singles.length ? [{ kind: "gap" as const }] : []),
    ...singles.map(thread),
  ];
}

export function Timeline({
  sidebar = false,
  selectedThreadKey,
}: {
  sidebar?: boolean;
  /** The thread shown beside the list, if there is room for one. */
  selectedThreadKey: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const { top, left, right } = useSafeAreaInsets();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const select = useSelectWorkspaceDetail();
  const selectTab = useSelectWorkspaceTab();
  const homeVisible = useHomeRouteVisible();
  const visible = sidebar || homeVisible;
  const [search, setSearch] = useState<string | null>(null);
  const query = search?.trim() ?? "";
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const results = useRef<LegendListRef>(null);
  const changeSearch = (value: string) => {
    setSearch(value);
    void results.current?.scrollToOffset({ offset: 0, animated: false });
  };
  useThreadListOnScreen(visible && !query);
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(
      // The history that search opens with also has the background threads the list leaves out.
      search === null ? steadyNavigationThreadShellsAtom : searchThreadShellsAtom,
      visible,
    ),
  );
  const { hosts, state, shownState, verifiedAt } = useReading();
  const session = useConnectSession();
  const connected =
    session.phase === "connected" || hosts.some((host) => state(host.environmentId) === "live");
  const now = useNowMinuteMs(visible);
  const hidden = useHiddenTetThreads();
  const available = visibleHostThreads(threads, hidden, state);
  const offlineNotice =
    timelineOfflineNotice(hosts, shownState, connected, verifiedAt, now, m) ??
    (threads.some((thread) => shownState(thread.environmentId) !== "live")
      ? gt`Some threads are saved copies.`
      : null);
  const banner = offlineNotice ? (
    <OfflineNotice
      text={offlineNotice}
      offline={hosts.map((host) => host.environmentId).filter((id) => shownState(id) !== "live")}
    />
  ) : null;
  const [onlyWaiting, setOnlyWaiting] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [scope, setScope] = useState<SearchScope>("threads");
  const { catalog, spaces, archivedSpaces, findSpace, owningSpaceOf, spaceOf, isPrivate } =
    useThreadSpaces();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  // Widens one search; the list keeps its filter.
  const [everywhere, setEverywhere] = useState(false);
  const allSpaces = [...spaces, ...archivedSpaces];
  // A Space that was removed since stops filtering.
  const spaceIds = chosen.filter((id) => allSpaces.some((space) => space.id === id));
  const searchSpaces = everywhere ? [] : spaceIds;
  const spaceNames = (ids: readonly string[]) =>
    ids.map((id) => allSpaces.find((space) => space.id === id)?.name ?? id).join(", ");
  const tet = useSyncExternalStore(nostrekaTetClient.subscribe, nostrekaTetClient.getSnapshot);
  const list = timeline(
    available,
    shownState,
    isPrivate,
    tetWaiting(tet, now).filter(
      (item) => !spaceIds.length || spaceIds.includes(owningSpaceOf(item.spaceId)),
    ),
  );
  const open = openThreads(list.rows, catalog, spaceOf, spaceIds);
  const items = onlyWaiting
    ? [...open.pinned, ...open.groups.flatMap((group) => group.rows), ...open.singles]
        .filter((row) => row.questions)
        .sort((a, b) => b.time - a.time)
        .map((row) => ({ kind: "thread" as const, row, first: true, last: true, place: undefined }))
    : listItems(open, folded);
  const shownRows = items.flatMap((item) => (item.kind === "thread" ? [item.row] : []));
  const navigation = useNavigation();
  const waiting = useOpenWaiting(select);
  const actions = useThreadListActions();
  const { fontScale } = useWindowDimensions();
  const titleScale = Math.min(fontScale, TITLE_MAX_SCALE);
  const drafted = useDraftedThreads();
  const newTask = useActiveNewTask();
  const rowKey = useSidebarRowThreadKey(selectedThreadKey);
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const rowContext: ThreadRowContext = {
    hosts,
    live: (id) => state(id) === "live",
    shownState,
    connected,
    spaces,
    archivedSpaces,
    spaceOf,
    actions,
    drafted,
    selectedKey: newTask ? null : rowKey,
    now,
    selection,
    onSelect: (thread) => {
      Keyboard.dismiss();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setSelection(enterThreadSelection(threadSelectionKey(thread)));
    },
    onToggle: (thread) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setSelection((current) => toggleThreadSelection(current, threadSelectionKey(thread)));
    },
  };
  const openThread = (thread: EnvironmentThreadShell) => {
    // Otherwise the keyboard comes back with the list.
    Keyboard.dismiss();
    select({
      name: "Thread",
      params: { environmentId: thread.environmentId, threadId: thread.id },
    });
  };
  const rowTime = useRowTime(now);
  const scroll = useSharedValue(0);
  // Where the list was left when search opened over it.
  const [start, setStart] = useState(0);
  const openSearch = () => {
    setStart(Math.max(0, scroll.get()));
    setSearch("");
  };
  const drafts = useAtomValue(newTaskComposerDraftsAtom);
  const saved = draftRows(
    drafts,
    query,
    search === null ? spaceIds : searchSpaces,
    findSpace,
    owningSpaceOf,
  );
  const deleteDraft = (key: string, title: string) =>
    void Dialog.confirm({
      title: gt`Delete draft?`,
      message: gt`“${{ title }}” will be removed.`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => clearComposerDraft(key),
    });
  const draftList = saved.map(({ key, draft, masked }) => {
    const title = masked
      ? gt`Private draft`
      : draft.text.trim() || draft.attachments[0]?.name || gt`Draft`;
    return (
      <Menu
        key={key}
        shouldOpenOnLongPress
        actions={[
          { id: "delete", title: gt`Delete`, image: "trash", attributes: { destructive: true } },
        ]}
        onPressAction={() => deleteDraft(key, title.slice(0, 60))}
      >
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [{ padding: 14 }, pressed && { backgroundColor: colors.surface }]}
          onPress={() =>
            select({
              name: "Thread",
              params: {
                draft: {
                  projectless: true,
                  draftId: key,
                  environmentId: draft.project?.environmentId,
                },
              },
            })
          }
        >
          <Text style={{ color: colors.accent }}>{gt`Draft`}</Text>
          <Text numberOfLines={2} style={{ color: colors.text }}>
            {title}
          </Text>
        </Pressable>
      </Menu>
    );
  });
  const foundSpaces = query
    ? allSpaces.filter((space) =>
        (space.name ?? space.id).toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      )
    : [];
  const openSpace = (spaceId: string) => navigation.navigate("Space", { spaceId });
  const startIn = (spaceId: string) => {
    const draftId = projectlessDraftKey(uuidv4());
    if (spaceId !== "personal") updateComposerDraftSettings(draftId, { spaceId });
    select({ name: "Thread", params: { draft: { projectless: true, draftId } } });
  };
  const fold = (spaceId: string) =>
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(spaceId)) next.add(spaceId);
      return next;
    });
  const spaceChoice = (space: TetSpace) => ({
    id: `filter:${space.id}`,
    title: space.name ?? space.id,
    selected: spaceIds.includes(space.id),
    onPress: () =>
      setChosen(
        spaceIds.includes(space.id)
          ? spaceIds.filter((id) => id !== space.id)
          : [...spaceIds, space.id],
      ),
  });
  const filterMenu: AppBarMenuItem[] = [
    {
      id: "waiting",
      title: gt({ context: "filter: threads that need the person" })`Waiting for you`,
      selected: onlyWaiting,
      onPress: () => setOnlyWaiting(!onlyWaiting),
    },
    ...(allSpaces.length > 1
      ? [
          {
            id: "spaces",
            inline: true,
            items: [
              {
                id: "all",
                title: gt`All Spaces`,
                selected: !spaceIds.length,
                onPress: () => setChosen([]),
              },
              ...spaces.map(spaceChoice),
              ...(archivedSpaces.length
                ? [
                    {
                      id: "archived",
                      title: gt`Archived Spaces`,
                      icon: "archivebox",
                      items: archivedSpaces.map(spaceChoice),
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
  ];
  const filters = spaceIds.length + (onlyWaiting ? 1 : 0);
  const closeSearch = () => {
    setSearch(null);
    setEverywhere(false);
    scroll.set(start);
  };
  const searchPlaceholder =
    searchSpaces.length && scope !== "tet"
      ? gt`Search in ${{ space: spaceNames(searchSpaces) }}`
      : scope === "threads"
        ? gt`Search threads`
        : gt`Search history`;
  return (
    <View
      style={{ flex: 1, backgroundColor: colors.paper, paddingLeft: left, paddingRight: right }}
    >
      {search === null ? (
        <TimelineLandscape
          scroll={scroll}
          title={
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.4}
              // Scaled in style: with a scaled line height, Android shrinks the title until it is unreadable.
              allowFontScaling={false}
              style={[
                brandHeading,
                {
                  color: colors.night ? colors.text : "#102448",
                  fontSize: 34 * titleScale,
                  lineHeight: 39 * titleScale,
                  letterSpacing: -1.77 * titleScale,
                },
              ]}
            >{gt`Threads`}</Text>
          }
          action={
            <View style={{ flexDirection: "row", gap: 8 }}>
              {spaces.length ? (
                <SpacesButton
                  visible={visible}
                  onPress={() =>
                    openSpace(
                      spaces.length > 1 || archivedSpaces.length ? ALL_SPACES : spaces[0]!.id,
                    )
                  }
                />
              ) : null}
              <Menu
                accessible
                accessibilityRole="button"
                accessibilityLabel={
                  filters ? gt`Filter threads, ${{ count: filters }} selected` : gt`Filter threads`
                }
                actions={menuActionsFromAppBarItems(filterMenu)}
                onPressAction={({ nativeEvent: { event } }) =>
                  findAppBarMenuItem(filterMenu, event)?.onPress()
                }
              >
                <View
                  style={[
                    styles.spaces,
                    { backgroundColor: colors.night ? "#233153ee" : "#e2ebfce8" },
                  ]}
                >
                  <SymbolView
                    name="line.3.horizontal.decrease"
                    size={16}
                    tintColor={filters ? colors.accent : colors.text}
                  />
                  {filters ? (
                    <Text
                      numberOfLines={1}
                      style={{
                        color: colors.accent,
                        fontSize: 13,
                        fontWeight: "600",
                        flexShrink: 1,
                      }}
                    >
                      {filters === 1 && !onlyWaiting ? spaceNames(spaceIds) : filters}
                    </Text>
                  ) : null}
                </View>
              </Menu>
            </View>
          }
        />
      ) : (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingTop: top,
            paddingLeft: 15,
            paddingRight: 7,
            paddingBottom: 6,
          }}
        >
          <View
            style={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              minHeight: 46,
              borderRadius: 23,
              borderWidth: 1,
              borderColor: colors.rim,
            }}
          >
            <TextInput
              ref={field}
              autoFocus
              accessibilityLabel={searchPlaceholder}
              placeholder={searchPlaceholder}
              placeholderTextColor={colors.muted}
              returnKeyType="search"
              value={search}
              onChangeText={changeSearch}
              style={{
                flex: 1,
                minHeight: 44,
                paddingLeft: 15,
                color: colors.text,
                fontSize: 17,
              }}
            />
            {search ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Clear search`}
                style={styles.icon}
                onPress={() => {
                  changeSearch("");
                  field.current?.focus();
                }}
              >
                <SymbolView name="xmark.circle.fill" size={18} tintColor={colors.muted} />
              </Pressable>
            ) : null}
          </View>
          <Action label={gt`Cancel`} accessibilityLabel={gt`Close search`} onPress={closeSearch} />
        </View>
      )}
      {search !== null && (
        <SearchTabs
          scope={scope}
          onChange={(next) => {
            setScope(next);
            // The history lists no threads to select.
            if (next !== "threads") setSelection(IDLE_THREAD_SELECTION);
          }}
        />
      )}
      {search !== null && scope !== "threads" ? (
        <HistorySearch
          scope={scope}
          query={query}
          spaceIds={searchSpaces}
          onSearchAll={() => setEverywhere(true)}
        />
      ) : query ? (
        <ThreadResults
          list={results}
          query={query}
          spaceIds={searchSpaces}
          spaceNames={spaceNames(searchSpaces)}
          onSearchAll={() => setEverywhere(true)}
          visible={visible}
          rowContext={rowContext}
          header={
            <>
              {banner}
              {foundSpaces.length ? (
                <View style={styles.spaceLinks}>
                  {foundSpaces.map((space) => (
                    <SpaceLink
                      key={space.id}
                      label={labeledSpaceName(space, gt) ?? space.id}
                      onPress={() => openSpace(space.id)}
                    />
                  ))}
                </View>
              ) : null}
              {draftList}
            </>
          }
          foundOthers={saved.length > 0 || foundSpaces.length > 0}
          onOpen={openThread}
          onSelectionChange={setSelection}
        />
      ) : search !== null ? (
        <ThreadHistory
          threads={available}
          spaceIds={searchSpaces}
          visible={visible}
          rowContext={rowContext}
          header={
            <>
              {banner}
              {draftList}
            </>
          }
          hasHeader={Boolean(offlineNotice) || saved.length > 0}
          onOpen={openThread}
          onSelectionChange={setSelection}
        />
      ) : (
        <>
          <ThreadSwipeList visible={visible}>
            {(scrollHandlers) => (
              <AnimatedLegendList
                {...scrollHandlers}
                renderScrollComponent={NativeScrollView}
                initialScrollOffset={start}
                extraData={rowContext}
                data={items}
                keyExtractor={(item) =>
                  item.kind === "thread"
                    ? JSON.stringify([item.row.thread.environmentId, item.row.thread.id])
                    : item.kind === "space"
                      ? item.space.id
                      : "gap"
                }
                getItemType={(item) => item.kind}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                contentInsetAdjustmentBehavior="never"
                contentContainerStyle={{ paddingTop: TRAVEL, paddingBottom: 10 }}
                sharedValues={{ scrollOffset: scroll }}
                ListHeaderComponent={
                  <>
                    {banner}
                    {onlyWaiting ? null : draftList}
                    {onlyWaiting
                      ? list.waiting.map((item) => (
                          <TetWaitingRow
                            key={item.id}
                            item={item}
                            space={
                              item.spaceId === "personal"
                                ? undefined
                                : labeledSpaceName(findSpace(item.spaceId), gt)
                            }
                            onOpen={() => waiting.open(item)}
                          />
                        ))
                      : null}
                    {onlyWaiting && tet.grant === "online" && tet.catalog?.decisionsPartial ? (
                      <Text
                        style={{ color: colors.muted, paddingHorizontal: 16, paddingBottom: 8 }}
                      >
                        {gt`Some tasks may be missing.`}
                      </Text>
                    ) : null}
                  </>
                }
                ListEmptyComponent={
                  hidden === null ||
                  offlineNotice ||
                  (onlyWaiting ? list.waiting.length : saved.length) ? undefined : (
                    <Text style={{ textAlign: "center", padding: 24, color: colors.muted }}>
                      {onlyWaiting ? gt`Nothing is waiting for you.` : gt`No open threads`}
                    </Text>
                  )
                }
                renderItem={({ item }) => {
                  if (item.kind === "gap")
                    return <View style={[styles.gap, { backgroundColor: colors.line }]} />;
                  if (item.kind === "space")
                    return (
                      <SpaceHeading
                        space={item.space}
                        count={item.count}
                        waiting={item.waiting}
                        folded={item.folded}
                        onFold={() => fold(item.space.id)}
                        onOpen={() => openSpace(item.space.id)}
                        onStart={() => startIn(item.space.id)}
                      />
                    );
                  const { row } = item;
                  return (
                    <View>
                      <ListedThread
                        {...rowContext}
                        visible={visible}
                        row={row}
                        time={rowTime(row)}
                        first={item.first}
                        last={item.last}
                        place={item.place}
                        onPress={() => openThread(row.thread)}
                      />
                      {onlyWaiting && !row.masked ? (
                        <ThreadPageRequests thread={row.thread} isPrivate={isPrivate} />
                      ) : null}
                    </View>
                  );
                }}
              />
            )}
          </ThreadSwipeList>
          <ThreadSelectionBar rows={shownRows} rowContext={rowContext} onChange={setSelection} />
        </>
      )}
      {selection.active ? null : (
        <Dock>
          <Pressable
            style={styles.icon}
            accessibilityRole="button"
            accessibilityLabel={gt`Search threads`}
            onPress={() => {
              if (search !== null) {
                field.current?.focus();
                return;
              }
              openSearch();
            }}
          >
            <SymbolView
              name="magnifyingglass"
              size={20}
              tintColor={search === null ? colors.text : colors.accent}
            />
          </Pressable>
          <Pressable
            style={styles.icon}
            accessibilityRole="button"
            accessibilityLabel={gt`Settings`}
            onPress={() => selectTab("settings")}
          >
            <SymbolView name="gearshape" size={20} tintColor={colors.text} />
          </Pressable>
          <Pressable
            style={styles.icon}
            accessibilityRole="button"
            accessibilityLabel={gt`Remote tabs`}
            onPress={() => navigation.navigate("RemoteTabs")}
          >
            <SymbolView name="globe" size={20} tintColor={colors.text} />
          </Pressable>
          <View
            style={{ height: 20, width: 1, marginHorizontal: 2, backgroundColor: colors.rim }}
          />
          <TetButton onPress={() => select({ name: "Tet", params: undefined })} />
          <Pressable
            style={[
              styles.button,
              { flex: 1.45, backgroundColor: colors.night ? "#c9dcff" : colors.accent },
            ]}
            accessibilityRole="button"
            onPress={startNewTask}
          >
            <SymbolView name="plus" size={18} tintColor={colors.night ? "#13284e" : "#fff"} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ color: colors.night ? "#13284e" : "#fff", fontWeight: "600", flexShrink: 1 }}
            >{gt`New thread`}</Text>
          </Pressable>
        </Dock>
      )}
      {waiting.sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  spaces: {
    minWidth: 44,
    maxWidth: 120,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 22,
  },
  heading: { flexDirection: "row", alignItems: "center", paddingLeft: 4, paddingRight: 6 },
  headingName: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 },
  gap: { height: StyleSheet.hairlineWidth, marginHorizontal: 16, marginVertical: 8 },
  spaceLinks: { flexDirection: "row", flexWrap: "wrap", gap: 8, padding: 14, paddingTop: 8 },
  spaceLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 44,
    maxWidth: "100%",
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
  },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  button: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: 44,
    gap: 4,
    borderRadius: 23,
    paddingHorizontal: 5,
  },
});
