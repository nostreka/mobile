import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "../state/atom-registry";
import type { QueueItem } from "./spaceQueue";
import type { AnswerProblem } from "./useTaskBoard";

const UNDO_MS = 8_000;

/** An answer from the queue, for the line with Undo and for the list of answers. */
export interface QueueAnswer {
  /** Names what it answers: a task by its key, a question of a thread by its request. */
  readonly id: string;
  readonly item: QueueItem;
  /** The Space, not the project. */
  readonly spaceId: string;
  readonly title: string;
  readonly text: string;
}
interface Outgoing {
  readonly answer: QueueAnswer;
  readonly send: () => Promise<AnswerProblem | undefined>;
  readonly onFailed: (problem: AnswerProblem) => void;
}
interface QueueAnswers {
  readonly home: string | undefined;
  /** Waits for a moment in which the person can take it back. */
  readonly outgoing: Outgoing | null;
  /** What was answered here and may still be listed as waiting. */
  readonly answered: ReadonlySet<string>;
  /** Since the app started, the newest first. */
  readonly answers: readonly QueueAnswer[];
  readonly problems: ReadonlyMap<string, AnswerProblem>;
}
/** What the store needs from around it. */
interface QueueAnswersHost {
  readonly homeId: () => string | undefined;
  readonly refreshCatalog: () => Promise<unknown>;
  /** Calls back when the person puts the app away. Returns how to stop. */
  readonly watchApp: (onAway: () => void) => () => void;
}

/** Without a catalog nobody else has signed in, so what is here still counts. */
const isHome = (home: string | undefined, now: string | undefined) =>
  now === undefined || now === home;
export const ofHome = (state: QueueAnswers | null, home: string | undefined): QueueAnswers =>
  state && isHome(state.home, home)
    ? state
    : { home, outgoing: null, answered: new Set(), answers: [], problems: new Map() };

export function createQueueAnswers({ homeId, refreshCatalog, watchApp }: QueueAnswersHost) {
  const atom = Atom.make<QueueAnswers | null>(null).pipe(Atom.keepAlive);
  const read = () => ofHome(appAtomRegistry.get(atom), homeId());
  const update = (change: Partial<QueueAnswers>) =>
    appAtomRegistry.set(atom, { ...read(), ...change });
  const release = (id: string) =>
    new Set([...read().answered].filter((answered) => answered !== id));
  let stopWaiting = () => {};

  const takeBack = (answer: QueueAnswer) =>
    update({
      answered: release(answer.id),
      answers: read().answers.filter((given) => given !== answer),
    });

  const deliver = async ({ answer, send, onFailed }: Outgoing) => {
    const home = homeId();
    const problem = await send();
    // Another account has signed in since.
    if (!isHome(home, homeId())) return;
    if (problem) {
      takeBack(answer);
      update({ problems: new Map(read().problems).set(answer.item.key, problem) });
      onFailed(problem);
      return;
    }
    if (answer.item.kind !== "task") return;
    // The catalog counts the task until it is read again. The next question there is a new one.
    await refreshCatalog().catch(() => undefined);
    if (isHome(home, homeId())) update({ answered: release(answer.id) });
  };

  /** Sends the answer that still waits, as the person has moved on. */
  const sendOutgoing = () => {
    stopWaiting();
    const { outgoing } = read();
    if (!outgoing) return;
    update({ outgoing: null });
    void deliver(outgoing);
  };

  /** Takes the answer out of the queue at once and sends it when the time for Undo is over. */
  const giveAnswer = (outgoing: Outgoing) => {
    sendOutgoing();
    const { answered, answers, problems } = read();
    const { answer } = outgoing;
    update({
      outgoing,
      answered: new Set(answered).add(answer.id),
      answers: [answer, ...answers],
      problems: new Map([...problems].filter(([key]) => key !== answer.item.key)),
    });
    const timer = setTimeout(sendOutgoing, UNDO_MS);
    const stopWatching = watchApp(sendOutgoing);
    stopWaiting = () => {
      clearTimeout(timer);
      stopWatching();
    };
  };

  /** Puts the item back and returns it. Its draft never left. */
  const undoAnswer = () => {
    stopWaiting();
    const { outgoing } = read();
    if (outgoing) {
      update({ outgoing: null });
      takeBack(outgoing.answer);
    }
    return outgoing?.answer.item;
  };
  return { atom, read, giveAnswer, sendOutgoing, undoAnswer };
}
