import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { part, plural, useGT } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Toast } from "../components/ui/Toast";
import { useAppForeground } from "../lib/appState";
import { useNowMinuteMs } from "../lib/clock";
import { appAtomRegistry } from "../state/atom-registry";
import {
  changesFor,
  taskKey,
  undoOf,
  withEdits,
  type BoardTask,
  type TaskBoard,
  type TaskChange,
  type TaskEdits,
  type TaskSet,
} from "./taskBoard";
import { nostrekaTetClient as tet } from "./tetClient";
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
/** The last read of each Space. A board is large, so going to a task and back must not read it again. */
const boards = new Map<string, { readonly revision: string; readonly board: BoardRead }>();
const REREAD_MS = 5 * 60_000;

export function useTaskBoard(spaceId: string) {
  const catalog = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().catalog);
  const now = useNowMinuteMs(useAppForeground());
  const inside = new Set(
    catalog?.spaces.flatMap(({ id, parentId }) =>
      id === spaceId || parentId === spaceId ? [id] : [],
    ),
  );
  // The catalog misses changes to tasks without a thread, so time reads the board again too.
  const revision = JSON.stringify([
    catalog?.homeEnvironmentId,
    Math.floor(now / REREAD_MS),
    catalog?.decisions?.filter((row) => inside.has(row.spaceId)),
    catalog?.taskLinks?.filter((link) => inside.has(link.spaceId)),
  ]);
  const read = useCallback(
    async (signal: AbortSignal, wanted: string) => {
      const kept = boards.get(spaceId);
      if (kept?.revision === wanted) return kept.board;
      const readAt = Date.now();
      const answer = await tet.call<TaskBoard>("taskBoard", spaceId, {}, signal);
      const board = { ...answer, readAt };
      boards.set(spaceId, { revision: wanted, board });
      return board;
    },
    [spaceId],
  );
  const { last, lastError, status, reload } = useTetRead(read, true, revision);
  const edits = useAtomValue(taskEditsAtom);
  const board = last ? { ...last, tasks: withEdits(last.tasks, last.readAt, edits) } : undefined;
  return {
    board,
    lastError,
    status,
    reload: () => {
      boards.delete(spaceId);
      reload();
    },
  };
}

/** Sends the changes and returns those that were refused or got no answer. */
async function sendChanges(spaceId: string, changes: readonly TaskChange[]) {
  const batches = Array.from({ length: Math.ceil(changes.length / MAX_CHANGES) }, (_, index) =>
    changes.slice(index * MAX_CHANGES, (index + 1) * MAX_CHANGES),
  );
  updateEdits((edits) => ({ ...edits, pending: [...edits.pending, ...batches] }));
  const failed = new Set<string>();
  for (const batch of batches) {
    try {
      const answer = await tet.call<{
        tasks: readonly BoardTask[];
        failed: ReadonlyArray<{ project: string; ref: string }>;
      }>("changeTasks", spaceId, { changes: batch });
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

/** Changes settings at once, puts them back when the home refuses, and offers Undo. */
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
    const undo = undoing || !done.length ? [] : undoOf(tasks, done);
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
        message: more
          ? gt`Could not change: ${{ list }} and ${{ more }} more. Their settings are back as they were.`
          : gt`Could not change: ${{ list }}. The settings are back as they were.`,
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
