import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import type { ComponentProps, ReactNode, Ref } from "react";
import { Text, View } from "react-native";
import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import { useThreadSearchHistory } from "../features/home/useThreadSearchHistory";
import { useHardwareKeyboardCommand } from "../features/keyboard/hardwareKeyboardCommands";
import { threadJumpIndex } from "../features/keyboard/threadKeyboardShortcuts";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { buildThreadListItems } from "../features/threads/threadList";
import { useThreadListSearchMatches } from "../features/threads/useThreadListSearchMatches";
import { scopedThreadKey } from "../lib/scopedEntities";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useProjects, useTitledThreads } from "../state/entities";
import { searchThreadShellsAtom } from "../state/threads";
import { useSavedEnvironmentLabels } from "../state/use-remote-environment-registry";
import { useLaunchingThreads } from "../state/use-pending-new-tasks";
import { useLandscapeColors } from "./Landscape";
import { ThreadsMissing, useArchivedThreads } from "./ThreadHistory";
import { timelineRow } from "./shell";
import { Action } from "./TetControls";
import { ThreadRow, useRowTime, type ThreadRowContext } from "./ThreadRow";
import { ThreadSelectionBar } from "./ThreadSelectionBar";
import { ThreadSwipeList } from "./ThreadSwipe";

/** Threads a search found: by title, by message, then those close in meaning. */
export function ThreadResults({
  list,
  query,
  spaceIds,
  spaceNames,
  onSearchAll,
  visible,
  rowContext,
  header,
  foundOthers,
  onOpen,
  onSelectionChange,
}: {
  list: Ref<LegendListRef>;
  query: string;
  /** Limits the results to these Spaces; empty means all. */
  spaceIds: readonly string[];
  spaceNames: string;
  onSearchAll: () => void;
  visible: boolean;
  rowContext: ThreadRowContext;
  header: ReactNode;
  /** The header shows drafts or Spaces that match. */
  foundOthers: boolean;
  onOpen: (thread: EnvironmentThreadShell) => void;
  onSelectionChange: ComponentProps<typeof ThreadSelectionBar>["onChange"];
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { hosts, live, shownState, spaceOf, now } = rowContext;
  const { remember } = useThreadSearchHistory(() => {});
  const archive = useArchivedThreads();
  const archived = new Map(
    archive.threads.map((thread) => [scopedThreadKey(thread.environmentId, thread.id), thread]),
  );
  // Live rows, so a match that arrives while searching shows. The search itself leaves out archived
  // threads, so they take part without their mark and get it back below.
  const threads = useTitledThreads([
    ...useLaunchingThreads(useAtomValueWhileVisible(searchThreadShellsAtom, visible)),
    ...archive.threads.map((thread) => ({ ...thread, archivedAt: null })),
  ]).filter((thread) => {
    const space = spaceOf(thread.environmentId, thread.id);
    return !spaceIds.length || spaceIds.includes(space?.parentId ?? space?.id ?? "personal");
  });
  const { search, searchMatches, similarThreads, projectTitleByKey, environmentLabelById } =
    useThreadListSearchMatches({
      threads,
      projects: useProjects(),
      environmentLabelsById: useSavedEnvironmentLabels(),
      environmentIds: hosts.map((host) => host.environmentId).filter(live),
      projectRefs: null,
      query,
    });
  const found = buildThreadListItems({
    threads,
    environmentId: null,
    searchQuery: query,
    matchedThreadKeys: new Set(searchMatches.keys()),
    similarThreadKeys: [...similarThreads.keys()],
    projectTitleByKey,
    ...(environmentLabelById === undefined ? {} : { environmentLabelById }),
    now: new Date(now).toISOString(),
  });
  const rows = found.items.map((item) => {
    const thread =
      archived.get(scopedThreadKey(item.thread.environmentId, item.thread.id)) ?? item.thread;
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const similar = found.similarThreadKeys.has(key);
    // A thread found by its title opens where it was left.
    const passage = found.contentOnlyThreadKeys.has(key) ? searchMatches.get(key) : undefined;
    return {
      ...timelineRow(thread, shownState),
      key,
      similar,
      match: passage && { passage, query: search.query },
      messageId: similar ? similarThreads.get(key) : passage?.messageId,
    };
  });
  const open = ({ thread, messageId }: (typeof rows)[number]) => {
    remember(query);
    if (messageId)
      requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), messageId);
    onOpen(thread);
  };
  useHardwareKeyboardCommand(THREAD_JUMP_KEYBINDING_COMMANDS, (command) => {
    const row = rows[threadJumpIndex(command)];
    if (row && !rowContext.selection.active) open(row);
    return true;
  });
  const rowTime = useRowTime(now);
  const pending = search.isPending || archive.loading;
  const empty = pending
    ? gt`Searching…`
    : search.failed
      ? gt`Couldn't search thread messages`
      : spaceIds.length
        ? gt`Nothing found in ${{ space: spaceNames }}`
        : gt`No results`;
  return (
    <>
      <ThreadSwipeList visible={visible}>
        {(scrollHandlers) => (
          <AnimatedLegendList
            {...scrollHandlers}
            ref={list}
            renderScrollComponent={NativeScrollView}
            data={rows}
            extraData={rowContext}
            keyExtractor={({ key }) => key}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentInsetAdjustmentBehavior="never"
            contentContainerStyle={{ paddingTop: 6, paddingBottom: 10 }}
            ListHeaderComponent={<>{header}</>}
            ListFooterComponent={archive.failed ? <ThreadsMissing onRetry={archive.retry} /> : null}
            ListEmptyComponent={
              // Nobody knows yet whether an archived thread matches.
              (foundOthers && !spaceIds.length) || (archive.failed && !pending) ? undefined : (
                <View style={{ alignItems: "center", padding: 24, gap: 4 }}>
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{ textAlign: "center", color: colors.muted }}
                  >
                    {empty}
                  </Text>
                  {spaceIds.length && !pending ? (
                    <Action label={gt`Search all Spaces`} onPress={onSearchAll} />
                  ) : null}
                </View>
              )
            }
            renderItem={({ item, index }) => (
              <View>
                {item.similar && !rows[index - 1]?.similar ? (
                  <Text
                    accessibilityRole="header"
                    style={{
                      color: colors.muted,
                      fontSize: 12,
                      fontWeight: "500",
                      paddingHorizontal: 16,
                      paddingTop: 13,
                      paddingBottom: 5,
                    }}
                  >
                    {gt({ context: "thread list section" })`Similar in meaning`}
                  </Text>
                ) : null}
                <ThreadRow
                  {...rowContext}
                  onUnarchive={archive.unarchiveThread}
                  row={item}
                  match={item.match}
                  time={rowTime(item)}
                  first
                  last
                  onPress={() => open(item)}
                />
              </View>
            )}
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
