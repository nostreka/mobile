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
import { useSelectWorkspaceTab } from "../features/layout/workspace/useSelectWorkspaceTab";
import { useNowMinuteMs } from "../lib/clock";
import { relativeTime } from "../lib/time";
import { steadyNavigationThreadShellsAtom, useThreadListOnScreen } from "../state/threads";
import { isProjectlessDraftKey } from "../state/new-task-draft-key";
import { newTaskComposerDraftsAtom } from "../state/use-composer-drafts";
import { useLaunchingThreads } from "../state/use-pending-new-tasks";
import { Landscape, TRAVEL, useLandscapeColors } from "./Landscape";
import { liveSearchHosts, timeline, visibleHostThreads, type TimelineFilter } from "./shell";
import { TET_CONTACT_KEY } from "./offlineWindow";
import { TetAvatar } from "./TetAvatar";
import { nostrekaTetClient } from "./tetClient";
import { useContactThreads, useOfflineWindow, useReading } from "./useReading";

function TetButton({ onPress }: { onPress: () => void }) {
  const snapshot = useSyncExternalStore(nostrekaTetClient.subscribe, nostrekaTetClient.getSnapshot);
  const colors = useLandscapeColors();
  const name = "Tet";
  const window = useOfflineWindow();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.button}>
      <TetAvatar
        page={
          snapshot.grant === "none" ||
          snapshot.contact.status === "denied" ||
          window.environments.get(TET_CONTACT_KEY)?.expired !== false
            ? null
            : snapshot.contact.page
        }
      />
      <Text style={{ color: colors.text, fontWeight: "600" }}>{name}</Text>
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
  const { bottom, left, right } = useSafeAreaInsets();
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
  const { hosts, state, window, verifiedAt } = useReading();
  const contacts = useContactThreads();
  const available = visibleHostThreads(threads, contacts, state);
  const expired = threads.some((thread) => state(thread.environmentId) === "expired");
  const liveHosts = liveSearchHosts(
    hosts.map((host) => host.environmentId),
    state,
  );
  const partial =
    liveHosts.length < hosts.length ||
    expired ||
    available.some((thread) => state(thread.environmentId) !== "live");
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const fullSearch =
    search?.trim() && filter === "all" && liveHosts.length > 0 && contacts !== null;
  const list = timeline(available, filter, search ?? "", state);
  const labels = { all: gt`All`, questions: gt`Questions`, running: gt`Running` };
  const now = useNowMinuteMs(visible);
  const scroll = useSharedValue(0);
  const positions = useRef({ all: 0, questions: 0, running: 0, search: 0 });
  const section = search === null ? filter : "search";
  const [start, setStart] = useState(0);
  const switchSection = (next: typeof section) => {
    positions.current[section] = Math.max(0, scroll.get());
    const y = positions.current[next];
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
      <Landscape
        scroll={scroll}
        bottom={
          <View style={[styles.filters, { backgroundColor: colors.surface }]}>
            {(["all", "questions", "running"] as const).map((key) => (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: filter === key }}
                style={[styles.filter, filter === key && { backgroundColor: colors.selected }]}
                onPress={() => (search === null ? switchSection(key) : setFilter(key))}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={{
                    color: filter === key ? colors.accent : colors.text,
                    fontSize: 14,
                    fontWeight: "600",
                  }}
                >
                  {labels[key]}
                </Text>
                {key !== "all" ? (
                  <Text
                    style={{
                      fontWeight: "600",
                      color: key === "questions" ? colors.question : colors.accent,
                    }}
                  >
                    {list[key]}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </View>
        }
      >
        {search === null ? (
          <Text
            style={[brandHeading, { color: colors.text, fontSize: 30, letterSpacing: -1 }]}
          >{gt`Threads`}</Text>
        ) : (
          <TextInput
            autoFocus
            accessibilityLabel={gt`Search threads`}
            placeholder={gt`Search threads`}
            placeholderTextColor={colors.muted}
            value={search}
            onChangeText={setSearch}
            style={{ flex: 1, color: colors.text, fontSize: 17 }}
          />
        )}
      </Landscape>
      {fullSearch && search ? (
        <View style={{ flex: 1, paddingTop: TRAVEL }}>
          {partial ? (
            <Text
              style={{ color: colors.muted, padding: 12 }}
            >{gt`Partial results · some computers are offline`}</Text>
          ) : null}
          {renderSearch(search, setSearch)}
        </View>
      ) : (
        <AnimatedLegendList
          renderScrollComponent={NativeScrollView}
          key={section}
          initialScrollOffset={start}
          extraData={{ colors, now, hosts, window }}
          data={list.rows}
          keyExtractor={({ thread }) => JSON.stringify([thread.environmentId, thread.id])}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{ paddingTop: TRAVEL, paddingBottom: 10 }}
          sharedValues={{ scrollOffset: scroll }}
          ListHeaderComponent={
            <>
              {partial && !expired && (search || filter !== "all") ? (
                <Text
                  style={{ color: colors.muted, padding: 12 }}
                >{gt`Partial results · some computers are offline`}</Text>
              ) : null}
              {expired ? (
                <Text
                  style={{ color: colors.muted, padding: 16 }}
                >{gt`Reconnect to refresh cached threads.`}</Text>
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
            </>
          }
          ListEmptyComponent={
            contacts === null || partial || (filter === "all" && saved.length) ? undefined : (
              <Text style={{ textAlign: "center", padding: 24, color: colors.muted }}>
                {filter === "questions"
                  ? gt`No questions`
                  : filter === "running"
                    ? gt`No running threads`
                    : gt`No threads`}
              </Text>
            )
          }
          renderItem={({ item: { thread, date, value } }) => {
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
            return (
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
                <Text style={[styles.time, { color: colors.muted }]}>
                  {relativeTime(date, now, m)}
                </Text>
                <View style={[styles.rail, { backgroundColor: colors.line }]}>
                  <View
                    style={[
                      styles.dot,
                      { backgroundColor: value ? color : colors.line, borderColor: colors.paper },
                    ]}
                  />
                </View>
                <View style={styles.body}>
                  <Text
                    numberOfLines={2}
                    style={{
                      color: colors.text,
                      fontSize: 16,
                      lineHeight: 21,
                      fontWeight: "500",
                      letterSpacing: -0.25,
                    }}
                  >
                    {thread.title}
                  </Text>
                  <View style={styles.meta}>
                    <Text
                      numberOfLines={1}
                      style={{ color: colors.muted, fontSize: 13, flexShrink: 1 }}
                    >
                      {host?.environmentLabel ?? thread.environmentId}
                    </Text>
                    {status ? (
                      <Text style={{ color, fontSize: 13, fontWeight: "600" }}>{status}</Text>
                    ) : null}
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}
      <View
        style={[
          styles.dock,
          {
            backgroundColor: colors.selected,
            marginBottom: Math.max(bottom, 8),
            borderColor: colors.line,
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
        <View style={{ height: 21, width: 1, backgroundColor: colors.line }} />
        <TetButton onPress={() => select({ name: "Tet", params: undefined })} />
        <Pressable
          style={[
            styles.button,
            { flex: 1.55, backgroundColor: colors.night ? "#c9dcff" : colors.accent },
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
    </View>
  );
}

const styles = StyleSheet.create({
  filters: {
    flexDirection: "row",
    marginHorizontal: 12,
    padding: 3,
    borderRadius: 24,
    marginBottom: 6,
  },
  filter: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: 40,
    gap: 5,
    borderRadius: 21,
  },
  row: { flexDirection: "row", paddingHorizontal: 14, gap: 12 },
  time: {
    width: 54,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
    fontSize: 12,
    paddingTop: 14,
  },
  rail: { width: 1, alignItems: "center" },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, marginTop: 16 },
  body: { flex: 1, paddingVertical: 10, gap: 4 },
  meta: { flexDirection: "row", alignItems: "center", gap: 9, flexWrap: "wrap" },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 10,
    padding: 5,
    borderRadius: 30,
    borderWidth: StyleSheet.hairlineWidth,
  },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  button: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: 46,
    gap: 4,
    borderRadius: 23,
    paddingHorizontal: 5,
  },
});
