import {
  type CheckpointId,
  type CheckpointScopeId,
  CommandId,
  type EnvironmentId,
  MessageId,
  type ModelSelection,
  type OrchestrationMessageContext,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type RunId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { stripAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@t3tools/shared/usageLimits";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type {
  RevertThreadCheckpointInput,
  SetThreadRuntimeModeInput,
  StartThreadTurnInput,
} from "../operations/index.ts";
import { withoutVoiceReferences } from "../userMessage.ts";
import {
  type EnvironmentThreadShell,
  type ThreadStructure,
  type ThreadStructureRuntime,
  threadRuntimeIsActive,
} from "./models.ts";
import { type AtomCommandResult, squashAtomCommandFailure } from "./runtime.ts";
import { deriveThreadStructureRuntime } from "./threadExecution.ts";
import { shouldRetryThreadOutboxDelivery } from "./threadOutbox.ts";
import { repositoryCheckpointScopeIds, rewindFileRestore } from "./threadRepositories.ts";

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

/** The copy that trying again sends. */
export const retriedMessageId = (target: RetryTarget) =>
  MessageId.make(`retried:${target.attempt}`);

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
          messageId: retriedMessageId(target),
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

/** The answer was lost, so the message may be there. Trying again is safe either way. */
export const isUnconfirmedSend = shouldRetryThreadOutboxDelivery;

const wasRejectedBefore = (error: unknown) =>
  error instanceof Error && error.message.includes(" was previously rejected: ");

/** A sent message as a draft can hold it: without the text the app adds for its attachments. */
export function messageForDraft(
  message: Pick<OrchestrationV2ConversationMessage, "text" | "context" | "attachments">,
) {
  const written = stripAttachmentOnlyBootstrapPrompt(message.text);
  return {
    text: withoutVoiceReferences(written, message.context, message.attachments),
    context: message.context,
    attachments: message.attachments,
  };
}

export interface RewindTarget {
  readonly runId: RunId;
  /** The last turn the rewind takes out, and the host does it for all of them at once. */
  readonly latestRunId: RunId;
  readonly message: OrchestrationV2ConversationMessage;
  readonly checkpointId: CheckpointId;
  readonly scopeId: CheckpointScopeId;
  /** The files from before the message can be put back too. */
  readonly files: boolean;
}

const NO_REWIND_TARGETS: ReadonlyMap<MessageId, RewindTarget> = new Map();

/** The person's messages the thread can go back to, each to the turn that came before it. */
export function resolveRewindTargets(projection: Projection): ReadonlyMap<MessageId, RewindTarget> {
  const { thread, checkpoints } = projection;
  const provider = projection.providerThreads.find(
    ({ id }) => id === thread.activeProviderThreadId,
  );
  if (!provider?.providerSessionId || threadIsClosed(projection) || hasUnfinishedRun(projection))
    return NO_REWIND_TARGETS;
  const capabilities = projection.providerSessions.find(
    ({ id }) => id === provider.providerSessionId,
  )?.capabilities;
  if (
    !capabilities?.threads.canRollbackThread ||
    !capabilities.checkpointing.providerRollbackReturnsSnapshot ||
    !(
      capabilities.checkpointing.providerCanRollbackConversation ||
      capabilities.context.canConsumeHandoffSummaries
    )
  )
    return NO_REWIND_TARGETS;
  const repositories = repositoryCheckpointScopeIds(projection.checkpointScopes);
  const boundaries = new Map(
    checkpoints
      .filter(
        (checkpoint) =>
          checkpoint.threadId === thread.id &&
          checkpoint.status !== "stale" &&
          !repositories.has(checkpoint.scopeId) &&
          (checkpoint.appRunOrdinal !== null || checkpoint.ordinalWithinScope === 0),
      )
      .map((checkpoint) => [checkpoint.appRunOrdinal ?? 0, checkpoint]),
  );
  const providerAttempts = new Set(
    projection.providerTurns
      .filter((turn) => turn.providerThreadId === provider.id)
      .map((turn) => turn.runAttemptId),
  );
  const messages = new Map(projection.messages.map((message) => [message.id, message]));
  const targets = new Map<MessageId, RewindTarget>();
  const runs = conversationRuns(projection);
  const latestRunId = runs.at(-1)?.id;
  let previous: OrchestrationV2Run | undefined;
  for (const run of runs) {
    const checkpoint = boundaries.get(previous?.ordinal ?? 0);
    const message = messages.get(run.userMessageId);
    if (
      latestRunId !== undefined &&
      checkpoint !== undefined &&
      run.providerThreadId === provider.id &&
      (previous === undefined || providerAttempts.has(previous.activeAttemptId)) &&
      startsWithOwnMessage(run, message)
    ) {
      targets.set(message.id, {
        runId: run.id,
        latestRunId,
        message,
        checkpointId: checkpoint.id,
        scopeId: checkpoint.scopeId,
        files:
          thread.worktreePath !== null &&
          rewindFileRestore({ projection, checkpoint, taskFolder: null }) === "files",
      });
    }
    previous = run;
  }
  return targets;
}

const UNDO_COPY_WAIT_MS = 30_000;

export type WithdrawOutcome =
  | { readonly _tag: "Removed" }
  /** The queue still has the message, or it already runs. */
  | { readonly _tag: "Kept" }
  /** Nothing was removed, because Undo could not bring the message back. */
  | { readonly _tag: "Unreadable"; readonly error: unknown };

/** Takes a message out of the queue only once there is a copy of it to offer back. */
export async function withdrawQueuedMessage<Copy>(input: {
  /** Null when the message is not to be offered back. */
  readonly copy: (() => Promise<Copy>) | null;
  readonly cancel: () => Promise<AtomCommandResult<unknown, unknown>>;
  readonly offer: (copy: Copy) => void;
  readonly discard: (copy: Copy) => void;
}): Promise<WithdrawOutcome> {
  if (input.copy === null) {
    return { _tag: (await input.cancel())._tag === "Success" ? "Removed" : "Kept" };
  }
  const copying = input.copy();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const copied = await Promise.race([
    copying.then(
      (copy) => ({ copy }),
      (error: unknown) => ({ error }),
    ),
    // A file that never finishes loading must not hold the queue.
    new Promise<null>((resolve) => {
      // oxlint-disable-next-line effecttsgo/global-timers -- Both apps call this outside an Effect runtime.
      timer = setTimeout(() => resolve(null), UNDO_COPY_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  if (copied === null) {
    void copying.then(input.discard, () => undefined);
    return { _tag: "Unreadable", error: null };
  }
  if ("error" in copied) return { _tag: "Unreadable", error: copied.error };
  if ((await input.cancel())._tag === "Success") {
    input.offer(copied.copy);
    return { _tag: "Removed" };
  }
  input.discard(copied.copy);
  return { _tag: "Kept" };
}

const isWorking = (thread: EnvironmentThreadShell) =>
  threadRuntimeIsActive(thread.runtime) ||
  UNFINISHED_RUN_STATUSES.has(thread.latestRun?.status ?? "") ||
  thread.hasPendingApprovals ||
  thread.hasPendingUserInput ||
  thread.pendingBackgroundTasks.length > 0;

/** Another thread works in the same folder, so the host will not put its files back. */
export function sharesWorktree(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "worktreePath">,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): boolean {
  return threads.some(
    (other) =>
      other.environmentId === thread.environmentId &&
      other.id !== thread.id &&
      other.worktreePath === thread.worktreePath &&
      // The host allows these two while they are idle.
      ((other.lineage.relationshipToParent !== "subagent" && other.lineage.sideChat !== true) ||
        isWorking(other)),
  );
}

/** Both go back to the same place and take the same turns out. */
export function isSameRewind(left: RewindTarget | undefined, right: RewindTarget): boolean {
  return (
    left?.runId === right.runId &&
    left.latestRunId === right.latestRunId &&
    left.checkpointId === right.checkpointId
  );
}

export type RewindOutcome =
  /** The thread is no longer what the person confirmed, so nothing was asked. */
  | { readonly _tag: "Changed" }
  | { readonly _tag: "Done"; readonly unrestored: ReadonlyArray<string> }
  /** The error is null when the host gave no reason. */
  | { readonly _tag: "Failed"; readonly error: unknown }
  /** No answer in time: the thread may still go back. */
  | { readonly _tag: "Unconfirmed" };

const REWIND_TIMEOUT_MS = 60_000;
/** Hosts fill in this English sentence when they have no reason to give. */
const NO_ROLLBACK_REASON = "The provider could not roll back this conversation.";
/** Server rejection when another run arrived between confirmation and dispatch. */
const ROLLBACK_THREAD_CHANGED = "The thread received another run before rollback.";

/** Takes the thread back to just before the message. The caller has already saved its draft. */
export function rewindThread<E>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadAtom: Atom.Atom<{ readonly projection: Projection } | null>;
  /** What the person saw and confirmed. */
  readonly target: RewindTarget;
  readonly restoreFiles: boolean;
  readonly commandId: CommandId;
  readonly revertCheckpoint: Command<RevertThreadCheckpointInput, E>;
}): Promise<RewindOutcome> {
  const { registry, threadAtom, target, commandId, threadId } = input;
  // Saving the draft took time, and a turn that finished meanwhile would go out with the rest.
  const now = registry.get(threadAtom)?.projection;
  if (!now || !isSameRewind(resolveRewindTargets(now).get(target.message.id), target))
    return Promise.resolve({ _tag: "Changed" });
  return new Promise((resolve) => {
    let done = false;
    const finish = (outcome: RewindOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      resolve(outcome);
    };
    // The host only acknowledges the request. What became of it arrives with the thread.
    const inspect = () => {
      const projection = registry.get(threadAtom)?.projection;
      if (!projection) return;
      const { rollbackFailure, rollbackRequestId, rollbackUnrestored } = projection.thread;
      if (rollbackFailure?.requestId === commandId) {
        const { message } = rollbackFailure;
        finish({
          _tag: "Failed",
          error: message.startsWith(NO_ROLLBACK_REASON) ? null : new Error(message),
        });
      } else if (
        rollbackRequestId === commandId &&
        !projection.runs.some(
          ({ id, status }) => id === target.latestRunId && status !== "rolled_back",
        )
      ) {
        finish({
          _tag: "Done",
          unrestored:
            rollbackUnrestored?.requestId === commandId ? rollbackUnrestored.repositories : [],
        });
      }
    };
    // oxlint-disable-next-line effecttsgo/global-timers -- Both apps call this outside an Effect runtime.
    const timer = setTimeout(() => finish({ _tag: "Unconfirmed" }), REWIND_TIMEOUT_MS);
    const unsubscribe = registry.subscribe(threadAtom, inspect);
    void input
      .revertCheckpoint({
        environmentId: input.environmentId,
        input: {
          commandId,
          threadId,
          scopeId: target.scopeId,
          checkpointId: target.checkpointId,
          restoreFiles: input.restoreFiles,
          expectedLatestRunId: target.latestRunId,
        },
      })
      .then((result) => {
        if (result._tag === "Success") return inspect();
        const error = squashAtomCommandFailure(result);
        if (
          typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof error.message === "string" &&
          error.message.includes(ROLLBACK_THREAD_CHANGED)
        ) {
          finish({ _tag: "Changed" });
          return;
        }
        // A lost answer says nothing about the request, so the thread decides.
        if (!shouldRetryThreadOutboxDelivery(error)) finish({ _tag: "Failed", error });
      });
  });
}
