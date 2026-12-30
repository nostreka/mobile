import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { part, plural, useGT, useLocale } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Toast } from "../components/ui/Toast";
import { useAppForeground } from "../lib/appState";
import { useNowMinuteMs } from "../lib/clock";
import { appAtomRegistry } from "../state/atom-registry";
import {
  boardTaskOf,
  changesFor,
  isClosed,
  joinBoards,
  taskKey,
  undoOf,
  withEdits,
  type BoardTask,
  type TaskBoard,
  type TaskChange,
  type TaskEdits,
  type TaskSet,
} from "./taskBoard";
import { ALL_SPACES, boardSpaces } from "./spaceActivity";
import {
  isTetConflict,
  nostrekaTetClient as tet,
  owningSpaceId,
  type CaretakerChange,
  type CaretakerState,
  type TetCatalog,
  type TetTask,
} from "./tetClient";
import { useTetRead } from "./TetPage";

/** The most changes the home takes at once. */
const MAX_CHANGES = 500;
const UNDO_MS = 8_000;

/** Shared, so that a task and the list behind it show the same change. */
const taskEditsAtom = Atom.make<TaskEdits>({ pending: [], saved: new Map() }).pipe(Atom.keepAlive);

const updateEdits = (update: (edits: TaskEdits) => TaskEdits) =>
  appAtomRegistry.set(taskEditsAtom, update(appAtomRegistry.get(taskEditsAtom)));

export function rememberTasks(tasks: readonly BoardTask[]) {
  const at = Date.now();
  updateEdits(({ pending, saved }) => ({
    pending,
    saved: new Map([...saved, ...tasks.map((task) => [taskKey(task), { task, at }] as const)]),
  }));
}

export function useTaskCount() {
  const gt = useGT();
  return (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} task`, other: part`${{ count }} tasks` })}`;
}

/** The task with what this phone changed since the read that brought it. */
export function useEditedTask(task: BoardTask | undefined, readAt: number) {
  const edits = useAtomValue(taskEditsAtom);
  return task ? withEdits([task], readAt, edits)[0] : undefined;
}

interface BoardRead extends TaskBoard {
  readonly readAt: number;
}
interface KeptBoard {
  readonly home: string | undefined;
  readonly revision: string;
  readonly board: BoardRead;
}
/** The last read of each Space. A board is large, so going to a task and back must not read it again. */
const boardsAtom = Atom.make<ReadonlyMap<string, KeptBoard>>(new Map()).pipe(Atom.keepAlive);
const REREAD_MS = 5 * 60_000;

/** Changes when the tasks of a Space or a project may have, which is when to read them again. */
function taskRevision(catalog: TetCatalog | null, spaceId: string, now: number) {
  const inside = new Set(
    catalog?.spaces.flatMap(({ id, parentId }) =>
      id === spaceId || parentId === spaceId ? [id] : [],
    ),
  );
  return JSON.stringify([
    catalog?.homeEnvironmentId,
    // The catalog misses changes to tasks without a thread.
    Math.floor(now / REREAD_MS),
    catalog?.decisions?.filter((row) => inside.has(row.spaceId)),
    catalog?.taskLinks?.filter((link) => inside.has(link.spaceId)),
  ]);
}

export function useTaskRevision(spaceId: string) {
  const catalog = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().catalog);
  const now = useNowMinuteMs(useAppForeground());
  return taskRevision(catalog, spaceId, now);
}

async function readBoard(spaceId: string, revision: string, signal: AbortSignal) {
  const kept = appAtomRegistry.get(boardsAtom).get(spaceId);
  if (kept?.revision === revision) return kept.board;
  const home = tet.getSnapshot().catalog?.homeEnvironmentId;
  const readAt = Date.now();
  const answer = await tet.call<TaskBoard>("taskBoard", spaceId, {}, signal);
  const board = { ...answer, readAt };
  appAtomRegistry.update(boardsAtom, (boards) =>
    new Map(boards).set(spaceId, { home, revision, board }),
  );
  return board;
}

/**
 * The tasks of a Space, or of every Space as one board. With `enabled` off it reads nothing, as for
 * a home that has no board.
 */
export function useTaskBoard(spaceId: string, enabled = true) {
  const { catalog, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const home = catalog?.homeEnvironmentId;
  const now = useNowMinuteMs(useAppForeground());
  const ids = boardSpaces(catalog, spaceId);
  const revision = JSON.stringify(ids.map((id) => [id, taskRevision(catalog, id, now)]));
  // The page stays while its Space changes. The tasks of one must never stand under the name of another.
  const scope = JSON.stringify([home, spaceId]);
  const read = useCallback(
    async (signal: AbortSignal, revisions: string) => {
      if (!enabled) return null;
      const spaces: ReadonlyArray<readonly [string, string]> = JSON.parse(revisions);
      const results = await Promise.allSettled(
        spaces.map(([id, own]) => readBoard(id, own, signal)),
      );
      const [first] = results;
      if (first?.status === "rejected" && results.every(({ status }) => status === "rejected"))
        throw first.reason;
      const [home]: readonly [string | null, string] = JSON.parse(scope);
      const boards = appAtomRegistry.get(boardsAtom);
      return {
        readAt: Date.now(),
        boards: results.map((result, index) => {
          if (result.status === "fulfilled") return result.value;
          // What an earlier read brought is better than a Space that vanishes.
          const kept = boards.get(spaces[index]![0]);
          return kept && (kept.home ?? null) === home
            ? { ...kept.board, partial: true }
            : undefined;
        }),
      };
    },
    [enabled, scope],
  );
  const { last: latest, lastError, status, reload } = useTetRead(read, true, revision);
  const edits = useAtomValue(taskEditsAtom);
  const boards = useAtomValue(boardsAtom);
  // Until this Space is read again, also while Tet is offline, its own earlier read stands in.
  const kept = ids.flatMap((id) => {
    const entry = boards.get(id);
    return entry?.home === home ? (entry?.board ?? []) : [];
  });
  const last =
    latest ??
    (enabled && grant !== "none" && ids.length > 0 && kept.length === ids.length
      ? { readAt: Math.min(...kept.map((board) => board.readAt)), boards: kept }
      : null);
  const joined = last
    ? joinBoards(
        last.boards.map(
          (board) => board && { ...board, tasks: withEdits(board.tasks, board.readAt, edits) },
        ),
      )
    : undefined;
  return {
    board: joined && last ? { ...joined, readAt: last.readAt } : undefined,
    lastError,
    status,
    reload: () => {
      appAtomRegistry.update(
        boardsAtom,
        (boards) => new Map([...boards].filter(([id]) => !ids.includes(id))),
      );
      reload();
    },
  };
}

/** The tasks of the boards read so far. A few titles are not worth reading a whole one. */
export function useKnownTasks(spaceIds: readonly string[]): readonly BoardTask[] {
  const boards = useAtomValue(boardsAtom);
  const edits = useAtomValue(taskEditsAtom);
  const [board] = spaceIds.flatMap((id) => boards.get(id)?.board ?? []);
  return board ? withEdits(board.tasks, board.readAt, edits) : [];
}

export const answerDraftKey = (project: string, ref: string) =>
  `task/${JSON.stringify([project, ref])}`;

/** Whether the task already has these words as the person's answer. The home keeps the first 2,000 characters. */
export const hasAnswer = (task: BoardTask, text: string) =>
  task.stage === "answered" && task.text === text.trim().slice(0, 2000).trim();

/** One task with its text. Drops the draft of an answer that was saved although its reply got lost. */
export async function readTask<T extends Partial<BoardTask> = TetTask>(
  project: string,
  ref: string,
  signal?: AbortSignal,
) {
  const readAt = Date.now();
  const detail = await tet.call<T>("projectTasks", project, { issue: ref }, signal);
  const task = boardTaskOf(detail, project, ref);
  const draftKey = answerDraftKey(project, ref);
  const draft = tet.getDraft(draftKey).text.trim();
  // The draft can be the note that went out with one of the offered answers.
  const noted = task?.stage === "answered" && task.text?.endsWith(`\n${draft}`);
  if (task && draft && (noted || hasAnswer(task, draft))) tet.setText("", draftKey);
  return { ...detail, readAt };
}

let queue: Promise<unknown> = Promise.resolve();
/** One change at a time, in the order the person made them. Replies that overtake each other would show an older one. */
export function inOrder<T>(send: () => Promise<T>): Promise<T> {
  const next = queue.then(send);
  queue = next.catch(() => undefined);
  return next;
}

/** Where to send a change made on a page: the Space that holds the project when it shows them all. */
export function writeSpace(spaceId: string, project: string) {
  if (spaceId !== ALL_SPACES) return spaceId;
  const space = tet.getSnapshot().catalog?.spaces.find(({ id }) => id === project);
  return space ? owningSpaceId(space) : project;
}

/** What the person answered. Accepting a result needs no words. */
export interface GivenAnswer {
  readonly accepted: boolean;
  readonly text: string;
  readonly involve?: "trust" | undefined;
}
/** Why an answer was not taken, for the question that `asked` names. */
export interface AnswerProblem {
  readonly kind: "changed" | "subtasks" | "unconfirmed";
  readonly asked: string | undefined;
}

/** Saves the person's answer on the task. `task` is how it stands afterwards, when that is known. */
export async function sendTaskAnswer(
  { project, ref, asked }: BoardTask,
  { accepted, text, involve }: GivenAnswer,
): Promise<{ readonly task?: BoardTask | undefined; readonly problem?: AnswerProblem }> {
  const draftKey = answerDraftKey(project, ref);
  const draft = tet.getDraft(draftKey).text;
  const taken = (task: BoardTask) => {
    rememberTasks([task]);
    // Written on while it was on its way, the text is a new one.
    if (tet.getDraft(draftKey).text === draft) tet.setTaskAnswer("", undefined, draftKey);
    return { task };
  };
  const action = accepted ? "accept" : "answer";
  const params = {
    project,
    ref,
    action,
    asked,
    ...(accepted ? {} : { text }),
    ...(involve ? { involve } : {}),
  };
  const answer = await inOrder(() => tet.call<BoardTask>("answerTask", project, params)).catch(
    (error: unknown) => (isTetConflict(error) ? "conflict" : "unconfirmed"),
  );
  if (typeof answer !== "string") return taken(answer);
  // The home may have taken an answer whose reply got lost, or another device changed the task.
  const task = boardTaskOf(await readTask(project, ref).catch(() => null), project, ref);
  if (answer === "unconfirmed" && task && (accepted ? isClosed(task) : hasAnswer(task, text)))
    return taken(task);
  if (task) rememberTasks([task]);
  const moved = answer === "conflict" || (task !== undefined && task.asked !== asked);
  const blocked = answer === "conflict" && accepted && task?.asked === asked;
  return {
    task,
    problem: {
      kind: blocked && task?.children?.open ? "subtasks" : moved ? "changed" : "unconfirmed",
      asked,
    },
  };
}

/** Sends the changes and returns those that were refused or got no answer. */
async function sendChanges(spaceId: string, changes: readonly TaskChange[]) {
  const targets = new Set(changes.map(({ project }) => writeSpace(spaceId, project)));
  const batches = [...targets].flatMap((target) => {
    const own = changes.filter(({ project }) => writeSpace(spaceId, project) === target);
    return Array.from({ length: Math.ceil(own.length / MAX_CHANGES) }, (_, index) => ({
      target,
      changes: own.slice(index * MAX_CHANGES, (index + 1) * MAX_CHANGES),
    }));
  });
  updateEdits((edits) => ({
    ...edits,
    pending: [...edits.pending, ...batches.map((batch) => batch.changes)],
  }));
  const failed = new Set<string>();
  for (const { target, changes: batch } of batches) {
    try {
      const answer = await inOrder(() =>
        tet.call<{
          tasks: readonly BoardTask[];
          failed: ReadonlyArray<{ project: string; ref: string }>;
        }>("changeTasks", target, { changes: batch }),
      );
      rememberTasks(answer.tasks);
      for (const refused of answer.failed) failed.add(taskKey(refused));
    } catch {
      for (const change of batch) failed.add(taskKey(change));
    }
    updateEdits((edits) => ({
      ...edits,
      pending: edits.pending.filter((waiting) => waiting !== batch),
    }));
  }
  return changes.filter((change) => failed.has(taskKey(change)));
}

/** Shared across SpacePage and task details so both agree on whether the caretaker is active. */
const caretakersAtom = Atom.make<ReadonlyMap<string, CaretakerState>>(new Map()).pipe(
  Atom.keepAlive,
);
const caretakerTrackers = new Map<
  string,
  { version: number; pending: number; confirmed?: CaretakerState }
>();
const caretakerTrackerOf = (spaceId: string) => {
  let tracker = caretakerTrackers.get(spaceId);
  if (!tracker) {
    tracker = { version: 0, pending: 0 };
    caretakerTrackers.set(spaceId, tracker);
  }
  return tracker;
};

/**
 * The caretaker as a row of a virtualized list shows it. The list passes new props on late, and by
 * then a tapped iOS switch has gone back to the old value and stays there.
 */
export const useCaretakerState = (spaceId: string) => useAtomValue(caretakersAtom).get(spaceId);

/** Reads and switches a Space's caretaker, showing a choice at once and keeping newer choices over slow replies. */
export function useCaretaker(spaceId: string | undefined, enabled: boolean, revision = "") {
  const appLocale = useLocale();
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const caretakers = useAtomValue(caretakersAtom);
  const [failedSpace, setFailedSpace] = useState<string | null>(null);
  const read = useCallback(
    async (signal: AbortSignal) => {
      if (!enabled || !spaceId) return null;
      const tracker = caretakerTrackerOf(spaceId);
      if (tracker.pending > 0) return null;
      const startVersion = tracker.version;
      const next = await tet.caretaker(spaceId, undefined, signal);
      if (signal.aborted || tracker.pending > 0 || tracker.version !== startVersion) return null;
      tracker.confirmed = next;
      appAtomRegistry.update(caretakersAtom, (map) => new Map(map).set(spaceId, next));
      return next;
    },
    [enabled, spaceId],
  );
  const { reload } = useTetRead(read, true, revision);
  const choose = async (change: CaretakerChange) => {
    if (!enabled || !spaceId) return;
    const current = appAtomRegistry.get(caretakersAtom).get(spaceId);
    if (!current) return;
    const modeChanged = change.mode !== undefined && change.mode !== current.mode;
    const threadsChanged = change.threads !== undefined && change.threads !== current.threads;
    const reviewsChanged = change.reviews !== undefined && change.reviews !== current.reviews;
    if (!modeChanged && !threadsChanged && !reviewsChanged) return;
    const nextChange: CaretakerChange = {
      ...(modeChanged ? { mode: change.mode } : {}),
      ...(threadsChanged ? { threads: change.threads } : {}),
      ...(reviewsChanged ? { reviews: change.reviews } : {}),
    };
    const tracker = caretakerTrackerOf(spaceId);
    const before = tracker.confirmed ?? current;
    const mine = ++tracker.version;
    tracker.pending++;
    setFailedSpace((prev) => (prev === spaceId ? null : prev));
    appAtomRegistry.update(caretakersAtom, (map) =>
      new Map(map).set(spaceId, { ...current, ...nextChange }),
    );
    try {
      const next = await inOrder(() =>
        tet.caretaker(spaceId, {
          ...nextChange,
          ...(nextChange.mode !== undefined
            ? { language: appLocale.startsWith("pl") ? "pl" : "en" }
            : {}),
        }),
      );
      tracker.confirmed = next;
      if (tracker.version === mine) {
        appAtomRegistry.update(caretakersAtom, (map) => new Map(map).set(spaceId, next));
      }
    } catch {
      if (tracker.version === mine) {
        appAtomRegistry.update(caretakersAtom, (map) =>
          new Map(map).set(spaceId, tracker.confirmed ?? before),
        );
        setFailedSpace(spaceId);
      }
    }
    tracker.pending--;
  };
  return {
    state: enabled && spaceId && grant !== "none" ? caretakers.get(spaceId) : undefined,
    saveError: enabled && spaceId !== undefined && failedSpace === spaceId,
    choose,
    reload,
  };
}

/** Shows changed settings at once, puts them back when the home does not confirm them, and offers Undo. */
export function useTaskChanges(spaceId: string, reload: () => void) {
  const gt = useGT();
  const { bottom } = useSafeAreaInsets();
  const [notice, setNotice] = useState<{
    message: string;
    failed: boolean;
    undo?: () => void;
  } | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = (next: typeof notice) => {
    clearTimeout(expiry.current);
    setNotice(next);
    if (next && !next.failed) expiry.current = setTimeout(() => setNotice(null), UNDO_MS);
  };
  const send = async (
    changes: readonly TaskChange[],
    tasks: readonly BoardTask[],
    undoing: boolean,
  ) => {
    if (!changes.length) return;
    show(null);
    const failed = await sendChanges(spaceId, changes);
    const done = changes.filter((change) => !failed.includes(change));
    // An Undo that failed can be tried again.
    const undo = undoing ? failed : undoOf(tasks, done);
    const undoAction = undo.length ? { undo: () => void send(undo, tasks, true) } : {};
    if (failed.length) {
      // The home may have taken a change whose answer got lost.
      reload();
      const names = failed.slice(0, 3).map((change) => {
        const task = tasks.find((candidate) => taskKey(candidate) === taskKey(change));
        return task?.title ?? `#${change.ref}`;
      });
      const more = failed.length - names.length;
      const list = names.join(", ");
      show({
        failed: true,
        message:
          failed.length === 1
            ? gt`Could not change: ${{ list }}. Check the task and try again.`
            : more
              ? gt`Could not change: ${{ list }} and ${{ more }} more. Check the tasks and try again.`
              : gt`Could not change: ${{ list }}. Check the tasks and try again.`,
        ...undoAction,
      });
    } else if (!undoing) {
      show({
        failed: false,
        message: gt`${plural(
          { count: done.length },
          {
            one: part`Changed ${{ count: done.length }} task`,
            other: part`Changed ${{ count: done.length }} tasks`,
          },
        )}`,
        ...undoAction,
      });
    }
  };
  return {
    change: (tasks: readonly BoardTask[], set: TaskSet) =>
      void send(changesFor(tasks, set), tasks, false),
    /** `lift` keeps it clear of a bar at the bottom. */
    toast: (lift = 0) =>
      notice ? (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: 12, right: 12, bottom: Math.max(bottom, 8) + lift }}
        >
          <Toast
            key={notice.message}
            message={notice.message}
            tone={notice.failed ? "danger" : "default"}
            {...(notice.undo ? { action: { label: gt`Undo`, onPress: notice.undo } } : {})}
            dismissMode="swipe"
            onDismiss={() => show(null)}
          />
        </View>
      ) : null,
  };
}
