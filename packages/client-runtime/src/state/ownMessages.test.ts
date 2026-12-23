import { EnvironmentId, ProviderInstanceId, type RunId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { ThreadStructure } from "./models.ts";
import { resolveRetryTarget, retryTurn } from "./ownMessages.ts";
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
