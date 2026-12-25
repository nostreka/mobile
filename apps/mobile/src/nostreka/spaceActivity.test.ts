import { EnvironmentId, PreviewTabId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { makeThreadShellFixture } from "../test-fixtures";
import { timeline } from "./shell";
import {
  mixTasks,
  peekThread,
  readyQuestion,
  spaceThreads,
  type SpaceProjectTasks,
} from "./spaceActivity";

const NOW = "2026-01-02T00:00:00Z";

it("puts each thread in the section and order the other clients use", () => {
  const at = "2026-01-01T10:00:00Z";
  const before = "2026-01-01T09:00:00Z";
  const fixture = makeThreadShellFixture();
  const run = {
    runId: RunId.make("run"),
    status: "completed" as const,
    requestedAt: at,
    startedAt: at,
    completedAt: at,
    assistantMessageId: null,
  };
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: fixture.providerInstanceId,
    providerName: null,
    lastError: null,
    updatedAt: at,
  };
  const failed = {
    latestRun: { ...run, status: "failed" as const },
    runtime: { ...runtime, status: "failed" as const },
    lastVisitedAt: before,
  };
  const thread = (id: string, over: Partial<typeof fixture>, host = "awake") =>
    makeThreadShellFixture({
      id: ThreadId.make(id),
      environmentId: EnvironmentId.make(host),
      ...over,
    });
  const limited = { ...failed.runtime, lastErrorClass: "usage_limit" as const };
  const rows = timeline(
    [
      thread("read", { latestRun: run, latestUserMessageAt: "2026-01-01T13:00:00Z" }),
      thread("limit seen", { ...failed, runtime: limited, lastVisitedAt: NOW }),
      thread("unread", { latestRun: run, lastVisitedAt: before }),
      thread("limit", { ...failed, runtime: limited }),
      thread("failed", failed),
      thread("asked first", {
        settledOverride: "settled",
        hasPendingApprovals: true,
        latestUserMessageAt: "2026-01-01T11:00:00Z",
      }),
      thread("asked last", {
        remoteWorking: true,
        hasPendingUserInput: true,
        latestUserMessageAt: "2026-01-01T12:00:00Z",
      }),
      thread("running", { runtime }),
      thread("subagent runs", {
        runtime: { ...runtime, status: "idle" },
        runningSubagentCount: 1,
      }),
      thread("in background", { runtime: { ...runtime, status: "idle" } }),
      thread("asleep mid-run", { runtime }, "asleep"),
      thread("settled failure", { ...failed, settledOverride: "settled" }),
    ],
    "all",
    (id) => (id === "asleep" ? "cached" : "live"),
  ).rows;
  const sections = spaceThreads(rows);
  const ids = (key: keyof typeof sections) => sections[key].map((row) => String(row.thread.id));
  expect(ids("asking")).toEqual(["asked last", "asked first"]);
  expect(ids("finished")).toEqual(["failed", "limit", "unread", "read", "limit seen"]);
  expect(ids("working")[0]).toBe("in background");
  expect(ids("working").slice(1).sort()).toEqual(["asleep mid-run", "running", "subagent runs"]);

  // Caretaker threads appear only while waiting, running or in the background; never finished or failed.
  const caretaker = spaceThreads(rows, () => true);
  expect(caretaker.asking.map((row) => String(row.thread.id))).toEqual([
    "asked last",
    "asked first",
  ]);
  expect(caretaker.finished).toEqual([]);
  expect(caretaker.working.map((row) => String(row.thread.id))).toEqual(ids("working"));
});

it("describes the current run: how it failed, what was said in it, or its last command", () => {
  const threadId = ThreadId.make("thread");
  const time = (iso: string) => DateTime.makeUnsafe(iso);
  type Projection = Parameters<typeof peekThread>[0];
  const peek = (status: string, items: object[] = [], said = "2026-01-01T09:00:00Z") =>
    peekThread(
      {
        runs: [
          { id: "run", threadId, status, requestedAt: time("2026-01-01T10:00:00Z") },
          { id: "next", threadId, status: "queued", requestedAt: time("2026-01-01T11:00:00Z") },
        ],
        turnItems: items.map((item) => ({ threadId, runId: "run", ...item })),
        messages: [
          {
            threadId,
            role: "assistant",
            text: "## Done\n\n- The **old** one",
            createdAt: time(said),
          },
          { threadId: "other", role: "assistant", text: "Elsewhere", createdAt: time(NOW) },
        ],
        runtimeRequests: [],
      } as unknown as Projection,
      threadId,
    ).line;
  const command = { type: "command_execution", input: "bash -lc 'npm test'" };
  expect(peek("running", [command])).toBe("npm test");
  expect(peek("running", [command], "2026-01-01T10:30:00Z")).toBe("Done The old one");
  expect(peek("failed", [command, { type: "error", failure: { message: "No disk" } }])).toBe(
    "No disk",
  );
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

it("never says from the list that a page is back", () => {
  const request: ThreadPendingUserInput = {
    requestId: RuntimeRequestId.make("page:1"),
    createdAt: NOW,
    responseCapability: "message",
    responseMode: "message",
    dismissible: true,
    questions: [
      {
        id: "takeover",
        header: "Page",
        question: "Sign in, please",
        options: [{ label: "The page is yours again", description: "" }],
        multiSelect: false,
      },
    ],
    page: {
      tabId: PreviewTabId.make("tab"),
      remoteBrowser: {
        browser: "browser",
        worker: "worker",
        peer: "peer",
        thread: ThreadId.make("thread"),
        tab: PreviewTabId.make("tab"),
      },
      origin: "https://example.org",
      step: "password",
      private: true,
    },
  };
  const { page, ...lost } = request;
  expect(page).toBeDefined();
  expect(readyQuestion(request)).toBeNull();
  // An older host leaves the page out, but its ready answer would be just as untrue.
  expect(readyQuestion(lost)).toBeNull();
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
