import {
  CommandId,
  type EnvironmentId,
  MessageId,
  type ModelSelection,
  type OrchestrationMessageContext,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type RunId,
  type RuntimeMode,
} from "@t3tools/contracts";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";

import type { SetThreadRuntimeModeInput, StartThreadTurnInput } from "../operations/index.ts";
import type { ThreadStructure, ThreadStructureRuntime } from "./models.ts";
import { type AtomCommandResult, squashAtomCommandFailure } from "./runtime.ts";
import { deriveThreadStructureRuntime } from "./threadExecution.ts";

type Projection = ThreadStructure;

const UNFINISHED_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);
const RETRYABLE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
]);

/**
 * Words the person typed as a message. The host names a sender only when it is someone other than
 * its owner, and an answer belongs to the question it closed.
 */
export function isOwnMessage(message: OrchestrationV2ConversationMessage): boolean {
  return (
    message.role === "user" &&
    message.createdBy === "user" &&
    message.senderSubject === undefined &&
    message.context?.guest === undefined &&
    message.scheduledTaskId === undefined &&
    message.notification === undefined &&
    message.delegatedCompletion === undefined &&
    message.senderThreadId === undefined &&
    message.linkedSender === undefined &&
    message.idleCompaction === undefined &&
    message.workflowScript !== true &&
    !message.id.startsWith("async-answer:")
  );
}

function startsWithOwnMessage(
  run: OrchestrationV2Run,
  message: OrchestrationV2ConversationMessage | undefined,
): message is OrchestrationV2ConversationMessage {
  return (
    run.delegatedTaskId === undefined &&
    message !== undefined &&
    (message.runId === null || message.runId === run.id) &&
    isOwnMessage(message)
  );
}

/** Runs that are still part of the conversation: a rewind or a withdrawal takes its run out. */
function conversationRuns(projection: Pick<Projection, "runs" | "thread">) {
  return projection.runs
    .filter(
      (run) =>
        run.threadId === projection.thread.id &&
        run.status !== "rolled_back" &&
        (run.status !== "cancelled" || run.startedAt !== null),
    )
    .sort((left, right) => left.ordinal - right.ordinal);
}

/** The last message in the thread itself, from anyone, without those withdrawn from the queue. */
function lastSentMessageId(projection: Projection): MessageId | undefined {
  const withdrawn = new Set(
    projection.runs
      .filter((run) => run.status === "cancelled" && run.startedAt === null)
      .map((run) => run.userMessageId),
  );
  const last = projection.visibleTurnItems.findLast(
    ({ item, sourceThreadId }) =>
      sourceThreadId === projection.thread.id &&
      item.type === "user_message" &&
      !withdrawn.has(item.messageId),
  );
  return last?.item.type === "user_message" ? last.item.messageId : undefined;
}

const isUsageLimit = (runtime: Pick<ThreadStructureRuntime, "lastErrorClass" | "lastErrorCode">) =>
  runtime.lastErrorClass === "usage_limit" ||
  // Older hosts report the limits of a shared ChatGPT plan as provider errors.
  runtime.lastErrorCode === CHATGPT_USAGE_LIMIT_CODE ||
  runtime.lastErrorCode === CHATGPT_WORKSPACE_USAGE_LIMIT_CODE;

const hasUnfinishedRun = ({ thread, runs }: Pick<Projection, "thread" | "runs">) =>
  runs.some((run) => run.threadId === thread.id && UNFINISHED_RUN_STATUSES.has(run.status));

// Tet's conversation has actions of its own, which go through its home.
const threadIsClosed = ({ thread }: Projection) =>
  thread.archivedAt !== null ||
  thread.deletedAt !== null ||
  thread.applicationAgent?.agentId === "tet";

export interface RetryTarget {
  readonly runId: RunId;
  readonly message: OrchestrationV2ConversationMessage;
  /** One per ended turn, so a second tap or a lost acknowledgement never sends twice. */
  readonly attempt: string;
}

/** The person's last message, when its turn ended and can go out again as it was. */
export function resolveRetryTarget(projection: Projection): RetryTarget | null {
  const { thread } = projection;
  if (threadIsClosed(projection) || hasUnfinishedRun(projection)) return null;
  const latest = conversationRuns(projection).at(-1);
  if (latest === undefined || !RETRYABLE_RUN_STATUSES.has(latest.status)) return null;
  const message = projection.messages.find(({ id }) => id === latest.userMessageId);
  if (!startsWithOwnMessage(latest, message)) return null;
  // Words that steered the turn came later, and sending only the first ones would drop them.
  if (lastSentMessageId(projection) !== message.id) return null;
  // A limit has its own ways on: resume when it resets, or snooze until then.
  const runtime = deriveThreadStructureRuntime(projection);
  if (runtime?.status === "failed" && isUsageLimit(runtime)) return null;
  // Going back past the new turn makes the old one the last again, and a new attempt is then meant.
  return {
    runId: latest.id,
    message,
    attempt: `${thread.id}:${latest.id}:${thread.rollbackRequestId ?? ""}`,
  };
}

type Command<Input, E> = (request: {
  readonly environmentId: EnvironmentId;
  readonly input: Input;
}) => Promise<AtomCommandResult<unknown, E>>;

const MAX_REJECTED_RETRIES = 5;

/** Sends the person's message again; resolves to the first failed command, or the sent turn. */
export async function retryTurn<E>(input: {
  readonly environmentId: EnvironmentId;
  readonly thread: Pick<Projection["thread"], "id" | "runtimeMode" | "interactionMode">;
  readonly target: RetryTarget;
  readonly context: OrchestrationMessageContext | undefined;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly createdAt: string;
  readonly setRuntimeMode: Command<SetThreadRuntimeModeInput, E>;
  readonly startTurn: Command<StartThreadTurnInput, E>;
}): Promise<AtomCommandResult<unknown, E>> {
  const { environmentId, thread, target, runtimeMode, context } = input;
  // A turn runs with the thread's saved permissions, not with those its message names.
  if (runtimeMode !== thread.runtimeMode) {
    const saved = await input.setRuntimeMode({
      environmentId,
      input: { threadId: thread.id, runtimeMode, createdAt: input.createdAt },
    });
    if (saved._tag === "Failure") return saved;
  }
  const send = (rejected: number) =>
    input.startTurn({
      environmentId,
      input: {
        commandId: CommandId.make(
          `retry:${target.attempt}${rejected === 0 ? "" : `:${String(rejected)}`}`,
        ),
        creationSource: "mobile",
        threadId: thread.id,
        message: {
          messageId: MessageId.make(`retried:${target.attempt}`),
          role: "user",
          text: target.message.text,
          attachments: target.message.attachments,
          ...(context === undefined ? {} : { context }),
        },
        modelSelection: input.modelSelection,
        runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "start",
      },
    });
  let result = await send(0);
  // The host repeats its answer to a known command. A refusal sent nothing, so this tap may ask anew.
  for (let rejected = 1; rejected <= MAX_REJECTED_RETRIES; rejected++) {
    if (result._tag === "Success" || !wasRejectedBefore(squashAtomCommandFailure(result))) break;
    result = await send(rejected);
  }
  return result;
}

const wasRejectedBefore = (error: unknown) =>
  error instanceof Error && error.message.includes(" was previously rejected: ");
