import type { TetSpace, TetThreadRef } from "./tetClient";

export interface ReportTask {
  uid: string;
  project: string;
  projectId: string;
  ref: string;
  title: string;
  link: string;
  stage: string;
  paused?: boolean;
  onlyWithPerson?: boolean;
}

interface Observation {
  id: string;
  symptom: string;
  impact: string;
  location: string | null;
}

/** What an agent found out about a report. Homes before nostreka/nostreka#839 never send it. */
export interface ReportAssessment {
  /** Changes with the result. A task made from it names it, so that outdated words are refused. */
  id?: string;
  verdict: "confirmed" | "handled" | "gone" | "expected" | "unproven";
  conclusion: string;
  evidence?: string;
  missing?: string;
  proposal?: string;
  serious?: boolean;
  /** The open task that repairs the problem, unlike the entry's own `task`, where it was noticed. */
  task?: ReportTask;
  /** Agents made this repair by themselves, and the person can have it undone. */
  undo?: boolean;
  /** The task that undoes the repair, once the person asked for it. */
  undone?: ReportTask;
  /** Reports with the same cause. */
  same?: string[];
  /** The newer report whose assessment answers this one too. */
  from?: string;
  /** The projects that may get a task about it. Only for a confirmed problem that nobody repairs. */
  repairIn?: string[];
  at: string;
}

export interface ReportEntry extends Observation {
  source:
    | {
        kind: "thread";
        environmentId: string;
        threadId: string;
        rootThreadId?: string;
        link: string;
      }
    | { kind: "tet"; spaceId: string; threadId?: string };
  task: ReportTask | null;
  assessment?: ReportAssessment;
  seenCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReportGroup extends Observation {
  spaceId: string;
  projectId?: string;
  count: number;
  totalSeen: number;
  firstSeenAt: string;
  lastSeenAt: string;
  tasks: ReportTask[];
  entries: ReportEntry[];
}

export interface FrictionReportsResponse {
  spaceId: string;
  totalReports: number;
  tasksUnavailable?: boolean;
  groups: ReportGroup[];
}

export type ReportOutcome = ReportAssessment["verdict"] | "repaired";

const OUTCOMES: ReadonlySet<string> = new Set([
  "confirmed",
  "handled",
  "gone",
  "expected",
  "unproven",
]);

/** What the person reads first. Undefined without an assessment or for a verdict that a newer home sends. */
export function reportOutcome(assessment?: ReportAssessment): ReportOutcome | undefined {
  if (!assessment || !OUTCOMES.has(assessment.verdict)) return undefined;
  if (!assessment.task) return assessment.verdict;
  return assessment.task.stage === "done" ? "repaired" : "handled";
}

/** One assessment for all entries stands above them, and different ones stand with their entries. */
export function groupAssessment(group: ReportGroup) {
  const all = group.entries.map((entry) => entry.assessment);
  const [first] = all;
  const shared =
    first !== undefined &&
    reportOutcome(first) !== undefined &&
    all.every(
      (other) =>
        other?.at === first.at &&
        other.verdict === first.verdict &&
        other.conclusion === first.conclusion &&
        other.task?.uid === first.task?.uid &&
        other.undone?.uid === first.undone?.uid,
    );
  return {
    shared: shared ? group.entries[0] : undefined,
    outcomes: shared
      ? []
      : [...new Set(all.map(reportOutcome).filter((outcome) => outcome !== undefined))],
  };
}

/** The report whose text fills the form, as long as the result the person read still holds. */
export function handedReport(
  data: FrictionReportsResponse | undefined,
  handing: { readonly entry: string; readonly assessment: string } | undefined,
) {
  if (!handing) return undefined;
  return data?.groups
    .flatMap((group) => group.entries.map((entry) => ({ group, entry })))
    .find(({ entry }) => entry.id === handing.entry && entry.assessment?.id === handing.assessment);
}

/** The project of the report, or the only one there is. Otherwise the person chooses. */
export function repairProject(group: ReportGroup, repairIn: readonly string[]) {
  if (group.projectId && repairIn.includes(group.projectId)) return group.projectId;
  return repairIn.length === 1 ? repairIn[0] : undefined;
}

export function reportRows(group: ReportGroup, expanded: boolean) {
  const multiple = group.entries.length > 1;
  const entries =
    multiple && !expanded
      ? []
      : [...group.entries].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return {
    multiple,
    tasks:
      multiple && !expanded
        ? [...new Map(group.tasks.map((task) => [task.uid, task])).values()]
        : [],
    entries: entries.map((entry) => ({
      entry,
      symptom: entry.symptom !== group.symptom ? entry.symptom : null,
      impact: entry.impact !== group.impact ? entry.impact : null,
      location: entry.location !== group.location ? entry.location : null,
    })),
  };
}

export function reportMarkers(task: ReportTask | null, unavailable: boolean) {
  return {
    paused: task?.paused === true,
    onlyWithPerson: task?.onlyWithPerson === true,
    missing: !task && !unavailable,
  };
}

export interface ReportSourceAccess {
  readonly assignments?: ReadonlyArray<{
    readonly ref: TetThreadRef;
    readonly spaceId: string;
  }>;
  readonly privateThreads?: ReadonlyArray<TetThreadRef>;
  readonly isolatedThreads?: ReadonlyArray<TetThreadRef & { readonly ownRules?: boolean }>;
}

const compareTuple = (a: readonly string[], b: readonly string[]) => {
  for (let i = 0; i < a.length; i++) {
    const diff = a[i]!.localeCompare(b[i]!);
    if (diff !== 0) return diff;
  }
  return 0;
};

export function reportAccessKey(
  spaceId: string,
  grant: string,
  home: string | undefined,
  memberships: readonly (readonly TetSpace[] | undefined)[],
  sources?: ReportSourceAccess,
) {
  return JSON.stringify([
    spaceId,
    grant,
    home,
    memberships.map((spaces) =>
      spaces
        ?.map(({ id, parentId, archived, visibleToOthers, seesOthers, kataProject }) => [
          id,
          parentId,
          archived,
          visibleToOthers,
          seesOthers,
          kataProject,
        ])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    ),
    sources?.assignments
      ?.map(({ ref, spaceId: target }) => [ref.environmentId, ref.threadId, target])
      .sort(compareTuple),
    sources?.privateThreads
      ?.map(({ environmentId, threadId }) => [environmentId, threadId])
      .sort(compareTuple),
    sources?.isolatedThreads
      ?.map(({ environmentId, threadId, ownRules }) => [
        environmentId,
        threadId,
        ownRules ? "1" : "0",
      ])
      .sort(compareTuple),
  ]);
}

interface ReportState {
  expanded: boolean;
  opened: string[];
  data?: FrictionReportsResponse;
  hidden?: boolean;
  failed?: boolean;
  deleting: string[];
  errors: string[];
  deleted?: string | undefined;
  undoing?: string | undefined;
  undoFailed?: string | undefined;
}

type Request = (
  signal: AbortSignal,
  change?: { readonly remove: string } | { readonly undo: string; readonly task: string },
) => Promise<FrictionReportsResponse>;

// Each access scope owns its requests and snapshot. A late reply cannot update another scope.
export function createReports(
  accessKey: string,
  initiallyOpen: boolean,
  request: Request,
  statusOf: (error: unknown) => number | null,
) {
  const listeners = new Set<() => void>();
  const empty: ReportState = { expanded: initiallyOpen, opened: [], deleting: [], errors: [] };
  let state = empty;
  let read: AbortController | undefined;
  let write: AbortController | undefined;
  let undoing: AbortController | undefined;
  const update = (next: ReportState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const refresh = async () => {
    if (state.hidden || write) return;
    read?.abort();
    const controller = new AbortController();
    read = controller;
    try {
      const data = await request(controller.signal);
      if (!controller.signal.aborted) update({ ...state, data, failed: false });
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = statusOf(error);
      update(
        status === 400 || status === 401 || status === 403 || status === 404
          ? { ...empty, hidden: true }
          : { ...state, failed: true },
      );
    }
  };
  // Each deletion returns the entire list. Apply these snapshots in order.
  const drain = async () => {
    if (write) return;
    read?.abort();
    const controller = new AbortController();
    write = controller;
    let reload = false;
    while (state.deleting.length) {
      const id = state.deleting[0]!;
      try {
        const data = await request(controller.signal, { remove: id });
        if (controller.signal.aborted) return;
        update({ ...state, data, failed: false, deleted: id, deleting: state.deleting.slice(1) });
      } catch (error) {
        if (controller.signal.aborted) return;
        const status = statusOf(error);
        if (status === 401 || status === 403) {
          write = undefined;
          update({ ...empty, hidden: true });
          return;
        }
        const missing = status === 404;
        reload ||= missing;
        update({
          ...state,
          ...(missing ? { data: undefined, failed: false } : {}),
          deleting: state.deleting.slice(1),
          errors: missing ? state.errors : [...state.errors, id],
        });
      }
    }
    write = undefined;
    if (reload) await refresh();
  };
  return {
    accessKey,
    dismiss() {
      update({ ...state, deleted: undefined });
    },
    toggle() {
      update({ ...state, expanded: !state.expanded });
    },
    toggleGroup(id: string) {
      update({
        ...state,
        opened: state.opened.includes(id)
          ? state.opened.filter((key) => key !== id)
          : [...state.opened, id],
      });
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => state,
    refresh,
    stopReading: () => read?.abort(),
    remove(id: string) {
      if (
        state.deleting.includes(id) ||
        !state.data?.groups.some((group) => group.entries.some((entry) => entry.id === id))
      )
        return;
      update({
        ...state,
        deleting: [...state.deleting, id],
        errors: state.errors.filter((key) => key !== id),
      });
      return drain();
    },
    /**
     * An agent does it in a task of its own, which the next read shows with the report. `task` is the
     * repair the person saw, so that the home refuses when another one has followed since.
     */
    async undo(id: string, task: string) {
      if (state.undoing) return;
      update({ ...state, undoing: id, undoFailed: undefined });
      const controller = new AbortController();
      undoing = controller;
      let failed = false;
      try {
        await request(controller.signal, { undo: id, task });
      } catch {
        failed = true;
      }
      if (controller.signal.aborted) return;
      update({ ...state, undoing: undefined, undoFailed: failed ? id : undefined });
      await refresh();
    },
    dispose() {
      undoing?.abort();
      read?.abort();
      write?.abort();
      write = undefined;
      state = empty;
    },
  };
}
