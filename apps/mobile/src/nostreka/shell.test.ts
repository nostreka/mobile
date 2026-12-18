import {
  buildThreadFeed,
  deriveThreadFeedPresentation,
} from "@t3tools/client-runtime/work-log/thread-feed";
import {
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { it, expect } from "vite-plus/test";
import { makeThreadShellFixture } from "../test-fixtures";
import { feedVisibility, readingState, timeline, visibleHostThreads } from "./shell";

it("orders work across hosts, excludes only Tet's matching pair and counts live work", () => {
  const a = EnvironmentId.make("a");
  const b = EnvironmentId.make("b");
  const ask = makeThreadShellFixture({
    id: ThreadId.make("shared"),
    title: "Confirm",
    environmentId: a,
    hasPendingUserInput: true,
    latestUserMessageAt: "2026-01-03T00:00:00Z",
  });
  const run = makeThreadShellFixture({
    id: ThreadId.make("run"),
    title: "Generate",
    connectionPhase: "connected",
    environmentId: b,
    remoteWorking: true,
    latestUserMessageAt: "2026-01-04T00:00:00Z",
  });
  const stale = makeThreadShellFixture({
    id: ThreadId.make("old"),
    title: "Read",
    environmentId: EnvironmentId.make("offline"),
    remoteWorking: true,
    latestUserMessageAt: "2026-01-02T00:00:00Z",
  });
  const state = (id: string) => (id === "offline" ? ("cached" as const) : ("live" as const));
  const threads = visibleHostThreads(
    [stale, ask, { ...ask, environmentId: b }, run],
    [{ environmentId: b, threadId: ask.id }],
    state,
  );
  const all = timeline(threads, "all", "", state);
  expect([all.questions, all.running]).toEqual([1, 1]);
  expect(all.rows.map((row) => row.value)).toEqual(["running", "questions", "offline"]);
  expect(timeline(threads, "questions", "", state).rows.map((row) => row.thread)).toEqual([ask]);
  expect(timeline(threads, "running", "", state).rows.map((row) => row.thread)).toEqual([run]);
});

it("hides expired cached data per computer and across a disconnected session", () => {
  const fresh = { lastVerifiedAtMs: 0, ageMs: 1, expired: false, windowMs: 86400000 };
  const expired = { ...fresh, ageMs: 86400001, expired: true };
  const window = {
    session: fresh,
    environments: new Map([
      ["a", fresh],
      ["b", expired],
    ]),
  };
  expect(readingState(window, true, "a")).toBe("cached");
  expect(readingState(window, true, "b")).toBe("expired");
  expect(readingState(window, true, "b", true)).toBe("live");
  expect(readingState(window, false, "a", true)).toBe("cached");
  expect(readingState({ ...window, session: expired }, false, "a", true)).toBe("expired");
});

it("keeps the answer in Chat and restores tool activity in Pro on the same feed", () => {
  const threadId = ThreadId.make("thread");
  const runId = RunId.make("run");
  const time = DateTime.makeUnsafe("2026-01-01T00:00:00Z");
  const base = {
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    status: "completed" as const,
    title: null,
    startedAt: time,
    completedAt: time,
    updatedAt: time,
  };
  const items: OrchestrationV2TurnItem[] = [
    {
      ...base,
      id: TurnItemId.make("tool"),
      ordinal: 0,
      type: "dynamic_tool",
      toolName: "read",
      input: {},
      output: {},
    },
    {
      ...base,
      id: TurnItemId.make("answer"),
      ordinal: 1,
      type: "assistant_message",
      messageId: MessageId.make("answer"),
      text: "Done",
      streaming: false,
    },
  ];
  const feed = buildThreadFeed(
    items.map((item, position) => ({
      position,
      item,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: item.id,
    })),
  );
  const rows = (pro: boolean) =>
    deriveThreadFeedPresentation(feed, null, new Set([runId]), new Set(), null, false, undefined, {
      toolCallVisibility: feedVisibility(pro),
      revealedMessageId: null,
    });
  expect(rows(false)).toMatchObject([{ type: "message", message: { text: "Done" } }]);
  expect(rows(true).map((row) => row.type)).toContain("activity-group");
});
