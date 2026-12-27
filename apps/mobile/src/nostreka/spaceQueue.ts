import {
  buildPendingUserInputAnswers,
  normalizeSelectedOptionValues,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import * as DateTime from "effect/DateTime";
import type { TimelineRow } from "./shell";
import {
  isClosed,
  stageOf,
  taskKey,
  type BoardTask,
  type TaskBoard,
  type TaskStage,
} from "./taskBoard";
import type { TetWaitingItem } from "./tetClient";

/** Where the board itself shows what a decision is about, or that it has been made. */
const SETTLED_ON_BOARD: ReadonlySet<TaskStage> = new Set(["decide", "accept", "answered", "done"]);

/**
 * The decisions that the board does not show: in projects it does not hold, and proposals to close
 * a task that is still in another stage.
 */
export function decisionsOutsideBoard<
  T extends { readonly spaceId: string; readonly issue: string },
>(decisions: readonly T[], board: TaskBoard | undefined) {
  const shown = new Set(
    board?.tasks.filter((task) => SETTLED_ON_BOARD.has(stageOf(task))).map(taskKey),
  );
  return decisions.filter(
    ({ spaceId, issue }) => !shown.has(taskKey({ project: spaceId, ref: issue })),
  );
}

export type QueueKind = "decide" | "accept";
interface Queued {
  readonly key: string;
  /** Names the question, so that a new one in the same place is told apart. */
  readonly asked: string;
}
/** What waits for the person. `other` is answered elsewhere, and the queue leads there. */
export type QueueItem = Queued &
  (
    | { readonly kind: "task"; readonly task: BoardTask }
    | { readonly kind: "thread"; readonly row: TimelineRow }
    | { readonly kind: "other"; readonly item: TetWaitingItem }
  );

/** What the person put off, with the question each asked then. A new question comes back by itself. */
export type Postponed = ReadonlyMap<string, string>;

const since = (task: BoardTask) => task.at ?? task.updatedAt;

export const taskItem = (task: BoardTask): QueueItem => ({
  kind: "task",
  key: taskKey(task),
  asked: task.asked ?? "",
  task,
});

/** The tasks that wait for the person, the longest wait first, so that new ones join at the end. */
export const queueOf = (tasks: readonly BoardTask[], kind: QueueKind) =>
  tasks
    .filter((task) => !isClosed(task) && stageOf(task) === kind)
    .sort((a, b) => since(a).localeCompare(since(b)) || taskKey(a).localeCompare(taskKey(b)))
    .map(taskItem);

/** The ID of the request that a thread's list row waits with, which is its newest one. */
export const requestOf = ({ thread }: TimelineRow) => thread.source.pendingRuntimeRequest?.id ?? "";

export const threadItems = (rows: readonly TimelineRow[]): QueueItem[] =>
  rows
    .map((row) => {
      const at = row.thread.source.pendingRuntimeRequest?.createdAt;
      return { row, at: at ? DateTime.toEpochMillis(at) : row.time };
    })
    .sort((a, b) => a.at - b.at)
    .map(({ row }) => ({
      kind: "thread",
      key: JSON.stringify([row.thread.environmentId, row.thread.id]),
      asked: requestOf(row),
      row,
    }));

/** A decision shares its key with the task, which takes its place once the board has it. */
export const otherItem = (item: TetWaitingItem): QueueItem => ({
  kind: "other",
  key: item.kind === "decision" ? taskKey({ project: item.spaceId, ref: item.issue }) : item.id,
  asked: "",
  item,
});

export const isPostponed = ({ key, asked }: Queued, later: Postponed) => later.get(key) === asked;

/** The next item after `key` that is not put off, from the start again after the last one. */
export function nextInQueue<T extends Queued>(
  queue: readonly T[],
  key: string | undefined,
  later: Postponed,
): T | undefined {
  const index = queue.findIndex((item) => item.key === key);
  return [...queue.slice(index + 1), ...queue.slice(0, Math.max(index, 0))].find(
    (item) => !isPostponed(item, later),
  );
}

/** An answer that one tap gives. `value` is what goes to the agent. */
export interface Choice {
  readonly label: string;
  readonly value: string;
  readonly hint?: string | undefined;
  readonly preview?: string | undefined;
  readonly recommended: boolean;
}

const MARK = /\s*\((?:Recommended|Polecane)\)$/i;
/** A label without the words that the page shows as a mark. */
export const unmarked = (label: string) => label.replace(MARK, "") || label;

export const taskChoices = ({ options = [] }: Pick<BoardTask, "options">): Choice[] =>
  options.map(({ label, hint }, index) => ({
    label: unmarked(label),
    value: label,
    hint,
    recommended: index === 0 && options.length > 1,
  }));

export const questionChoices = ({ options }: ThreadUserInputQuestion): Choice[] =>
  options.map(({ label, value = label, description, preview }) => ({
    label: unmarked(label),
    value,
    hint: description === label ? undefined : description,
    preview,
    recommended: MARK.test(label),
  }));

/** An answer with what the person added to it. */
export const withNote = (answer: string, note: string) =>
  [answer, note.trim()].filter(Boolean).join("\n");

/** Whether the person can write to a question, beside its options or instead of them. */
export const takesWords = (question: ThreadUserInputQuestion) =>
  question.allowCustomAnswer !== false &&
  !(question.multiSelect && question.required && question.minSelections);

/**
 * What to send for the drafts, or null while a question still needs an answer. A provider takes
 * options or words, so options with a note go as words.
 */
export const answersOf = (
  questions: readonly ThreadUserInputQuestion[],
  drafts: Readonly<Record<string, PendingUserInputDraftAnswer>>,
) =>
  buildPendingUserInputAnswers(
    questions,
    Object.fromEntries(
      questions.map((question) => {
        const { customAnswer = "", selectedOptionValues } = drafts[question.id] ?? {};
        const selected = normalizeSelectedOptionValues(question, selectedOptionValues);
        if (!selected.length) return [question.id, { customAnswer }];
        if (!customAnswer.trim() || !takesWords(question))
          return [question.id, { selectedOptionValues: selected }];
        const labels = question.options
          .filter(({ label, value = label }) => selected.includes(value))
          .map(({ label }) => label);
        return [question.id, { customAnswer: withNote(labels.join("\n"), customAnswer) }];
      }),
    ),
  );

// A sentence ends before a space and a new beginning, so "alpha.110" and "np. tak" stay whole.
const SENTENCE_END = /(?<=[.!?…]["”»)]*)\s+(?=["„“«(]*[\p{Lu}\p{N}])|\n+/u;
const isQuestion = (sentence: string) => /\?["”»)]*$/.test(sentence);

export interface TaskQuestion {
  readonly before: string;
  readonly question: string;
  readonly after: string;
}

/**
 * Finds the question itself, which agents write in `next` or at the end of `text`. All other words
 * stay around it in their order. Without a question, `next` is what the person has to answer.
 */
export function questionOf({
  text = "",
  next = "",
}: Pick<BoardTask, "text" | "next">): TaskQuestion {
  const parts = [text, next].map((part) => part.trim().split(SENTENCE_END).filter(Boolean));
  const [said = [], asked = []] = parts;
  const sentences = [...said, ...asked];
  const inNext = asked.findIndex(isQuestion);
  const start = inNext >= 0 ? said.length + inNext : said.findLastIndex(isQuestion);
  if (start < 0)
    return next.trim()
      ? { before: text.trim(), question: next.trim(), after: "" }
      : { before: "", question: text.trim(), after: "" };
  let first = start;
  let last = start;
  while (first > 0 && isQuestion(sentences[first - 1]!)) first--;
  while (last + 1 < sentences.length && isQuestion(sentences[last + 1]!)) last++;
  const join = (from: number, to?: number) => sentences.slice(from, to).join(" ");
  return { before: join(0, first), question: join(first, last + 1), after: join(last + 1) };
}
