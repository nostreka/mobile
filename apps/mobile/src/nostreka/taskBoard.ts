import { foldLatinDiacritics } from "@t3tools/shared/path";

export const TASK_STAGES = [
  "decide",
  "accept",
  "working",
  "review",
  "check",
  "waiting",
  "blocked",
  "paused",
  "assigned",
  "ready",
  "answered",
  "live",
  "release",
  "done",
] as const;
export type TaskStage = (typeof TASK_STAGES)[number];
export type Involvement = "report" | "accept" | "decide" | "together" | "trust";
/** 0 is "First in line". */
export type TaskPriority = 0 | 1 | 2 | 3 | 4;

/** A pull request of a task, as the home's `delivery` sends it. It leaves out what it is not sure of. */
export interface TaskPull {
  readonly url: string;
  readonly state: "queued" | "stopped" | "merged" | "done" | "cancelled";
  readonly reason?: string;
  /** When `state` last changed. */
  readonly at: string;
  readonly head?: string;
  readonly ci?: "passed" | "pending" | "failed";
  readonly review?: "started" | "ok" | "faults" | "skipped" | "unavailable";
  readonly reviewText?: string;
  readonly reviewedAt?: string;
  readonly mergedAt?: string;
  readonly places?: readonly string[];
  readonly destinations?: ReadonlyArray<{
    readonly place: string;
    readonly kind: string;
    readonly at?: string;
  }>;
  readonly releasedAt?: string;
  readonly version?: string;
}
/** When releases are planned. Hours are in `zone`. Each task names only the releases it can be in. */
export interface ReleaseSchedule {
  readonly zone: string;
  readonly everyHours?: number;
  readonly nightlyHour?: number;
  readonly phone?: boolean;
}
export interface TaskDelivery {
  readonly pulls: readonly TaskPull[];
  readonly schedule?: ReleaseSchedule;
}

/** An answer that an agent offers to its question. */
export interface TaskOption {
  readonly label: string;
  readonly hint?: string;
}

/** A task as the home's `taskBoard` sends it. The home derives everything here. */
export interface BoardTask {
  /** Space ID of the project. */
  readonly project: string;
  readonly ref: string;
  readonly uid: string;
  readonly title: string;
  /** A newer home can send a stage this version does not know. */
  readonly stage: string;
  readonly text?: string;
  readonly next?: string;
  readonly at?: string;
  /** Names the question or the result that waits for the person. An older home sends none. */
  readonly asked?: string;
  /** Answers to a decision, the recommended one first. An older home sends none. */
  readonly options?: readonly TaskOption[];
  /** Comes only with the details of one task, not with a board. */
  readonly body?: string;
  readonly priority?: TaskPriority | null;
  readonly watch?: boolean;
  readonly deep?: boolean;
  readonly paused?: boolean;
  /** A task above it is paused, so only that one can be resumed. An older home sends none. */
  readonly inheritedPause?: boolean;
  /** While `waiting`: the lead thread was asked, not the person. An older home sends none. */
  readonly consulting?: boolean;
  /** ID of the thread that leads the matter. It is not one of `threadIds`. An older home sends none. */
  readonly caseOwner?: string;
  readonly involve?: Involvement;
  /** True on the task itself, or the title of the plan it inherits this from. */
  readonly together?: true | string | undefined;
  /** Left to agents, written like `together`. Under such a plan a task can still have its own `involve`. */
  readonly trust?: true | string | undefined;
  readonly labels?: readonly string[];
  readonly parent?: string;
  readonly children?: { readonly open: number; readonly total: number };
  readonly threadIds?: readonly string[];
  readonly updatedAt: string;
  readonly closedAt?: string;
  /** Pull requests and releases. An older home sends none. */
  readonly delivery?: TaskDelivery;
}
export interface TaskBoard {
  readonly projects: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly partial: boolean;
  readonly tasks: readonly BoardTask[];
  /** Whether the home takes a new task here. An older home does not say. */
  readonly canCreate?: boolean;
  /** Whether the home knows `trust`. An older home does not say. */
  readonly canTrust?: boolean;
}

export interface TaskSettings {
  readonly watch: boolean;
  readonly deep: boolean;
  readonly paused: boolean;
  readonly involve: Involvement;
  readonly priority: TaskPriority | null;
}
export type TaskSet = Partial<TaskSettings>;
export interface TaskChange {
  readonly project: string;
  readonly ref: string;
  readonly set: TaskSet;
}

export const taskKey = ({ project, ref }: { project: string; ref: string }) => `${project}/${ref}`;
export const isClosed = (task: BoardTask) => task.stage === "done" || task.closedAt !== undefined;
export const stageOf = (task: BoardTask): TaskStage =>
  TASK_STAGES.find((stage) => stage === task.stage) ?? "assigned";

/** The board's part of one task's details, or undefined from a home that does not send it. */
export const boardTaskOf = (
  detail: Partial<BoardTask> | null | undefined,
  project: string,
  ref: string,
): BoardTask | undefined =>
  detail?.stage === undefined
    ? undefined
    : { uid: ref, title: "", updatedAt: "", ...detail, stage: detail.stage, project, ref };

export const planOf = (task: BoardTask) =>
  typeof task.together === "string" ? task.together : undefined;
export const trustedPlanOf = (task: BoardTask) =>
  typeof task.trust === "string" ? task.trust : undefined;
export const involvementOf = (task: BoardTask): Involvement =>
  task.together !== undefined
    ? "together"
    : (task.involve ?? (task.trust !== undefined ? "trust" : "report"));

const settingsOf = (task: BoardTask): TaskSettings => ({
  watch: task.watch === true,
  deep: task.deep === true,
  paused: task.paused === true || task.inheritedPause === true,
  involve: involvementOf(task),
  priority: task.priority ?? null,
});
/** What the task itself says, without the trust it has from a plan. */
const ownSettingsOf = (task: BoardTask): TaskSettings => ({
  ...settingsOf(task),
  ...(trustedPlanOf(task) !== undefined && planOf(task) === undefined
    ? { involve: task.involve ?? "report" }
    : {}),
});
const SETTINGS = ["watch", "deep", "paused", "involve", "priority"] as const;

/** What the tasks have in common. A setting that differs between them is missing. */
export function commonSettings(tasks: readonly BoardTask[]): TaskSet {
  const [first, ...rest] = tasks.map(settingsOf);
  if (!first) return {};
  return Object.fromEntries(
    SETTINGS.filter((name) => rest.every((settings) => settings[name] === first[name])).map(
      (name) => [name, first[name]],
    ),
  );
}

/** What to send for `set`: only tasks and settings that change. A closed task can only be watched. */
export function changesFor(tasks: readonly BoardTask[], set: TaskSet): TaskChange[] {
  return tasks.flatMap((task) => {
    const before = settingsOf(task);
    const own = ownSettingsOf(task);
    const names = SETTINGS.filter(
      (name) =>
        set[name] !== undefined &&
        set[name] !== before[name] &&
        set[name] !== own[name] &&
        (name !== "involve" || planOf(task) === undefined) &&
        (name !== "paused" || task.inheritedPause !== true) &&
        (name === "watch" || !isClosed(task)),
    );
    return names.length
      ? [
          {
            project: task.project,
            ref: task.ref,
            set: Object.fromEntries(names.map((name) => [name, set[name]])),
          },
        ]
      : [];
  });
}

/** Sends back what `changes` replaced. */
export function undoOf(tasks: readonly BoardTask[], changes: readonly TaskChange[]): TaskChange[] {
  const before = new Map(tasks.map((task) => [taskKey(task), ownSettingsOf(task)]));
  return changes.flatMap((change) => {
    const settings = before.get(taskKey(change));
    if (!settings) return [];
    const names = SETTINGS.filter((name) => name in change.set);
    return [{ ...change, set: Object.fromEntries(names.map((name) => [name, settings[name]])) }];
  });
}

/** What this phone changed and a read may not know yet. */
export interface TaskEdits {
  /** Sent and not answered yet, the oldest first. */
  readonly pending: ReadonlyArray<readonly TaskChange[]>;
  /** The home's answers, with the time each came. */
  readonly saved: ReadonlyMap<string, { readonly task: BoardTask; readonly at: number }>;
}

/** How the home writes the answer to "When do you want to step in?" on a task. */
const involvementFields = (
  involve: Involvement,
  trustedPlan: string | undefined,
): Pick<BoardTask, "involve" | "together" | "trust"> => ({
  involve: involve === "accept" || involve === "decide" ? involve : undefined,
  together: involve === "together" ? true : undefined,
  trust:
    involve === "trust"
      ? true
      : involve === "together" || involve === "decide"
        ? undefined
        : trustedPlan,
});

/** The tasks of a read that started at `readAt`, with newer changes on top. */
export function withEdits(
  tasks: readonly BoardTask[],
  readAt: number,
  { pending, saved }: TaskEdits,
): readonly BoardTask[] {
  const changes = new Map<string, TaskSet>();
  for (const change of pending.flat())
    changes.set(taskKey(change), { ...changes.get(taskKey(change)), ...change.set });
  return tasks.map((read) => {
    const key = taskKey(read);
    const answer = saved.get(key);
    // The answer to a change can come without the task's pull requests.
    const task =
      answer && answer.at >= readAt
        ? { ...(read.delivery ? { delivery: read.delivery } : {}), ...answer.task }
        : read;
    const set = changes.get(key);
    if (!set) return task;
    return {
      ...task,
      ...set,
      ...(set.involve !== undefined && planOf(task) === undefined
        ? involvementFields(set.involve, trustedPlanOf(task))
        : {}),
      ...(set.paused && !isClosed(task) ? { stage: "paused" } : {}),
    };
  });
}

export type BoardTab = "open" | "watch" | "closed";
export type TaskSort = "recent" | "priority" | "oldest";
export interface TaskFilters {
  readonly closedToday?: true | undefined;
  readonly stage?: TaskStage | undefined;
  readonly project?: string | undefined;
  readonly priority?: TaskPriority | "none" | undefined;
  readonly involve?: Involvement | "deep" | undefined;
}
export interface TaskView {
  readonly tab: BoardTab;
  readonly query: string;
  readonly filters: TaskFilters;
  readonly sort: TaskSort;
}

export const inTab = (task: BoardTask, tab: BoardTab) =>
  tab === "watch" ? task.watch === true : isClosed(task) === (tab === "closed");

export const matchesFilters = (task: BoardTask, filters: TaskFilters, now: number) =>
  (!filters.closedToday || Date.parse(task.closedAt ?? "") >= new Date(now).setHours(0, 0, 0, 0)) &&
  (filters.stage === undefined || stageOf(task) === filters.stage) &&
  (filters.project === undefined || task.project === filters.project) &&
  (filters.priority === undefined || (task.priority ?? "none") === filters.priority) &&
  (filters.involve === undefined ||
    (filters.involve === "deep"
      ? task.deep === true
      : // Under a plan left to agents, a task can still wait for the person to accept it.
        filters.involve === "trust"
        ? task.trust !== undefined
        : involvementOf(task) === filters.involve));

/** The boards of several Spaces as one. A Space that could not be read makes it partial. */
export const joinBoards = (boards: ReadonlyArray<TaskBoard | undefined>): TaskBoard | undefined => {
  const read = boards.filter((board) => board !== undefined);
  return read.length || !boards.length
    ? {
        projects: read.flatMap(({ projects }) => projects),
        tasks: read.flatMap(({ tasks }) => tasks),
        partial: read.length < boards.length || read.some(({ partial }) => partial),
        canCreate: read.some(({ canCreate }) => canCreate),
        canTrust: read.some(({ canTrust }) => canTrust),
      }
    : undefined;
};

const fold = (text: string) => foldLatinDiacritics(text).toLowerCase();

/** The text a search looks in, prepared once for all its keystrokes. */
export function searchIndex({
  tasks,
  projects,
}: Pick<TaskBoard, "tasks" | "projects">): ReadonlyMap<string, string> {
  const names = new Map(projects.map((project) => [project.id, project.name]));
  return new Map(
    tasks.map((task) => [
      taskKey(task),
      fold(
        [task.title, `#${task.ref}`, names.get(task.project), task.text, task.next]
          .filter(Boolean)
          .join("\n"),
      ),
    ]),
  );
}

const byRecent = (a: BoardTask, b: BoardTask) => b.updatedAt.localeCompare(a.updatedAt);
const ORDER: Record<TaskSort, (a: BoardTask, b: BoardTask) => number> = {
  // As the home sorts them: what is first in line, then the newest change.
  recent: (a, b) => Number(b.priority === 0) - Number(a.priority === 0) || byRecent(a, b),
  priority: (a, b) => (a.priority ?? 5) - (b.priority ?? 5) || byRecent(a, b),
  oldest: (a, b) => byRecent(b, a),
};

/** The tasks a view shows. A search looks through open and closed ones, whatever the tab. */
export function viewTasks(
  tasks: readonly BoardTask[],
  { tab, query, filters, sort }: TaskView,
  index: ReadonlyMap<string, string>,
  now = Date.now(),
): BoardTask[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return tasks
    .filter(
      (task) =>
        (words.length
          ? words.every((word) => index.get(taskKey(task))?.includes(word))
          : inTab(task, tab)) && matchesFilters(task, filters, now),
    )
    .sort((a, b) => Number(isClosed(a)) - Number(isClosed(b)) || ORDER[sort](a, b));
}
