import { useAtomValue } from "@effect/atom-react";
import { useEffect } from "react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { searchThreadShellsAtom } from "../state/threads";
import { assignedConversations, lacksConversations } from "./projectHome";
import { timelineRow, type TimelineRow } from "./shell";
import { useArchivedThreads } from "./ThreadHistory";
import type { ThreadRowContext } from "./ThreadRow";
import type { TetCatalog } from "./tetClient";
import type { useThreadSpaces } from "./useReading";

/** Deleted threads, so that only the first visit reads a computer's whole history for them. */
const gone = new Set<string>();

/** One string, so that a thread at work does not render the page again with every line it writes. */
const backgroundKeys = (threads: readonly EnvironmentThreadShell[]) =>
  JSON.stringify(
    threads
      .filter((thread) => thread.source.background === true)
      .map((thread) => JSON.stringify([thread.environmentId, thread.id])),
  );

/** An assignment can be older than the live shell. Stop paging as soon as every thread is here. */
export function useProjectThreads(
  catalog: TetCatalog | null,
  projects: ReadonlySet<string>,
  rows: readonly TimelineRow[],
  places: ReturnType<typeof useThreadSpaces>,
  context: ThreadRowContext,
  visible: boolean,
) {
  const assignments = assignedConversations(catalog?.assignments, projects, places.projectOf);
  const assigned = new Map(
    assignments.map((item) => [JSON.stringify([item.environmentId, item.threadId]), item]),
  );
  const imported =
    catalog?.history?.flatMap((chat) => {
      const { projectId, spaceId, createdAt, ref } = chat;
      if (
        !projectId ||
        !projects.has(projectId) ||
        chat.live ||
        chat.isDocument ||
        ref.source === "tet" ||
        ref.source === "seszat" ||
        places.findSpace(projectId)?.parentId !== spaceId
      )
        return [];
      return [
        { ...chat, projectId, date: createdAt ?? "", time: Date.parse(createdAt ?? "") || 0 },
      ];
    }) ?? [];
  const hosts = new Set(assignments.map((item) => item.environmentId));
  const live = context.hosts.filter(
    ({ environmentId }) => hosts.has(environmentId) && context.live(environmentId),
  );
  const archive = useArchivedThreads(visible ? hosts : new Set());
  const scoped = [
    ...rows,
    ...archive.threads.map((thread) => timelineRow(thread, context.shownState, places.isPrivate)),
  ].flatMap((row) => {
    const assignment = assigned.get(JSON.stringify([row.thread.environmentId, row.thread.id]));
    if (!assignment || (assignment.caretaker && !row.questions && !row.running)) return [];
    return [{ ...row, projectId: assignment.projectId, caretaker: assignment.caretaker }];
  });
  // A background thread is not listed, but it is here, so no history is read to find it.
  const background = useAtomValue(searchThreadShellsAtom, backgroundKeys);
  const found = new Set([
    ...scoped.map(({ thread }) => JSON.stringify([thread.environmentId, thread.id])),
    ...(JSON.parse(background) as string[]),
  ]);
  const missing = assignments.filter((item) => {
    const key = JSON.stringify([item.environmentId, item.threadId]);
    return !item.caretaker && !found.has(key) && !gone.has(key);
  });
  // Missing assignments on an offline host should not page through another computer's history.
  const canLoad = missing.some((item) => context.live(item.environmentId));
  const older = useOlderSettledShelf({
    scopes: live.map(({ environmentId }) => ({ environmentId, projectIds: null })),
    expanded: visible && !archive.loading,
    visibleCount: canLoad ? scoped.length + 1 : 0,
  });
  useOlderSettledShelfGrowth(
    older,
    scoped.map((row) => row.thread),
  );
  const loading = canLoad && (archive.loading || older.loading || older.frontier !== null);
  const failed = archive.failed || older.failed;
  const deleted = JSON.stringify(
    visible && canLoad && !loading && !failed
      ? missing
          .filter((item) => context.live(item.environmentId))
          .map((item) => JSON.stringify([item.environmentId, item.threadId]))
      : [],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers beyond this screen what a full read of a computer did not find
  useEffect(() => {
    for (const key of JSON.parse(deleted) as string[]) gone.add(key);
  }, [deleted]);
  return {
    rows: scoped,
    imported,
    loading,
    incomplete:
      !loading &&
      lacksConversations(missing, {
        known: (id) => context.hosts.some((host) => host.environmentId === id),
        live: context.live,
        failed,
      }),
    retry: () => {
      older.retry();
      archive.retry();
    },
    unarchive: archive.unarchiveThread,
  };
}
