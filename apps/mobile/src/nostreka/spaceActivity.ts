import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type {
  PendingThreadRequests,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import type { TimelineRow } from "./shell";

export interface ProjectTask {
  readonly ref: string;
  readonly title: string;
  readonly owner?: string;
  readonly threadIds?: readonly string[];
  /** Why a closed task was closed. */
  readonly message?: string;
}
export type TaskTab = "inProgress" | "ready" | "closed";
export type ProjectTasks = Readonly<Record<TaskTab, readonly ProjectTask[]>> & {
  readonly truncated: boolean;
};
/** `id` is the project's own Space entry. */
export type SpaceProjectTasks = ProjectTasks & {
  readonly id: string;
  readonly name: string;
  readonly open: number;
};
export interface SpaceTasks {
  readonly projects: readonly SpaceProjectTasks[];
  readonly partial: boolean;
}
export interface SpaceDocuments {
  readonly documents: ReadonlyArray<{
    readonly spaceId: string;
    readonly name: string;
    readonly revisionId: string;
    readonly updatedAt: string;
  }>;
  readonly partial: boolean;
}

/** Each thread of a Space once: asking first, then at work, and the rest while it is open. */
export function spaceThreads(rows: readonly TimelineRow[], now: string) {
  const asking: TimelineRow[] = [];
  const working: TimelineRow[] = [];
  const failed: TimelineRow[] = [];
  const unread: TimelineRow[] = [];
  const done: TimelineRow[] = [];
  for (const row of rows) {
    const { thread, value } = row;
    if (row.questions) asking.push(row);
    else if (
      row.running ||
      value === "pending" ||
      // Its computer went away in the middle of the work, so nobody can call it finished.
      (row.offline && threadRuntimeIsActive(thread.runtime))
    )
      working.push(row);
    else if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) continue;
    else if (value === "failed" || value === "limited") failed.push(row);
    else if (value === "unread") unread.push(row);
    else done.push(row);
  }
  // The oldest question first: a new one must not push its answers under a finger about to tap.
  return { asking: asking.reverse(), working, finished: [...failed, ...unread, ...done] };
}

/** One tab of several projects. The projects take turns, so a large one does not hide the others. */
export function mixTasks(projects: readonly SpaceProjectTasks[], tab: TaskTab) {
  const longest = Math.max(0, ...projects.map((project) => project[tab].length));
  return Array.from({ length: longest }, (_, index) =>
    projects.flatMap((project) => {
      const task = project[tab][index];
      return task ? [{ task, project }] : [];
    }),
  ).flat();
}

/** The first line of a message that says something, without its Markdown. */
export function firstLine(markdown: string) {
  const line = markdown.split("\n").find((row) => /[\p{L}\p{N}]/u.test(row)) ?? "";
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+/, "")
    .replace(/\*\*|__|`/g, "")
    .trim();
}

/**
 * What a thread is about right now: the agent's latest words, or the person's request it has yet
 * to say something about. An answer to an earlier request would mislead.
 */
export function activityLine(items: OrchestrationV2ThreadProjection["visibleTurnItems"]) {
  for (let index = items.length - 1; index >= 0; index--) {
    const { item } = items[index]!;
    const said =
      item.type === "assistant_message" ||
      (item.type === "user_message" && item.createdBy === "user");
    const line = said ? firstLine(item.text) : "";
    if (line) return line;
  }
  return "";
}

/** The question that one tap answers, or null when the person needs the thread to answer. */
export function readyQuestion(request: ThreadPendingUserInput | undefined) {
  const question = request?.questions[0];
  if (
    !request ||
    !question ||
    request.questions.length !== 1 ||
    request.responseCapability === "not_resumable" ||
    question.multiSelect ||
    question.options.length === 0 ||
    question.options.some((option) => option.preview)
  )
    return null;
  return question;
}

export const firstQuestion = (requests: PendingThreadRequests | null) =>
  // An approval of the same thread comes first there, so it does here too.
  requests && !requests.approvals.length ? requests.userInputs[0] : undefined;
