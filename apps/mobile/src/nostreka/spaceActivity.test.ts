import {
  EnvironmentId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import { expect, it } from "vite-plus/test";
import { draftSpaceId, isProjectlessDraftKey, spaceDraftKey } from "../state/new-task-draft-key";
import { makeThreadShellFixture } from "../test-fixtures";
import { timeline } from "./shell";
import {
  activityLine,
  mixTasks,
  readyQuestion,
  spaceThreads,
  type SpaceProjectTasks,
} from "./spaceActivity";

const NOW = "2026-01-02T00:00:00Z";

it("puts each thread in one section and calls nothing finished that may still run", () => {
  const at = "2026-01-01T10:00:00Z";
  const fixture = makeThreadShellFixture();
  const run = {
    runId: RunId.make("run"),
    status: "completed" as const,
    requestedAt: at,
    startedAt: at,
    completedAt: at,
    assistantMessageId: null,
  };
  const running = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: fixture.providerInstanceId,
    providerName: null,
    lastError: null,
    updatedAt: at,
  };
  const failed = { ...run, status: "failed" as const };
  const thread = (id: string, over: Partial<typeof fixture>, host = "awake") =>
    makeThreadShellFixture({
      id: ThreadId.make(id),
      environmentId: EnvironmentId.make(host),
      ...over,
    });
  const rows = timeline(
    [
      thread("read", { latestRun: run }),
      thread("unread", { latestRun: run, lastVisitedAt: "2026-01-01T09:00:00Z" }),
      thread("failed", { latestRun: failed, runtime: { ...running, status: "failed" } }),
      thread("asks now", {
        remoteWorking: true,
        hasPendingUserInput: true,
        latestUserMessageAt: "2026-01-01T12:00:00Z",
      }),
      thread("asked when settled", {
        settledOverride: "settled",
        hasPendingApprovals: true,
        latestUserMessageAt: "2026-01-01T11:00:00Z",
      }),
      thread("running", { runtime: running }),
      thread("asleep mid-run", { runtime: running }, "asleep"),
      thread("settled", { latestRun: run, settledOverride: "settled" }),
      thread("snoozed", { latestRun: run, snoozedUntil: "2026-02-01T00:00:00Z" }),
    ],
    "all",
    (id) => (id === "asleep" ? "cached" : "live"),
  ).rows;
  const sections = spaceThreads(rows, NOW);
  const ids = (key: keyof typeof sections) => sections[key].map((row) => String(row.thread.id));
  expect(ids("asking")).toEqual(["asked when settled", "asks now"]);
  expect(ids("working").sort()).toEqual(["asleep mid-run", "running"]);
  expect(ids("finished")).toEqual(["failed", "unread", "read"]);
});

it("says what a thread does now, not how it answered the request before", () => {
  const items = (...said: Array<readonly ["user" | "agent" | "assistant", string]>) =>
    said.map(([by, text]) => ({
      item:
        by === "assistant"
          ? { type: "assistant_message", text }
          : { type: "user_message", createdBy: by, text },
    })) as unknown as OrchestrationV2ThreadProjection["visibleTurnItems"];
  const answered = [
    ["user", "Which icon?"],
    ["assistant", "## The **old** one\n\nIt reads better."],
  ] as const;
  expect(activityLine(items(...answered, ["agent", "<wake>"]))).toBe("The old one");
  expect(activityLine(items(...answered, ["user", "Move the icons"]))).toBe("Move the icons");
});

it("offers answers on the page only when one tap answers the whole request", () => {
  const question = {
    id: "q",
    header: "Question",
    question: "Ship it?",
    options: [{ label: "Yes", description: "Now" }],
    multiSelect: false,
  };
  const request: ThreadPendingUserInput = {
    requestId: RuntimeRequestId.make("r"),
    createdAt: NOW,
    questions: [question],
    responseCapability: "live",
    dismissible: true,
  };
  expect(readyQuestion(request)).toBe(question);
  for (const change of [
    { responseCapability: "not_resumable" as const },
    { questions: [question, { ...question, id: "second" }] },
    { questions: [{ ...question, multiSelect: true }] },
    { questions: [{ ...question, options: [] }] },
    { questions: [{ ...question, options: [{ ...question.options[0]!, preview: "diff" }] }] },
  ])
    expect(readyQuestion({ ...request, ...change })).toBeNull();
});

it("lets projects take turns, so a large one does not hide the others", () => {
  const project = (id: string, refs: string[]): SpaceProjectTasks => ({
    id,
    name: id,
    open: refs.length,
    inProgress: refs.map((ref) => ({ ref, title: ref })),
    ready: [],
    closed: [],
    truncated: false,
  });
  const mixed = mixTasks([project("a", ["a1", "a2", "a3"]), project("b", ["b1"])], "inProgress");
  expect(mixed.map(({ task, project: { id } }) => [id, task.ref])).toEqual([
    ["a", "a1"],
    ["b", "b1"],
    ["a", "a2"],
    ["a", "a3"],
  ]);
});

it("keeps the Space of a message typed on its page, wherever the draft is opened", () => {
  const key = spaceDraftKey("space-1");
  expect([isProjectlessDraftKey(key), draftSpaceId(key)]).toEqual([true, "space-1"]);
  expect(draftSpaceId("new-task:projectless-other")).toBeNull();
});
