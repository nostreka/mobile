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
import { workspaceHasColumns } from "../features/layout/workspace/workspace-selection-store";
import { useSelectWorkspaceTab } from "../features/layout/workspace/useSelectWorkspaceTab";
import { useNowMinuteMs } from "../lib/clock";
import { useDelayedStatus } from "../lib/useDelayedStatus";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import * as Dialog from "../components/ui/Dialog";
import { useActiveNewTask } from "../state/active-new-task";
import { useSidebarRowThreadKey } from "../features/threads/useSidebarRowThreadKey";
import { steadyNavigationThreadShellsAtom, useThreadListOnScreen } from "../state/threads";
import { clearComposerDraft, newTaskComposerDraftsAtom } from "../state/use-composer-drafts";
import { useLaunchingThreads } from "../state/use-pending-new-tasks";
import { TimelineLandscape, TRAVEL, useLandscapeColors } from "./Landscape";
import {
  draftRows,
  timelineOfflineNotice,
  timeline,
  visibleHostThreads,
  type TimelineFilter,
} from "./shell";
import { TetAvatar } from "./TetAvatar";
import { SpaceProjectsSheet } from "./TetProject";
import { ThreadPageRequests } from "./PageRequests";
import { TetWaitingRow, useOpenWaiting } from "./TetWaiting";
import { labeledSpaceName } from "../i18n/spaceName";
import { nostrekaTetClient, tetWaiting } from "./tetClient";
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
import type { ThreadRowContext } from "./ThreadRow";
import { ALL_SPACES } from "./spaceActivity";
import { WaitingBadge } from "./SpaceLists";
import { ListedThread } from "./SpaceThread";
import { useWaiting } from "./useWaiting";
import { ThreadSwipeList } from "./ThreadSwipe";
import { useDraftedThreads } from "./threadDrafts";
import { Menu } from "../components/ui/Menu";
import { useNavigation } from "@react-navigation/native";
import { useThreadListActions } from "../features/home/useThreadListActions";
import { openSettings } from "../features/settings/settings-navigation";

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
  const down = snapshot.grant === "offline";
  const offline = useDelayedStatus("tet", down || null, OFFLINE_SHOW_DELAY_MS) === true && down;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={waiting ? gt`Tet, waiting for you: ${{ count: waiting }}` : name}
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
    </Pressable>
  );
}

const FILTER_MAX_SCALE = 1.25;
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

function SpaceLink({
  icon,
  label,
  onPress,
}: {
  icon: "square.grid.2x2" | "folder" | "doc.text";
  label: string;
  onPress: () => void;
}) {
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
      <SymbolView name={icon} size={16} tintColor={colors.accent} />
      <Text style={{ color: colors.text, fontWeight: "500", flexShrink: 1 }}>{label}</Text>
    </Pressable>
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
    useAtomValueWhileVisible(steadyNavigationThreadShellsAtom, visible),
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
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const [scope, setScope] = useState<SearchScope>("threads");
  const { spaces, archivedSpaces, projects, findSpace, owningSpaceOf, spaceOf, isPrivate } =
    useThreadSpaces();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  // Widens one search; the list keeps its filter.
  const [everywhere, setEverywhere] = useState(false);
  // A Space that was archived or removed since stops filtering.
  const spaceIds = chosen.filter((id) => spaces.some((space) => space.id === id));
  const searchSpaces = everywhere ? [] : spaceIds;
  const spaceNames = (ids: readonly string[]) =>
    ids.map((id) => spaces.find((space) => space.id === id)?.name ?? id).join(", ");
  const onlySpace =
    spaces.length === 1
      ? spaces[0]
      : spaceIds.length === 1
        ? spaces.find((space) => space.id === spaceIds[0])
        : undefined;
  const listSpaces = search === null ? spaceIds : searchSpaces;
  const inSpaces = listSpaces.length
    ? available.filter((thread) => {
        const space = spaceOf(thread.environmentId, thread.id);
        return space && listSpaces.includes(space.id);
      })
    : available;
  const tet = useSyncExternalStore(nostrekaTetClient.subscribe, nostrekaTetClient.getSnapshot);
  const list = timeline(
    inSpaces,
    search === null ? filter : "all",
    shownState,
    isPrivate,
    tetWaiting(tet, now).filter(
      (item) => !spaceIds.length || spaceIds.includes(owningSpaceOf(item.spaceId)),
    ),
  );
  const navigation = useNavigation();
  const waiting = useOpenWaiting(select);
  const [showingProjects, setShowingProjects] = useState(false);
  const actions = useThreadListActions();
  const labels = {
    all: gt`All`,
    new: gt({ context: "filter: threads with an unread result" })`New`,
    running: gt({ context: "thread row state" })`Working`,
    questions: gt`Questions`,
  };
  const { fontScale } = useWindowDimensions();
  const filterScale = Math.min(fontScale, FILTER_MAX_SCALE);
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
  const formatTime = useMessageTimeFormatter();
  const locale = useFormattingLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" });
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  const scroll = useSharedValue(0);
  const positions = useRef({ all: 0, new: 0, questions: 0, running: 0, search: 0 });
  const section = search === null ? filter : "search";
  const [start, setStart] = useState(0);
  const switchSection = (next: typeof section) => {
    positions.current[section] = Math.max(0, scroll.get());
    const y = next === "search" ? 0 : positions.current[next];
    setStart(y);
    scroll.set(y);
    if (next !== "search") setFilter(next);
  };
  const drafts = useAtomValue(newTaskComposerDraftsAtom);
  const saved = draftRows(drafts, query, listSpaces, findSpace, owningSpaceOf);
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
    ? [...spaces, ...archivedSpaces].filter((space) =>
        (space.name ?? space.id).toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      )
    : [];
  const openSpace = (spaceId: string) => navigation.navigate("Space", { spaceId });
  const openFiles = (spaceId: string) => navigation.navigate("SpaceFiles", { spaceId });
  const openProject = (spaceId: string) => navigation.navigate("TetProject", { spaceId });
  const withProject = spaces.filter((space) => space.kataProject);
  const spaceMenu: AppBarMenuItem[] = [
    {
      id: "all",
      title: gt`All Spaces`,
      selected: !spaceIds.length,
      onPress: () => setChosen([]),
    },
    ...spaces.map((space) => ({
      id: `filter:${space.id}`,
      title: space.name ?? space.id,
      selected: spaceIds.includes(space.id),
      onPress: () =>
        setChosen(
          spaceIds.includes(space.id)
            ? spaceIds.filter((id) => id !== space.id)
            : [...spaceIds, space.id],
        ),
    })),
    {
      id: "open",
      title: gt`Open a Space`,
      icon: "square.grid.2x2",
      items: [{ id: ALL_SPACES, name: gt({ context: "every Space at once" })`All` }, ...spaces].map(
        (space) => ({
          id: `open:${space.id}`,
          title: space.name ?? space.id,
          onPress: () => openSpace(space.id),
        }),
      ),
    },
    {
      id: "files",
      title: gt`Files`,
      icon: "folder",
      items: spaces.map((space) => ({
        id: `files:${space.id}`,
        title: space.name ?? space.id,
        onPress: () => openFiles(space.id),
      })),
    },
    ...(projects.length
      ? [
          {
            id: "projects",
            title: gt({ context: "projects inside a Space" })`Projects`,
            icon: "doc.text",
            onPress: () => setShowingProjects(true),
          },
        ]
      : withProject.length
        ? [
            {
              id: "project",
              title: gt`Tasks and documents`,
              icon: "doc.text",
              items: withProject.map((space) => ({
                id: `project:${space.id}`,
                title: space.name ?? space.id,
                onPress: () => openProject(space.id),
              })),
            },
          ]
        : []),
    ...(archivedSpaces.length
      ? [
          {
            id: "archived",
            title: gt`Archived Spaces`,
            icon: "archivebox",
            items: archivedSpaces.map((space) => ({
              id: `archived:${space.id}`,
              title: space.name ?? space.id,
              onPress: () => openSpace(space.id),
            })),
          },
        ]
      : []),
  ];
  const closeSearch = () => {
    setSearch(null);
    setEverywhere(false);
    switchSection(filter);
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
              {spaces.length > 1 || archivedSpaces.length ? (
                <Menu
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={
                    spaceIds.length
                      ? gt`Filter by Space, ${{ count: spaceIds.length }} selected`
                      : gt`Filter by Space`
                  }
                  actions={menuActionsFromAppBarItems(spaceMenu)}
                  onPressAction={({ nativeEvent: { event } }) =>
                    findAppBarMenuItem(spaceMenu, event)?.onPress()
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
                      tintColor={spaceIds.length ? colors.accent : colors.text}
                    />
                    {spaceIds.length ? (
                      <Text
                        numberOfLines={1}
                        style={{
                          color: colors.accent,
                          fontSize: 13,
                          fontWeight: "600",
                          flexShrink: 1,
                        }}
                      >
                        {spaceIds.length === 1
                          ? spaces.find((space) => space.id === spaceIds[0])?.name
                          : spaceIds.length}
                      </Text>
                    ) : null}
                  </View>
                </Menu>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Archived threads`}
                onPress={() => {
                  // Beside a list the page needs Settings under it; alone, Back returns to the threads.
                  if (workspaceHasColumns()) openSettings(navigation, "SettingsArchive");
                  else navigation.navigate("SettingsArchive");
                }}
                style={[
                  styles.spaces,
                  { backgroundColor: colors.night ? "#233153ee" : "#e2ebfce8" },
                ]}
              >
                <SymbolView name="archivebox" size={16} tintColor={colors.text} />
              </Pressable>
            </View>
          }
        >
          <View
            style={[
              styles.filters,
              {
                backgroundColor: colors.night ? "#233153ee" : "#e2ebfce8",
                borderColor: colors.night ? "#6375a167" : "#ffffff99",
              },
            ]}
          >
            {(["all", "new", "running", "questions"] as const).map((key) => (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: filter === key }}
                hitSlop={{ top: 4, bottom: 4 }}
                style={[
                  styles.filter,
                  filter === key && {
                    backgroundColor: colors.night ? "#edf2ff" : "#fff",
                    boxShadow: "0 1px 5px #1a356914",
                  },
                ]}
                onPress={() => switchSection(key)}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={12 / (13 * filterScale)}
                  maxFontSizeMultiplier={FILTER_MAX_SCALE}
                  style={{
                    color:
                      filter === key
                        ? colors.night
                          ? "#142344"
                          : "#1b50c6"
                        : colors.night
                          ? "#d9e3ff"
                          : "#344866",
                    fontSize: 13,
                    fontWeight: filter === key ? "600" : "500",
                    letterSpacing: -0.28,
                    flexShrink: 1,
                  }}
                >
                  {labels[key]}
                </Text>
                {key !== "all" && list[key] > 0 ? (
                  <Text
                    maxFontSizeMultiplier={FILTER_MAX_SCALE}
                    style={{
                      fontWeight: "600",
                      fontSize: 13,
                      color:
                        filter === key
                          ? colors.night
                            ? "#2c4a86"
                            : "#1b50c6"
                          : key === "questions"
                            ? colors.question
                            : colors.accent,
                    }}
                  >
                    {list[key]}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </View>
        </TimelineLandscape>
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
                      icon="square.grid.2x2"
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
      ) : (
        <>
          <ThreadSwipeList key={section} visible={visible}>
            {(scrollHandlers) => (
              <AnimatedLegendList
                {...scrollHandlers}
                renderScrollComponent={NativeScrollView}
                initialScrollOffset={start}
                extraData={rowContext}
                data={list.rows}
                keyExtractor={({ thread }) => JSON.stringify([thread.environmentId, thread.id])}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                contentInsetAdjustmentBehavior="never"
                contentContainerStyle={{
                  paddingTop: search === null ? TRAVEL : 0,
                  paddingBottom: 10,
                }}
                sharedValues={{ scrollOffset: scroll }}
                ListHeaderComponent={
                  <>
                    {banner}
                    {onlySpace && search === null ? (
                      <View style={styles.spaceLinks}>
                        <SpaceLink
                          icon="square.grid.2x2"
                          label={gt`Open ${{ space: onlySpace.name ?? onlySpace.id }}`}
                          onPress={() => openSpace(onlySpace.id)}
                        />
                        <SpaceLink
                          icon="folder"
                          label={gt`Files`}
                          onPress={() => openFiles(onlySpace.id)}
                        />
                        {onlySpace.kataProject ? (
                          <SpaceLink
                            icon="doc.text"
                            label={gt`Tasks and documents`}
                            onPress={() => openProject(onlySpace.id)}
                          />
                        ) : null}
                      </View>
                    ) : null}
                    {section === "all" || section === "search" ? draftList : null}
                    {section === "questions" ? (
                      <>
                        {list.waiting.map((item) => (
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
                        ))}
                        {tet.grant === "online" && tet.catalog?.decisionsPartial ? (
                          <Text
                            style={{ color: colors.muted, paddingHorizontal: 16, paddingBottom: 8 }}
                          >
                            {gt`Some tasks may be missing.`}
                          </Text>
                        ) : null}
                      </>
                    ) : null}
                  </>
                }
                ListEmptyComponent={
                  hidden === null ||
                  offlineNotice ||
                  ((section === "all" || section === "search") && saved.length) ||
                  (section === "questions" && list.waiting.length) ? undefined : (
                    <Text style={{ textAlign: "center", padding: 24, color: colors.muted }}>
                      {section === "questions"
                        ? gt`No questions`
                        : section === "running"
                          ? gt`No threads working`
                          : section === "new"
                            ? gt`Nothing new`
                            : gt`No threads`}
                    </Text>
                  )
                }
                renderItem={({ item, index }) => {
                  const { time } = item;
                  const day = new Date(time);
                  const dateKey = day.toDateString();
                  const first =
                    index === 0 || new Date(list.rows[index - 1]!.time).toDateString() !== dateKey;
                  const last =
                    index === list.rows.length - 1 ||
                    new Date(list.rows[index + 1]!.time).toDateString() !== dateKey;
                  return (
                    <View>
                      {first && Number.isFinite(time) ? (
                        <View style={[styles.day, index > 0 && { paddingTop: 13 }]}>
                          <Text style={{ color: colors.muted, fontSize: 12, fontWeight: "500" }}>
                            {dateKey === today.toDateString()
                              ? gt`Today`
                              : dateKey === yesterday.toDateString()
                                ? gt`Yesterday`
                                : day.getFullYear() === today.getFullYear()
                                  ? dateFormat.format(time)
                                  : day.toLocaleDateString(locale)}
                          </Text>
                          <View
                            style={{
                              height: StyleSheet.hairlineWidth,
                              backgroundColor: colors.line,
                              flex: 1,
                            }}
                          />
                        </View>
                      ) : null}
                      <ListedThread
                        {...rowContext}
                        visible={visible}
                        row={item}
                        time={formatTime(item.date, time)}
                        first={first}
                        last={last}
                        onPress={() => openThread(item.thread)}
                      />
                      {section === "questions" && !item.masked ? (
                        <ThreadPageRequests thread={item.thread} isPrivate={isPrivate} />
                      ) : null}
                    </View>
                  );
                }}
              />
            )}
          </ThreadSwipeList>
          <ThreadSelectionBar rows={list.rows} rowContext={rowContext} onChange={setSelection} />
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
              switchSection("search");
              setSearch("");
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
      {showingProjects ? <SpaceProjectsSheet onClose={() => setShowingProjects(false)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  filters: {
    flexDirection: "row",
    marginHorizontal: 13,
    paddingHorizontal: 3,
    paddingVertical: 4,
    borderRadius: 24,
    borderWidth: 1,
  },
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
  // Each takes the room its words need, so four fit a narrow phone.
  filter: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    paddingHorizontal: 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 36,
    gap: 4,
    borderRadius: 21,
  },
  day: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 5,
  },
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
