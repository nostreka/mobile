import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { OfflineWindowSnapshot } from "./offlineWindow";
import { isTetContactThreadIn, type TetThreadRef } from "./tetClient";

export type ReadingState = "live" | "cached" | "expired";
export function readingState(
  window: OfflineWindowSnapshot,
  sessionOnline: boolean,
  environmentId?: string,
  connected = false,
): ReadingState {
  if (sessionOnline && (environmentId === undefined || connected)) return "live";
  if (!sessionOnline && window.session.expired) return "expired";
  if (environmentId !== undefined && window.environments.get(environmentId)?.expired !== false)
    return "expired";
  return "cached";
}

export function visibleHostThreads(
  threads: readonly EnvironmentThreadShell[],
  contacts: readonly TetThreadRef[],
  state: (id: string) => ReadingState,
) {
  return threads.filter(
    (thread) =>
      !isTetContactThreadIn(contacts, thread.environmentId, thread.id) &&
      state(thread.environmentId) !== "expired",
  );
}

export type TimelineFilter = "all" | "questions" | "running";
export function timeline(
  threads: readonly EnvironmentThreadShell[],
  filter: TimelineFilter,
  query: string,
  state: (id: string) => ReadingState,
) {
  const search = query.trim().toLocaleLowerCase();
  const rows = threads
    .filter((thread) => !thread.archivedAt && thread.title.toLocaleLowerCase().includes(search))
    .map((thread) => {
      const status = resolveThreadListStatus(thread);
      const date = resolveThreadActivityTimestamp(thread) ?? thread.updatedAt;
      const value =
        state(thread.environmentId) !== "live"
          ? "offline"
          : status === "input" ||
              status === "approval" ||
              status === "action" ||
              status === "request"
            ? "questions"
            : status === "working" || status === "preparing" || status === "waiting"
              ? "running"
              : status === "failed" || status === "limited"
                ? "failed"
                : hasUnseenCompletion(thread)
                  ? "unread"
                  : null;
      return { thread, date, time: Date.parse(date), value } as const;
    });
  return {
    questions: rows.filter((row) => row.value === "questions").length,
    running: rows.filter((row) => row.value === "running").length,
    rows: rows
      .filter((row) => filter === "all" || row.value === filter)
      .sort((a, b) => b.time - a.time),
  };
}

export const feedVisibility = (pro: boolean) => (pro ? "showAll" : "zen");
