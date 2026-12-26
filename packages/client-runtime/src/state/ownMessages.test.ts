import {
  CommandId,
  EnvironmentId,
  type MessageId,
  ProviderInstanceId,
  type RunId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentThreadShell, ThreadStructure } from "./models.ts";
import {
  resolveRetryTarget,
  resolveRewindTargets,
  retryTurn,
  rewindThread,
  sharesWorktree,
  withdrawQueuedMessage,
} from "./ownMessages.ts";
import { v2MessageRow, v2Now, v2Projection } from "./orchestrationV2TestFixtures.ts";

interface Turn {
  readonly status?: string;
  readonly message?: object;
}

/** One run per turn, each started by the person's message `m1`, `m2` and so on. */
function thread(turns: ReadonlyArray<Turn>, extra: object = {}) {
  return {
    ...v2Projection,
    runs: turns.map(({ status = "completed" }, index) => ({
      id: `r${index + 1}`,
      threadId: v2Projection.thread.id,
      ordinal: index + 1,
      status,
      rootNodeId: "root",
      providerThreadId: "provider",
      activeAttemptId: `a${index + 1}`,
      userMessageId: `m${index + 1}`,
      startedAt: status === "queued" ? null : v2Now,
      requestedAt: v2Now,
      completedAt: null,
    })),
    messages: turns.map(({ message }, index) => ({
      id: `m${index + 1}`,
      threadId: v2Projection.thread.id,
      runId: `r${index + 1}`,
      role: "user",
      createdBy: "user",
      text: `text ${index + 1}`,
      attachments: [],
      ...message,
    })),
    visibleTurnItems: turns.map((_, index) => v2MessageRow(`m${index + 1}`, index + 1)),
    ...extra,
  } as unknown as ThreadStructure;
}

describe("resolveRetryTarget", () => {
  it.each([
    ["a finished turn", thread([{}, {}]), "m2"],
    ["a failed turn", thread([{ status: "failed" }]), "m1"],
    ["a stopped turn", thread([{ status: "interrupted" }]), "m1"],
    ["a turn before one taken back", thread([{}, { status: "rolled_back" }]), null],
    ["a running turn", thread([{}, { status: "running" }]), null],
    ["a queued message", thread([{}, { status: "queued" }]), null],
    ["another person's message", thread([{ message: { senderSubject: "ola" } }]), null],
    ["a scheduled message", thread([{ message: { scheduledTaskId: "task" } }]), null],
    [
      "a turn the person steered",
      thread([{}], { visibleTurnItems: [v2MessageRow("m1", 1), v2MessageRow("steer", 2)] }),
      null,
    ],
    [
      "a turn a limit stopped",
      thread([{ status: "failed" }], {
        turnItems: [
          {
            id: "failure",
            type: "error",
            status: "failed",
            runId: "r1",
            nodeId: "root",
            ordinal: 2,
            updatedAt: v2Now,
            completedAt: v2Now,
            failure: { class: "usage_limit", message: "Limit", code: null },
          },
        ],
      }),
      null,
    ],
    [
      "Tet's conversation",
      thread([{}], { thread: { ...v2Projection.thread, applicationAgent: { agentId: "tet" } } }),
      null,
    ],
  ])("%s", (_, projection, expected) => {
    expect(resolveRetryTarget(projection)?.message.id ?? null).toBe(expected);
  });
});

it("sends a retried turn once, however often it is asked", async () => {
  const projection = thread([{}]);
  const accepted = new Set<string>();
  const refused = "Command x was previously rejected: provider off";
  const answers = [refused, "socket closed", null, null];
  const send = () =>
    retryTurn({
      environmentId: EnvironmentId.make("env"),
      thread: projection.thread,
      target: resolveRetryTarget(projection)!,
      context: undefined,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "new" },
      runtimeMode: projection.thread.runtimeMode,
      createdAt: "2026-06-20T00:00:00.000Z",
      setRuntimeMode: async () => AsyncResult.success(undefined),
      startTurn: async ({ input }) => {
        const answer = answers.shift();
        // The host may have taken a send whose answer was lost.
        if (answer !== refused) accepted.add(input.commandId!);
        return answer == null
          ? AsyncResult.success(undefined)
          : AsyncResult.failure(Cause.fail(new Error(answer)));
      },
    });
  // The first tap finds a refusal from before and then loses its answer.
  expect((await send())._tag).toBe("Failure");
  // Later taps meet the same stored refusal.
  answers.unshift(refused);
  expect((await send())._tag).toBe("Success");
  answers.unshift(refused);
  expect((await send())._tag).toBe("Success");
  expect(accepted.size).toBe(1);
  expect(resolveRetryTarget(projection)?.runId).toBe("r1" as RunId);
});

/** A thread whose turns each left a checkpoint, in a folder of its own. */
function rewindable(turns: ReadonlyArray<Turn>, extra: object = {}) {
  const base = thread(turns);
  const checkpoint = (ordinal: number) => ({
    id: `c${ordinal}`,
    threadId: base.thread.id,
    scopeId: "root",
    appRunOrdinal: ordinal === 0 ? null : ordinal,
    ordinalWithinScope: ordinal,
    status: "ready",
  });
  return {
    ...base,
    thread: { ...base.thread, activeProviderThreadId: "provider", worktreePath: "/worktree" },
    providerThreads: [{ id: "provider", providerSessionId: "session" }],
    providerSessions: [
      {
        id: "session",
        capabilities: {
          threads: { canRollbackThread: true },
          checkpointing: {
            providerRollbackReturnsSnapshot: true,
            providerCanRollbackConversation: true,
          },
          context: { canConsumeHandoffSummaries: false },
        },
      },
    ],
    providerTurns: turns.map((_, index) => ({
      providerThreadId: "provider",
      runAttemptId: `a${index + 1}`,
    })),
    checkpointScopes: [{ id: "root" }],
    checkpoints: [checkpoint(0), ...turns.map((_, index) => checkpoint(index + 1))],
    ...extra,
  } as unknown as ThreadStructure;
}

const boundaries = (projection: ThreadStructure) =>
  Object.fromEntries(
    [...resolveRewindTargets(projection)].map(([id, { checkpointId }]) => [id, checkpointId]),
  );

describe("resolveRewindTargets", () => {
  it("goes back to the last turn that is still in the conversation", () => {
    expect(boundaries(rewindable([{}, {}, {}]))).toEqual({ m1: "c0", m2: "c1", m3: "c2" });
    // The next message after a rewind continues from the kept turn, not from the one taken out.
    expect(boundaries(rewindable([{}, { status: "rolled_back" }, {}]))).toEqual({
      m1: "c0",
      m3: "c1",
    });
  });

  it("offers neither someone else's message nor a thread at work", () => {
    expect(boundaries(rewindable([{}, { message: { senderSubject: "ola" } }]))).toEqual({
      m1: "c0",
    });
    expect(boundaries(rewindable([{}, { status: "running" }]))).toEqual({});
  });

  it("offers files only where the snapshot from before the message can come back", () => {
    const files = (projection: ThreadStructure) =>
      resolveRewindTargets(projection).get("m1" as MessageId)?.files;
    const projection = rewindable([{}]);
    expect(files(projection)).toBe(true);
    expect(files({ ...projection, thread: { ...projection.thread, worktreePath: null } })).toBe(
      false,
    );
    expect(
      files({
        ...projection,
        checkpoints: projection.checkpoints.map((each) => ({ ...each, status: "missing" })),
      }),
    ).toBe(false);
  });
});

describe("withdrawQueuedMessage", () => {
  afterEach(() => void vi.useRealTimers());
  const setup = (copy: (() => Promise<string>) | null, cancelled = true) => {
    const calls: string[] = [];
    const outcome = withdrawQueuedMessage<string>({
      copy,
      cancel: async () => {
        calls.push("cancel");
        return cancelled
          ? AsyncResult.success(undefined)
          : AsyncResult.failure(Cause.fail(new Error("already runs")));
      },
      offer: (value) => calls.push(`offer ${value}`),
      discard: (value) => calls.push(`discard ${value}`),
    });
    return { calls, outcome };
  };

  it("removes a message once it has a copy, and offers that back", async () => {
    const { calls, outcome } = setup(async () => "copy");
    expect(await outcome).toEqual({ _tag: "Removed" });
    expect(calls).toEqual(["cancel", "offer copy"]);
  });

  it("discards the copy of a message the queue did not let go of", async () => {
    const { calls, outcome } = setup(async () => "copy", false);
    expect(await outcome).toEqual({ _tag: "Kept" });
    expect(calls).toEqual(["cancel", "discard copy"]);
  });

  it("leaves the queue alone when a file cannot be read, unless told to go without", async () => {
    const error = new Error("gone");
    const unreadable = setup(() => Promise.reject(error));
    expect(await unreadable.outcome).toEqual({ _tag: "Unreadable", error });
    expect(unreadable.calls).toEqual([]);

    const without = setup(null);
    expect(await without.outcome).toEqual({ _tag: "Removed" });
    expect(without.calls).toEqual(["cancel"]);
  });

  it("does not wait for a stuck file, and discards what comes late", async () => {
    vi.useFakeTimers();
    let finish = (_copy: string) => {};
    const { calls, outcome } = setup(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await vi.runAllTimersAsync();
    expect(await outcome).toEqual({ _tag: "Unreadable", error: null });
    finish("late");
    await vi.runAllTimersAsync();
    expect(calls).toEqual(["discard late"]);
  });
});

describe("sharesWorktree", () => {
  const shell = (id: string, extra: object = {}) =>
    ({
      environmentId: "env",
      id,
      worktreePath: "/worktree",
      lineage: { relationshipToParent: null },
      runtime: null,
      latestRun: null,
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      pendingBackgroundTasks: [],
      ...extra,
    }) as unknown as EnvironmentThreadShell;
  const subagent = { lineage: { relationshipToParent: "subagent" } };
  const sideChat = { lineage: { relationshipToParent: null, sideChat: true } };

  it.each([
    ["no other thread", [], false],
    ["a fork", [shell("fork")], true],
    ["a thread elsewhere", [shell("other", { worktreePath: "/other" })], false],
    ["an idle subagent and side chat", [shell("a", subagent), shell("b", sideChat)], false],
    ["a running subagent", [shell("a", { ...subagent, latestRun: { status: "running" } })], true],
    ["a side chat that asks", [shell("b", { ...sideChat, hasPendingApprovals: true })], true],
    [
      "a subagent with a background command",
      [shell("a", { ...subagent, pendingBackgroundTasks: [{ taskId: "task" }] })],
      true,
    ],
  ])("%s", (_, others, expected) => {
    expect(sharesWorktree(shell("thread"), [shell("thread"), ...others])).toBe(expected);
  });
});

describe("rewindThread", () => {
  const commandId = CommandId.make("rewind");
  const setup = (answer: "ok" | "lost" | "refused" | "changed", now = rewindable([{}, {}])) => {
    const registry = AtomRegistry.make();
    const before = rewindable([{}, {}]);
    let asked = 0;
    let lastInput: unknown;
    const threadAtom = Atom.make({ projection: now }).pipe(Atom.keepAlive);
    const outcome = rewindThread({
      registry,
      environmentId: EnvironmentId.make("env"),
      threadId: before.thread.id,
      threadAtom,
      target: resolveRewindTargets(before).get("m2" as MessageId)!,
      restoreFiles: false,
      commandId,
      revertCheckpoint: async (request) => {
        asked += 1;
        lastInput = request.input;
        return answer === "ok"
          ? AsyncResult.success(undefined)
          : AsyncResult.failure(
              Cause.fail(
                Object.assign(
                  new Error(
                    answer === "changed"
                      ? "The thread received another run before rollback."
                      : answer,
                  ),
                  {
                    _tag:
                      answer === "lost" ? "RpcClientError" : "OrchestrationDispatchCommandError",
                  },
                ),
              ),
            );
      },
    });
    const report = (thread: object, status: string) =>
      registry.set(threadAtom, {
        projection: {
          ...before,
          thread: { ...before.thread, rollbackRequestId: commandId, ...thread },
          runs: before.runs.map((run) => (run.id === "r2" ? { ...run, status } : run)),
        } as ThreadStructure,
      });
    return { outcome, report, asked: () => asked, lastInput: () => lastInput };
  };

  it.each(["ok", "lost"] as const)("waits for the thread itself (%s answer)", async (answer) => {
    const { outcome, report, lastInput } = setup(answer);
    report({}, "completed");
    report({ rollbackUnrestored: { requestId: commandId, repositories: ["docs"] } }, "rolled_back");
    expect(await outcome).toEqual({ _tag: "Done", unrestored: ["docs"] });
    expect(lastInput()).toMatchObject({ expectedLatestRunId: "r2" });
  });

  it.each([
    ["another turn finished", rewindable([{}, {}, {}])],
    ["a turn runs", rewindable([{}, { status: "running" }])],
    ["the message was taken back elsewhere", rewindable([{}, { status: "rolled_back" }])],
  ])("asks for nothing when %s since the person confirmed", async (_, now) => {
    const { outcome, asked } = setup("ok", now);
    expect(await outcome).toEqual({ _tag: "Changed" });
    expect(asked()).toBe(0);
  });

  it("treats a server stale-run rejection as Changed", async () => {
    const { outcome, lastInput } = setup("changed");
    expect(await outcome).toEqual({ _tag: "Changed" });
    expect(lastInput()).toMatchObject({ expectedLatestRunId: "r2" });
  });

  it("reports a refusal and a failed rollback", async () => {
    expect((await setup("refused").outcome)._tag).toBe("Failed");
    const failure = async (message: string) => {
      const { outcome, report } = setup("ok");
      report({ rollbackFailure: { requestId: commandId, message } }, "completed");
      return outcome;
    };
    expect(await failure("Git is busy.")).toEqual({
      _tag: "Failed",
      error: new Error("Git is busy."),
    });
    // Its English would follow the translated sentence that already says the same.
    expect(
      await failure("The provider could not roll back this conversation. Try again; and so on."),
    ).toEqual({ _tag: "Failed", error: null });
  });
});
