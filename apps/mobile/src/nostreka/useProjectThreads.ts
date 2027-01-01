import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../state/olderSettledShelf";
import { assignedConversations } from "./projectHome";
import { timelineRow, type TimelineRow } from "./shell";
import { useArchivedThreads } from "./ThreadHistory";
import type { ThreadRowContext } from "./ThreadRow";
import type { TetCatalog } from "./tetClient";
import type { useThreadSpaces } from "./useReading";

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
  const found = new Set(
    scoped.map(({ thread }) => JSON.stringify([thread.environmentId, thread.id])),
  );
  const missing = assignments.filter(
    (item) => !item.caretaker && !found.has(JSON.stringify([item.environmentId, item.threadId])),
  );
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
  const loading = canLoad && (archive.loading || older.frontier !== null);
  return {
    rows: scoped,
    imported,
    loading,
    incomplete: missing.length > 0 && !loading,
    retry: () => {
      older.retry();
      archive.retry();
    },
    unarchive: archive.unarchiveThread,
  };
}
