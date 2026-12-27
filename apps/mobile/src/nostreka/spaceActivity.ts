import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  derivePendingThreadRequests,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { hasUnseenRunFailure } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import type { OrchestrationV2ThreadProjection, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { lostItsPage } from "./remotePages.mjs";
import type { TimelineRow } from "./shell";
import { isSpace, owningSpaceId, type TetCatalog, type TetSpace } from "./tetClient";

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
  /** Missing for a project read from a home that does not count them. */
  readonly open?: number;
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

/** Stands for every Space at once where a page takes the ID of one. */
export const ALL_SPACES = "all";

/** How much waits for the person in each Space, with what waits in its projects. */
export function waitingBySpace(
  spaces: readonly TetSpace[],
  waiting: ReadonlyArray<{ readonly spaceId: string }>,
): ReadonlyMap<string, number> {
  const holders = new Map(spaces.map((space) => [space.id, owningSpaceId(space)]));
  const counts = new Map<string, number>();
  for (const { spaceId } of waiting) {
    const holder = holders.get(spaceId);
    if (holder) counts.set(holder, (counts.get(holder) ?? 0) + 1);
  }
  return counts;
}

/** The Spaces whose tasks a page shows: its own, or every one that has projects. */
export function boardSpaces(
  catalog: Pick<TetCatalog, "spaces" | "decisions"> | null,
  spaceId: string,
): readonly string[] {
  if (spaceId !== ALL_SPACES) return [spaceId];
  const spaces = catalog?.spaces ?? [];
  const waiting = waitingBySpace(spaces, catalog?.decisions ?? []);
  return spaces
    .filter(isSpace)
    .filter(({ id, archived }) =>
      archived
        ? waiting.has(id)
        : spaces.some((project) => project.parentId === id && !project.archived),
    )
    .map(({ id }) => id);
}

/**
 * The threads on a page of Spaces, in the sections and the order every client shows. This and
 * `waitingBySpace` follow nostreka/nostreka@b69768a4 (client/view/integration.js). `rows` come
 * newest first, and the caller knows the Space of each.
 */
export function spaceThreads(
  rows: readonly TimelineRow[],
  isCaretaker: (environmentId: string, threadId: string) => boolean = () => false,
) {
  const asking: TimelineRow[] = [];
  const failed: TimelineRow[] = [];
  const limited: TimelineRow[] = [];
  const unread: TimelineRow[] = [];
  const done: TimelineRow[] = [];
  const background: TimelineRow[] = [];
  const running: TimelineRow[] = [];
  for (const row of rows) {
    const { thread, value } = row;
    if (row.questions) asking.push(row);
    else if (
      row.running ||
      value === "pending" ||
      // Its computer went away in the middle of the work, so nobody can call it finished.
      (row.offline && threadRuntimeIsActive(thread.runtime))
    )
      (inBackground(thread) ? background : running).push(row);
    else if (
      thread.settledOverride === "settled" ||
      // What the caretaker does shows while it goes on. The result is on the task.
      isCaretaker(thread.environmentId, thread.id)
    )
      continue;
    else if (value === "failed") failed.push(row);
    else if (value === "limited" && hasUnseenRunFailure(thread)) limited.push(row);
    else if (value === "unread") unread.push(row);
    else done.push(row);
  }
  return {
    asking,
    finished: [...failed, ...limited, ...unread, ...done],
    working: [...background, ...running],
  };
}

/** Whether a thread at work only waits for something it left running. */
export const inBackground = (thread: EnvironmentThreadShell) =>
  resolveThreadListStatus({ ...thread, connectionPhase: "connected" }) === "waiting" &&
  !thread.runningSubagentCount;

/**
 * Projects with open tasks, the most first, and the quiet ones to fold away. Until the tasks
 * arrive, a project counts as busy when a thread or a decision touches it.
 */
export function splitProjects(
  projects: readonly TetSpace[],
  open: ReadonlyMap<string, number | undefined> | null,
  touched: ReadonlySet<string>,
  compare: (a: string, b: string) => number,
) {
  const isBusy = ({ id, archived }: TetSpace) => {
    if (archived) return false;
    // A project whose tasks could not be read is not known to be quiet.
    return open ? open.get(id) !== 0 : touched.has(id);
  };
  const sorted = [...projects].sort(
    (a, b) =>
      Number(a.archived ?? false) - Number(b.archived ?? false) ||
      (open?.get(b.id) ?? 0) - (open?.get(a.id) ?? 0) ||
      compare(a.name ?? a.id, b.name ?? b.id),
  );
  return {
    busy: sorted.filter(isBusy),
    quiet: sorted.filter((project) => !isBusy(project)),
  };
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

/** A message as one line, without its Markdown. */
export const plainLine = (markdown: string) =>
  markdown
    .replace(/\*\*|`|^\s*(?:#+|>|[-*])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();

type ThreadRequest =
  | { readonly kind: "question"; readonly question: ThreadPendingUserInput }
  | { readonly kind: "approval"; readonly approval: ThreadPendingApproval };

/** The most of a message that stands on one line. */
export const LINE_LENGTH = 300;

export interface ThreadPeek {
  /** What the thread is doing, or how it ended. */
  readonly line: string;
  /** All that the agent said last in its current run. Missing until it has said something. */
  readonly message?: string;
  /** The requests it waits on, the oldest first. */
  readonly requests: readonly ThreadRequest[];
  /** The latest read failed, and this is what an earlier one brought. */
  readonly failed?: boolean;
}

const cardOf = (request: ThreadRequest) =>
  request.kind === "question" ? request.question : request.approval;

/** Whether a read brought the request that the thread's shell names, which is only its newest one. */
export const hasRequest = (peek: ThreadPeek | null, id: string | undefined) =>
  peek?.requests.some((request) => cardOf(request).requestId === id) === true;

/** Follows `peekThread` in nostreka/nostreka's client/notices.mjs, so all clients say the same. */
export function peekThread(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "runs" | "turnItems" | "messages" | "runtimeRequests"
  >,
  threadId: ThreadId,
): ThreadPeek {
  const run = projection.runs.findLast(
    (row) => row.threadId === threadId && row.status !== "queued",
  );
  const items = projection.turnItems.filter(
    (item) => item.threadId === threadId && run && item.runId === run.id,
  );
  const said = projection.messages.findLast(
    (row) => row.threadId === threadId && row.role === "assistant" && row.text.trim(),
  );
  const answered = said && !(run && DateTime.isLessThan(said.createdAt, run.requestedAt));
  const failed = run?.status === "failed" && items.findLast((item) => item.type === "error");
  const failure = failed && failed.type === "error" ? failed.failure.message : "";
  // An agent that has not said anything in this run yet is best described by its last command.
  const ran = items.findLast((item) => item.type === "command_execution" && item.input?.trim());
  const command = ran?.type === "command_execution" ? ran.input : undefined;
  const line = failure || (answered || !command ? said?.text : commandDisplayText(command)) || "";
  const { approvals, userInputs } = derivePendingThreadRequests(projection);
  const requests: ThreadRequest[] = [
    ...userInputs.map((question) => ({ kind: "question" as const, question })),
    ...approvals.map((approval) => ({ kind: "approval" as const, approval })),
  ];
  return {
    line: plainLine(line).slice(0, LINE_LENGTH),
    ...(answered ? { message: said.text } : {}),
    requests: requests.sort((a, b) => cardOf(a).createdAt.localeCompare(cardOf(b).createdAt)),
  };
}

/** Whether the person can answer a request where it is listed. The rest needs the thread or its page. */
export const isAnswerable = (request: ThreadPendingUserInput) =>
  request.questions.length > 0 &&
  request.responseCapability !== "not_resumable" &&
  // Its ready answer says the page is back, which only the page itself can make true.
  !request.page &&
  !lostItsPage({ id: request.requestId, questions: request.questions });
