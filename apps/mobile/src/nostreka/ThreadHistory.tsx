import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { scopeThreadShell, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useArchivedThreadSnapshots } from "../features/archive/useArchivedThreadSnapshots";
import { useArchivedThreadListActions } from "../features/home/useThreadListActions";
import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { useLandscapeColors } from "./Landscape";
import { timelineRow, visibleHostThreads } from "./shell";
import { ListedThread } from "./SpaceThread";
import { Action } from "./TetControls";
import type { ThreadRowContext } from "./ThreadRow";
import { ThreadSelectionBar } from "./ThreadSelectionBar";
import { ThreadSwipeList } from "./ThreadSwipe";
import { useHiddenTetThreads, useReading, useThreadSpaces } from "./useReading";

const PAGE = 40;

/** Archived threads of the connected computers, which only search shows. */
export function useArchivedThreads() {
  const { hosts, state } = useReading();
  const hidden = useHiddenTetThreads();
  const archive = useArchivedThreadSnapshots(
    hosts.map((host) => host.environmentId).filter((id) => state(id) === "live"),
  );
  const { unarchiveThread } = useArchivedThreadListActions(archive.refresh);
  const threads = visibleHostThreads(
    archive.snapshots.flatMap(({ environmentId, snapshot }) =>
      snapshot.threads.flatMap((thread) =>
        thread.archivedAt === null ? [] : [scopeThreadShell(environmentId, thread)],
      ),
    ),
    hidden,
    state,
  );
  return { threads, unarchiveThread };
}

/** What search lists before anything is typed: every thread by last message, also settled and archived ones. */
export function ThreadHistory({
  threads,
  spaceIds,
  visible,
  rowContext,
  header,
  hasHeader,
  onOpen,
  onSelectionChange,
}: {
  threads: readonly EnvironmentThreadShell[];
  /** Limits the list to these Spaces; empty means all. */
  spaceIds: readonly string[];
  visible: boolean;
  rowContext: ThreadRowContext;
  header: ReactNode;
  /** The header shows drafts or says why threads are missing. */
  hasHeader: boolean;
  onOpen: (thread: EnvironmentThreadShell) => void;
  onSelectionChange: ComponentProps<typeof ThreadSelectionBar>["onChange"];
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const hidden = useHiddenTetThreads();
  const { isPrivate } = useThreadSpaces();
  const { hosts, shownState, spaceOf, now } = rowContext;
  const hostIds = hosts.map((host) => host.environmentId);
  const hostKey = JSON.stringify(hostIds);
  const scopes = useMemo(
    () =>
      (JSON.parse(hostKey) as typeof hostIds).map((environmentId) => ({
        environmentId,
        projectIds: null,
      })),
    [hostKey],
  );
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const older = useOlderSettledShelf({ scopes, expanded: visible, visibleCount });
  const { threads: archived, unarchiveThread } = useArchivedThreads();
  // Pages come in the order in which threads were settled. A thread older than the last page waits
  // for the next one, so nothing appears above what the person has already scrolled past.
  const from = older.frontier === null ? -Infinity : Date.parse(older.frontier.settledAt);
  const rows = [...threads, ...archived]
    .filter((thread) => {
      if (!spaceIds.length) return true;
      const space = spaceOf(thread.environmentId, thread.id);
      return space && spaceIds.includes(space.parentId ?? space.id);
    })
    .map((thread) => timelineRow(thread, shownState, isPrivate))
    .filter((row) => !(row.time < from))
    .sort((a, b) => b.time - a.time);
  const failed = useOlderSettledShelfGrowth(
    older,
    rows.map((row) => row.thread),
  );
  const loading = !failed && older.frontier !== null;
  const context = { ...rowContext, onUnarchive: unarchiveThread };

  const formatTime = useMessageTimeFormatter();
  const locale = useFormattingLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" });
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  const dayOf = (index: number) => {
    const row = rows[index];
    return row && new Date(row.time).toDateString();
  };
  return (
    <>
      <ThreadSwipeList visible={visible}>
        {(scrollHandlers) => (
          <AnimatedLegendList
            {...scrollHandlers}
            renderScrollComponent={NativeScrollView}
            extraData={context}
            data={rows}
            keyExtractor={({ thread }) => JSON.stringify([thread.environmentId, thread.id])}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentInsetAdjustmentBehavior="never"
            contentContainerStyle={{ paddingBottom: 10 }}
            onEndReachedThreshold={1}
            onEndReached={() => {
              if (loading) setVisibleCount(rows.length + PAGE);
            }}
            ListHeaderComponent={<>{header}</>}
            ListFooterComponent={
              failed ? (
                <View style={{ alignItems: "center", padding: 16 }}>
                  <Text style={{ color: colors.muted }}>{gt`Could not load older threads.`}</Text>
                  <Action label={gt`Try again`} onPress={older.retry} />
                </View>
              ) : loading ? (
                <ActivityIndicator style={{ padding: 16 }} color={colors.muted} />
              ) : null
            }
            ListEmptyComponent={
              hidden === null || hasHeader || loading || failed ? undefined : (
                <Text style={{ textAlign: "center", padding: 24, color: colors.muted }}>
                  {gt`No threads`}
                </Text>
              )
            }
            renderItem={({ item, index }) => {
              const { time } = item;
              const day = new Date(time);
              const dateKey = day.toDateString();
              const first = dayOf(index - 1) !== dateKey;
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
                      <View style={[styles.rule, { backgroundColor: colors.line }]} />
                    </View>
                  ) : null}
                  <ListedThread
                    {...context}
                    visible={visible}
                    row={item}
                    time={formatTime(item.date, time)}
                    first={first}
                    last={dayOf(index + 1) !== dateKey}
                    onPress={() => onOpen(item.thread)}
                  />
                </View>
              );
            }}
          />
        )}
      </ThreadSwipeList>
      <ThreadSelectionBar
        rows={rows.filter((row) => !row.thread.archivedAt)}
        rowContext={rowContext}
        onChange={onSelectionChange}
      />
    </>
  );
}

const styles = StyleSheet.create({
  day: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 5,
  },
  rule: { height: StyleSheet.hairlineWidth, flex: 1 },
});
