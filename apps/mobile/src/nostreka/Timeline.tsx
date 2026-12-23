import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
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
import { relativeTime } from "../lib/time";
import { appAtomRegistry } from "../state/atom-registry";
import {
  steadyNavigationThreadShellsAtom,
  tetHelperRequestAtom,
  useThreadListOnScreen,
} from "../state/threads";
import { isProjectlessDraftKey } from "../state/new-task-draft-key";
import { newTaskComposerDraftsAtom } from "../state/use-composer-drafts";
import { useLaunchingThreads } from "../state/use-pending-new-tasks";
import { TimelineLandscape, TRAVEL, useLandscapeColors } from "./Landscape";
import { timelineOfflineNotice, timeline, visibleHostThreads, type TimelineFilter } from "./shell";
import { TetAvatar } from "./TetAvatar";
import { TetDecision } from "./TetDecision";
import { TetWaitingRow } from "./TetWaiting";
import { nostrekaTetClient, tetWaiting, type TetWaitingItem } from "./tetClient";
import {
  OFFLINE_SHOW_DELAY_MS,
  useHiddenTetThreads,
  useReading,
  useThreadSpaces,
} from "./useReading";
import { HistorySearch, SearchTabs, type SearchScope } from "./TetHistory";
import { FilesLink } from "./SpaceFiles.tsx";
import { ProjectLink } from "./TetProject";
import { Menu } from "../components/ui/Menu";
import { useNavigation } from "@react-navigation/native";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { useThreadListActions } from "../features/home/useThreadListActions";
import { openSettings } from "../features/settings/settings-navigation";
import { ThreadMenu } from "./ThreadMenu";

function TetButton({ onPress }: { onPress: () => void }) {
  const snapshot = useSyncExternalStore(nostrekaTetClient.subscribe, nostrekaTetClient.getSnapshot);
  const colors = useLandscapeColors();
  const name = "Tet";
  const gt = useGT();
  const now = useNowMinuteMs(true);
  // Tasks and requests from private Spaces are not in the conversation this opens.
  const waiting = tetWaiting(snapshot, now).filter(
    (item) => item.kind !== "decision" && !(item.kind === "action" && item.masked),
  ).length;
  const presence = snapshot.grant === "online" ? snapshot.catalog?.contactPresence : undefined;
  const down = snapshot.grant === "offline";
  const offline = useDelayedStatus("tet", down || null, OFFLINE_SHOW_DELAY_MS) === true && down;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={waiting ? gt`Tet, waiting for you: ${{ count: waiting }}` : name}
      onPress={onPress}
      style={styles.button}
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

export function Timeline({
  sidebar = false,
  renderSearch,
}: {
  sidebar?: boolean;
  renderSearch: (query: string, onChange: (query: string) => void) => ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const { top, bottom, left, right } = useSafeAreaInsets();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const select = useSelectWorkspaceDetail();
  const selectTab = useSelectWorkspaceTab();
  const homeVisible = useHomeRouteVisible();
  const visible = sidebar || homeVisible;
  const [search, setSearch] = useState<string | null>(null);
  useThreadListOnScreen(visible && !search);
  const threads = useLaunchingThreads(
    useAtomValueWhileVisible(steadyNavigationThreadShellsAtom, visible),
  );
  const { hosts, state, shownState, window, verifiedAt } = useReading();
  const hidden = useHiddenTetThreads();
  const available = visibleHostThreads(threads, hidden, state);
  const offlineNotice =
    timelineOfflineNotice(hosts, shownState, m) ??
    (threads.some((thread) => shownState(thread.environmentId) !== "live")
      ? gt`Reconnect to refresh cached threads.`
      : null);
  const banner = offlineNotice ? (
    <Text style={{ color: colors.muted, padding: 16 }}>{offlineNotice}</Text>
  ) : null;
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const [scope, setScope] = useState<SearchScope>("threads");
  const fullSearch =
    search?.trim() && hosts.some((host) => state(host.environmentId) === "live") && hidden !== null;
  const { spaces, spaceOf, isPrivate } = useThreadSpaces();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  // A Space that was archived or removed since stops filtering.
  const spaceIds = chosen.filter((id) => spaces.some((space) => space.id === id));
  const onlySpace =
    spaces.length === 1
      ? spaces[0]
      : spaceIds.length === 1
        ? spaces.find((space) => space.id === spaceIds[0])
        : undefined;
  const inSpaces = spaceIds.length
    ? available.filter((thread) =>
        spaceIds.includes(spaceOf(thread.environmentId, thread.id)?.id ?? "personal"),
      )
    : available;
  const tet = useSyncExternalStore(nostrekaTetClient.subscribe, nostrekaTetClient.getSnapshot);
  const now = useNowMinuteMs(visible);
  const list = timeline(
    inSpaces,
    search === null ? filter : "all",
    search ?? "",
    shownState,
    isPrivate,
    tetWaiting(tet, now).filter((item) => !spaceIds.length || spaceIds.includes(item.spaceId)),
  );
  const [decision, setDecision] = useState<{ spaceId: string; issue: string } | null>(null);
  const openWaiting = (item: TetWaitingItem) => {
    if (item.kind === "decision") {
      setDecision(item);
      return;
    }
    if (item.kind === "helper") appAtomRegistry.set(tetHelperRequestAtom, { thread: item.thread });
    select({ name: "Tet", params: undefined });
  };
  const navigation = useNavigation();
  const actions = useThreadListActions();
  const labels = { all: gt`All`, questions: gt`Questions`, running: gt`Running` };
  const marks = {
    pinned: gt({ context: "thread state" })`Pinned`,
    snoozed: gt({ context: "thread state" })`Snoozed`,
    settled: gt({ context: "thread state" })`Settled`,
  };
  const formatTime = useMessageTimeFormatter();
  const locale = useFormattingLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" });
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  const scroll = useSharedValue(0);
  const positions = useRef({ all: 0, questions: 0, running: 0, search: 0 });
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
  const saved = Object.entries(drafts).filter(
    ([key, draft]) =>
      (draft.project?.projectId === null || isProjectlessDraftKey(key)) &&
      (draft.text.trim() || draft.attachments.length) &&
      draft.text.toLocaleLowerCase().includes(search?.toLocaleLowerCase() ?? ""),
  );
  return (
    <View
      style={{ flex: 1, backgroundColor: colors.paper, paddingLeft: left, paddingRight: right }}
    >
      {search === null ? (
        <TimelineLandscape
          scroll={scroll}
          title={
            <Text
              style={[
                brandHeading,
                {
                  color: colors.night ? colors.text : "#102448",
                  fontSize: 34,
                  lineHeight: 39,
                  letterSpacing: -1.77,
                },
              ]}
            >{gt`Threads`}</Text>
          }
          action={
            <View style={{ flexDirection: "row", gap: 8 }}>
              {spaces.length > 1 ? (
                <Menu
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={
                    spaceIds.length
                      ? gt`Filter by Space, ${{ count: spaceIds.length }} selected`
                      : gt`Filter by Space`
                  }
                  actions={[
                    {
                      id: "",
                      title: gt`All Spaces`,
                      state: spaceIds.length ? ("off" as const) : ("on" as const),
                    },
                    ...spaces.map((space) => ({
                      id: space.id,
                      title: space.name ?? space.id,
                      state: spaceIds.includes(space.id) ? ("on" as const) : ("off" as const),
                    })),
                  ]}
                  onPressAction={({ nativeEvent: { event } }) =>
                    setChosen(
                      !event
                        ? []
                        : spaceIds.includes(event)
                          ? spaceIds.filter((id) => id !== event)
                          : [...spaceIds, event],
                    )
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
            {(["all", "running", "questions"] as const).map((key) => (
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
        <View style={{ paddingTop: top, paddingHorizontal: 15, paddingBottom: 6 }}>
          <TextInput
            autoFocus
            accessibilityLabel={scope === "threads" ? gt`Search threads` : gt`Search history`}
            placeholder={scope === "threads" ? gt`Search threads` : gt`Search history`}
            placeholderTextColor={colors.muted}
            value={search}
            onChangeText={setSearch}
            style={{
              height: 46,
              borderRadius: 23,
              paddingHorizontal: 15,
              borderWidth: 1,
              borderColor: colors.rim,
              color: colors.text,
              fontSize: 17,
            }}
          />
        </View>
      )}
      {search !== null && <SearchTabs scope={scope} onChange={setScope} />}
      {search !== null && scope !== "threads" ? (
        <HistorySearch scope={scope} query={search.trim()} />
      ) : fullSearch && search ? (
        <View style={{ flex: 1 }}>
          {banner}
          {renderSearch(search, setSearch)}
        </View>
      ) : (
        <AnimatedLegendList
          renderScrollComponent={NativeScrollView}
          key={section}
          initialScrollOffset={start}
          extraData={{ colors, now, hosts, window, spaceOf }}
          data={list.rows}
          keyExtractor={({ thread }) => JSON.stringify([thread.environmentId, thread.id])}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{ paddingTop: search === null ? TRAVEL : 0, paddingBottom: 10 }}
          sharedValues={{ scrollOffset: scroll }}
          ListHeaderComponent={
            <>
              {banner}
              {onlySpace && search === null ? (
                <View style={{ flexDirection: "row", justifyContent: "center", gap: 16 }}>
                  {onlySpace.kataProject ? <ProjectLink spaceId={onlySpace.id} /> : null}
                  <FilesLink spaceId={onlySpace.id} />
                </View>
              ) : null}
              {filter === "all"
                ? saved.map(([key, draft]) => (
                    <Pressable
                      key={key}
                      style={{ padding: 14 }}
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
                        {draft.text || draft.attachments[0]?.name}
                      </Text>
                    </Pressable>
                  ))
                : null}
              {section === "questions" ? (
                <>
                  {list.waiting.map((item) => (
                    <TetWaitingRow
                      key={item.id}
                      item={item}
                      space={
                        item.spaceId === "personal"
                          ? undefined
                          : spaces.find((space) => space.id === item.spaceId)?.name
                      }
                      onOpen={() => openWaiting(item)}
                    />
                  ))}
                  {tet.grant === "online" && tet.catalog?.decisionsPartial ? (
                    <Text style={{ color: colors.muted, paddingHorizontal: 16, paddingBottom: 8 }}>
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
            (filter === "all" && saved.length) ||
            (section === "questions" && list.waiting.length) ? undefined : (
              <Text style={{ textAlign: "center", padding: 24, color: colors.muted }}>
                {filter === "questions"
                  ? gt`No questions`
                  : filter === "running"
                    ? gt`No running threads`
                    : gt`No threads`}
              </Text>
            )
          }
          renderItem={({ item: { thread, date, time, value, masked }, index }) => {
            const space = spaceOf(thread.environmentId, thread.id);
            const day = new Date(time);
            const dateKey = day.toDateString();
            const first =
              index === 0 || new Date(list.rows[index - 1]!.time).toDateString() !== dateKey;
            const last =
              index === list.rows.length - 1 ||
              new Date(list.rows[index + 1]!.time).toDateString() !== dateKey;
            const active = value === "questions" || value === "running";
            const dot =
              value === "questions"
                ? colors.night
                  ? colors.question
                  : "#cd6417"
                : value === "running"
                  ? colors.accent
                  : null;
            const host = hosts.find((host) => host.environmentId === thread.environmentId);
            const verified = verifiedAt(thread.environmentId);
            const color =
              value === "questions"
                ? colors.question
                : value === "failed"
                  ? colors.danger
                  : value === "offline"
                    ? colors.muted
                    : colors.accent;
            const status =
              value === "questions"
                ? thread.hasPendingApprovals
                  ? gt`Approval`
                  : gt`Question`
                : value === "pending"
                  ? gt`Waiting to send`
                  : value === "running"
                    ? labels.running
                    : value === "failed"
                      ? gt`Failed`
                      : value === "unread"
                        ? gt`Unread`
                        : value === "offline" && verified
                          ? gt`Offline · saved ${{ time: relativeTime(new Date(verified).toISOString(), now, m) }}`
                          : value === "offline"
                            ? gt`Offline`
                            : null;
            const row = (
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.row,
                  pressed && { backgroundColor: colors.surface },
                ]}
                onPress={() =>
                  select({
                    name: "Thread",
                    params: { environmentId: thread.environmentId, threadId: thread.id },
                  })
                }
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={[styles.time, { color: colors.night ? "#c0cde8" : colors.muted }]}
                >
                  {formatTime(date, time)}
                </Text>
                <View style={styles.rail}>
                  {!last ? (
                    <View
                      style={{
                        position: "absolute",
                        top: 18,
                        bottom: -18,
                        width: 1,
                        backgroundColor: colors.night ? "#39496c" : "#c3d0ea",
                      }}
                    />
                  ) : null}
                  <View
                    style={[
                      styles.dot,
                      {
                        backgroundColor:
                          dot ?? (value ? color : colors.night ? "#697c9f" : "#8da2c9"),
                        borderColor: !active
                          ? colors.paper
                          : value === "questions"
                            ? colors.night
                              ? "#533b42"
                              : "#ffe4c5"
                            : colors.night
                              ? "#283e68"
                              : "#dce8ff",
                      },
                      active && { width: 15, height: 15, marginTop: 11 },
                    ]}
                  />
                </View>
                <View style={styles.body}>
                  <Text
                    numberOfLines={2}
                    style={{
                      color: colors.text,
                      fontSize: 15,
                      lineHeight: 20,
                      fontWeight: value === "questions" ? "600" : "500",
                      letterSpacing: -0.3,
                    }}
                  >
                    {masked ? gt`Private thread` : thread.title}
                  </Text>
                  <View style={styles.meta}>
                    <Text
                      numberOfLines={1}
                      style={{ color: colors.muted, fontSize: 12, lineHeight: 15, flexShrink: 1 }}
                    >
                      {[
                        ...(thread.pinnedAt ? [marks.pinned] : []),
                        ...(effectiveSnoozed(thread, { now: new Date(now).toISOString() })
                          ? [marks.snoozed]
                          : thread.settledOverride === "settled"
                            ? [marks.settled]
                            : []),
                        host?.environmentLabel ?? thread.environmentId,
                        ...(space && space.id !== "personal" && !masked ? [space.name] : []),
                      ].join(" · ")}
                    </Text>
                    {status ? (
                      <>
                        <Text style={{ color: colors.muted }}>·</Text>
                        <Text
                          style={{
                            color,
                            fontSize: 12,
                            lineHeight: 15,
                            fontWeight: "500",
                            flexShrink: 1,
                          }}
                        >
                          {status}
                        </Text>
                      </>
                    ) : null}
                  </View>
                </View>
              </Pressable>
            );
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
                {thread.pendingSend ? (
                  row
                ) : (
                  <ThreadMenu
                    thread={thread}
                    live={state(thread.environmentId) === "live"}
                    actions={actions}
                    spaces={spaces}
                    spaceId={space?.id}
                    masked={masked}
                  >
                    {row}
                  </ThreadMenu>
                )}
              </View>
            );
          }}
        />
      )}
      <View
        style={[
          styles.dock,
          {
            backgroundColor: colors.quiet,
            experimental_backgroundImage: colors.night
              ? "linear-gradient(150deg, #2c3c62, #1c294b)"
              : undefined,
            boxShadow: colors.night ? "0 7px 23px #060e274d" : "0 4px 16px #2c436e18",
            marginBottom: Math.max(bottom, 8),
            borderColor: colors.night ? "#ffffff24" : "#dfe5f3",
          },
        ]}
      >
        <Pressable
          style={styles.icon}
          accessibilityRole="button"
          accessibilityLabel={search === null ? gt`Search threads` : gt`Close search`}
          onPress={() => {
            switchSection(search === null ? "search" : filter);
            setSearch(search === null ? "" : null);
          }}
        >
          <SymbolView
            name={search === null ? "magnifyingglass" : "xmark"}
            size={20}
            tintColor={colors.text}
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
        <View style={{ height: 20, width: 1, marginHorizontal: 2, backgroundColor: colors.rim }} />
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
      </View>
      {decision ? <TetDecision {...decision} onClose={() => setDecision(null)} /> : null}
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
  filter: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: 36,
    gap: 5,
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
  row: { flexDirection: "row", paddingLeft: 12, paddingRight: 14 },
  time: {
    width: 36,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
    fontSize: 11.5,
    lineHeight: 20,
    paddingTop: 8,
  },
  rail: { width: 24, alignItems: "center" },
  dot: { width: 12, height: 12, borderRadius: 8, borderWidth: 3, marginTop: 12 },
  body: { flex: 1, paddingTop: 8, paddingBottom: 9, gap: 4 },
  meta: { flexDirection: "row", alignItems: "center", gap: 6 },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 11,
    marginTop: 3,
    padding: 6,
    borderRadius: 32,
    borderWidth: StyleSheet.hairlineWidth,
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
