import { isClosed, stageOf, taskKey, type BoardTask, type TaskBoard } from "./taskBoard";

/** Archived projects and projects the home couldn't read have no queue on the board. */
export function decisionsOutsideBoard<T extends { readonly spaceId: string }>(
  decisions: readonly T[],
  board: TaskBoard | undefined,
) {
  if (!board) return decisions;
  const covered = new Set(board.projects.map(({ id }) => id));
  return decisions.filter(({ spaceId }) => !covered.has(spaceId));
}

export type QueueKind = "decide" | "accept";
/** Tasks the person put off, with the question each asked then. A new question comes back by itself. */
export type Postponed = ReadonlyMap<string, string>;

const since = (task: BoardTask) => task.at ?? task.updatedAt;

/** The tasks that wait for the person, the longest wait first, so that new ones join at the end. */
export const queueOf = (tasks: readonly BoardTask[], kind: QueueKind) =>
  tasks
    .filter((task) => !isClosed(task) && stageOf(task) === kind)
    .sort((a, b) => since(a).localeCompare(since(b)) || taskKey(a).localeCompare(taskKey(b)));

export const isPostponed = (task: BoardTask, later: Postponed) =>
  later.get(taskKey(task)) === (task.asked ?? "");

/** The next task after `key` that is not put off, from the start again after the last one. */
export function nextInQueue(
  queue: readonly BoardTask[],
  key: string | undefined,
  later: Postponed,
): BoardTask | undefined {
  const index = queue.findIndex((task) => taskKey(task) === key);
  return [...queue.slice(index + 1), ...queue.slice(0, Math.max(index, 0))].find(
    (task) => !isPostponed(task, later),
  );
}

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
