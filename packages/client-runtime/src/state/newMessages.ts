import { isThreadMoveMessage, type MessageId, type RunId } from "@t3tools/contracts";
import { msg, part, plural } from "gt-i18n";
import * as DateTime from "effect/DateTime";
import type { Atom, AtomRegistry } from "effect/reactivity";

import { resolveUserMessagePresentation } from "../userMessage.ts";
import type { ThreadStructure } from "./models.ts";

export interface IncomingMessage {
  readonly id: MessageId;
  /** When it reached the thread, in epoch milliseconds. */
  readonly at: number;
}

export interface IncomingMessages {
  readonly messages: ReadonlyArray<IncomingMessage>;
  /** The oldest loaded entry, of any kind; earlier ones may still load. */
  readonly oldestAt: number | null;
  /** That entry's message, when it is one. */
  readonly oldestId: MessageId | null;
}

/** The time a person spent away from a thread, in epoch milliseconds. */
export interface ThreadAbsence {
  readonly since: number;
  /** Their return. What arrives later they watch arrive. */
  readonly until: number;
}

interface VisitedThread {
  /** Absent from hosts that do not record visits. */
  readonly lastVisitedAt?: string | null | undefined;
}

/** Ends when the screen opened, though the thread itself can become known later. */
export function absenceBefore(openedAt: number, thread: VisitedThread): ThreadAbsence | null {
  if (thread.lastVisitedAt === undefined) return null;
  const since = thread.lastVisitedAt === null ? 0 : Date.parse(thread.lastVisitedAt);
  return { since, until: openedAt };
}

/**
 * Calls back once, as soon as the thread and with it its last visit is known. A cold start opens
 * a thread before that, and this opening may only be recorded as a visit afterwards.
 */
export function onFirstKnown<Thread>(
  registry: AtomRegistry.AtomRegistry,
  threadAtom: Atom.Atom<Thread | null>,
  onKnown: (thread: Thread) => void,
): () => void {
  let known = false;
  let unsubscribe = () => {};
  unsubscribe = registry.subscribe(
    threadAtom,
    (thread) => {
      if (known || thread === null) return;
      known = true;
      unsubscribe();
      onKnown(thread);
    },
    { immediate: true },
  );
  // An answer during the subscription itself came before there was anything to end.
  if (known) unsubscribe();
  return () => {
    known = true;
    unsubscribe();
  };
}

export interface NewMessages {
  readonly id: MessageId;
  readonly count: number;
  /** Earlier history that has not loaded can hold more of them. */
  readonly more: boolean;
}

export const NO_INCOMING_MESSAGES: IncomingMessages = {
  messages: [],
  oldestAt: null,
  oldestId: null,
};

const ACTIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/**
 * What others said in the thread: finished answers, and messages from agents and other people.
 * Not the person's own words, scheduled prompts, steps, or remarks an agent makes while it works.
 */
export function resolveIncomingMessages(
  projection: Pick<ThreadStructure, "thread" | "runs" | "messages" | "visibleTurnItems">,
): IncomingMessages {
  const runs = new Map(projection.runs.map((run) => [run.id, run]));
  const messages = new Map(projection.messages.map((message) => [message.id, message]));
  const waiting = new Set(
    projection.runs
      .filter((run) => run.status === "queued" || (run.status === "cancelled" && !run.startedAt))
      .map((run) => run.userMessageId),
  );
  const items = projection.visibleTurnItems
    .filter((row) => row.sourceThreadId === projection.thread.id)
    .map((row) => row.item);
  const answers = new Map<RunId, MessageId>();
  for (const item of items) {
    if (item.type === "assistant_message" && item.runId !== null)
      answers.set(item.runId, item.messageId);
  }
  const incoming = new Map<MessageId, IncomingMessage>();
  for (const item of items) {
    if (item.type === "assistant_message") {
      if (item.streaming) continue;
      const run = item.runId === null ? undefined : runs.get(item.runId);
      const ended = run !== undefined && !ACTIVE_RUN_STATUSES.has(run.status);
      const isAnswer = ended && answers.get(run.id) === item.messageId;
      // While the turn runs, only a marked answer is known not to become part of its work.
      const isMarked = item.delivery === "async" || (!ended && isAnswerPhase(item.phase));
      if (run !== undefined && !isAnswer && !isMarked) continue;
      // The host counts an answer as unread from the end of its turn.
      const at = (isAnswer && run?.completedAt) || item.completedAt || item.startedAt;
      if (at) incoming.set(item.messageId, { id: item.messageId, at: DateTime.toEpochMillis(at) });
    } else if (
      item.type === "user_message" &&
      !waiting.has(item.messageId) &&
      !isThreadMoveMessage({ id: item.messageId, linkedSender: item.linkedSender })
    ) {
      const message = messages.get(item.messageId);
      const { attribution } = resolveUserMessagePresentation({
        ...item,
        id: item.messageId,
        role: "user",
      });
      const fromOthers =
        attribution === "guest" ||
        attribution === "agent" ||
        (attribution === null && message?.senderSubject !== undefined);
      const at = message?.createdAt ?? item.startedAt;
      if (fromOthers && at)
        incoming.set(item.messageId, { id: item.messageId, at: DateTime.toEpochMillis(at) });
    }
  }
  const oldest = items.find((item) => item.startedAt !== null)?.startedAt;
  const first = items[0];
  return {
    messages: [...incoming.values()],
    oldestAt: oldest ? DateTime.toEpochMillis(oldest) : null,
    oldestId: first && "messageId" in first ? first.messageId : null,
  };
}

const isAnswerPhase = (phase: string | undefined) =>
  phase === "final_answer" || phase === "partial_answer";

export function newMessagesSince(
  { messages, oldestAt, oldestId }: IncomingMessages,
  { since, until }: ThreadAbsence,
  hasMoreHistory: boolean,
): NewMessages | null {
  const missed = messages.filter(({ at }) => at > since && at <= until);
  const first = missed[0];
  if (first === undefined) return null;
  // A line above everything there is separates nothing.
  if (!hasMoreHistory && first.id === oldestId) return null;
  return {
    id: first.id,
    count: missed.length,
    more: hasMoreHistory && oldestAt !== null && oldestAt > since,
  };
}

export const newMessagesLabel = ({ count, more }: NewMessages) =>
  more
    ? msg`${plural(
        { count },
        {
          one: part`More than ${{ count }} new message`,
          other: part`More than ${{ count }} new messages`,
        },
      )}`
    : msg`${plural(
        { count },
        { one: part`${{ count }} new message`, other: part`${{ count }} new messages` },
      )}`;
