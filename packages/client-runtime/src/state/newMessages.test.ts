import * as DateTime from "effect/DateTime";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import type { ThreadStructure } from "./models.ts";
import {
  absenceBefore,
  newMessagesSince,
  onFirstKnown,
  resolveIncomingMessages,
} from "./newMessages.ts";
import { v2Projection } from "./orchestrationV2TestFixtures.ts";

const minute = (n: number) => DateTime.makeUnsafe(n * 60_000);
const threadId = v2Projection.thread.id;

/** One row a minute, in the order given. */
function thread(rows: ReadonlyArray<Record<string, unknown>>, senders: object = {}) {
  const run = (id: string, status: string, end: number | null) => ({
    id,
    threadId,
    status,
    userMessageId: "ask",
    startedAt: minute(1),
    completedAt: end === null ? null : minute(end),
  });
  return {
    ...v2Projection,
    runs: [run("done", "completed", 4), run("live", "running", null)],
    messages: Object.entries(senders).map(([id, senderSubject]) => ({ id, senderSubject })),
    visibleTurnItems: rows.map((row, index) => ({
      sourceThreadId: threadId,
      item: {
        messageId: `row${index + 1}`,
        text: "text",
        runId: null,
        streaming: false,
        createdBy: "user",
        startedAt: minute(index + 1),
        completedAt: minute(index + 1),
        ...row,
      },
    })),
  } as unknown as ThreadStructure;
}
const user = (messageId: string, rest: object = {}) => ({
  type: "user_message",
  messageId,
  ...rest,
});
const said = (messageId: string, runId: string, rest: object = {}) => ({
  type: "assistant_message",
  messageId,
  runId,
  ...rest,
});

// Remarks, the person's own words or a scheduled prompt must never count as new.
it("counts finished answers and what others wrote", () => {
  const incoming = resolveIncomingMessages(
    thread(
      [
        user("ask"),
        said("remark", "done"),
        said("answer", "done"),
        user("colleague"),
        user("scheduled", { scheduledTaskId: "task" }),
        user("helper", { createdBy: "agent", creationSource: "mcp" }),
        { type: "command_execution", runId: "live" },
        said("interim", "live"),
        said("marked", "live", { phase: "final_answer" }),
      ],
      { colleague: "ola" },
    ),
  );
  expect(incoming.messages.map(({ id, at }) => [id, at / 60_000])).toEqual([
    ["answer", 4],
    ["colleague", 4],
    ["helper", 6],
    ["marked", 9],
  ]);
  const since = (from: number, until: number, more = false) =>
    newMessagesSince(incoming, { since: from * 60_000, until: until * 60_000 }, more);
  // Marking a thread unread sets the visit just before its last turn ended.
  expect(since(3.99, 6)).toEqual({ id: "answer", count: 3, more: false });
  // What arrives after the return is not new, and one visit later nothing is.
  expect(since(4, 6)).toEqual({ id: "helper", count: 1, more: false });
  expect(since(9, 20)).toBeNull();
  expect(since(0.5, 6, true)?.more).toBe(true);
  expect(since(1, 6, true)?.more).toBe(false);
});

it("keeps the absence through a first page that holds only steps", () => {
  const absence = { since: 0, until: 10 * 60_000 };
  const steps = [{ type: "command_execution", runId: "live" }];
  expect(newMessagesSince(resolveIncomingMessages(thread(steps)), absence, true)).toBeNull();
  const loaded = resolveIncomingMessages(thread([user("ask"), said("answer", "done"), ...steps]));
  expect(newMessagesSince(loaded, absence, false)?.id).toBe("answer");
});

it("takes the visit from before a cold start's own visit", () => {
  const registry = AtomRegistry.make();
  const thread = Atom.make<{ readonly lastVisitedAt: string } | null>(null).pipe(Atom.keepAlive);
  const seen: string[] = [];
  onFirstKnown(registry, thread, ({ lastVisitedAt }) => {
    seen.push(lastVisitedAt);
    // Recording this opening moves the time the thread carries.
    registry.set(thread, { lastVisitedAt: "now" });
  });
  expect(seen).toEqual([]);
  registry.set(thread, { lastVisitedAt: "yesterday" });
  registry.set(thread, { lastVisitedAt: "later" });
  expect(seen).toEqual(["yesterday"]);

  onFirstKnown(registry, thread, ({ lastVisitedAt }) => seen.push(lastVisitedAt));
  registry.set(thread, { lastVisitedAt: "next" });
  expect(seen).toEqual(["yesterday", "later"]);
});

it("does not count what the person watched arrive in a thread that was never visited", () => {
  const started = resolveIncomingMessages(thread([user("ask"), said("answer", "done")]));
  const opened = (minutes: number) => absenceBefore(minutes * 60_000, { lastVisitedAt: null })!;
  // The turn ended in minute 4.
  expect(newMessagesSince(started, opened(1), false)).toBeNull();
  expect(newMessagesSince(started, opened(5), false)?.id).toBe("answer");

  const helper = user("helper", { createdBy: "agent", creationSource: "mcp" });
  const byAgent = resolveIncomingMessages(thread([helper, said("answer", "done")]));
  expect(newMessagesSince(byAgent, opened(5), false)).toBeNull();
  expect(newMessagesSince(byAgent, opened(5), true)?.id).toBe("helper");
});
