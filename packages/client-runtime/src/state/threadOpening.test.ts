import { MessageId, RunId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { hasListedRun, nextThreadOpening, openingMessageId } from "./threadOpening.ts";

const id = MessageId.make;
const user = (name: string, rest: object = {}) =>
  ({ id: id(name), role: "user", text: name, createdBy: "user", ...rest }) as const;
const said = (name: string) => ({ id: id(name), role: "assistant", text: name }) as const;

it("opens at the question of a new answer, else at the line", () => {
  const asked = [user("first"), said("old"), user("ask"), said("answer")];
  expect(openingMessageId(asked, null)).toBe("ask");
  expect(openingMessageId(asked, id("answer"))).toBe("ask");
  // Not loaded yet, or folded away.
  expect(openingMessageId(asked, id("elsewhere"))).toBe("ask");

  const scheduled = [
    user("ask"),
    said("seen"),
    user("prompt", { scheduledTaskId: "task" }),
    said("report"),
  ];
  expect(openingMessageId(scheduled, id("report"))).toBe("report");
  expect(openingMessageId([said("hello")], id("hello"))).toBe("hello");
  expect(openingMessageId([said("hello")], null)).toBeNull();
});

it("waits for the turn the thread list already shows", () => {
  const run = (name: string, completedAt: string | null) => ({ id: RunId.make(name), completedAt });
  const listed = { runId: RunId.make("second"), completedAt: "2026-12-23T12:00:00.000Z" };
  expect(hasListedRun([run("first", "done")], listed)).toBe(false);
  expect(hasListedRun([run("first", "done"), run("second", null)], listed)).toBe(false);
  expect(hasListedRun([run("second", "done")], listed)).toBe(true);
  // The thread can be ahead of its row.
  expect(hasListedRun([run("second", "done")], { ...listed, completedAt: null })).toBe(true);
  expect(hasListedRun([], null)).toBe(true);
});

it("lets the first live rows correct the cached position, and nothing after them", () => {
  const at = (messageId: string | null, isLive: boolean, isTakenOver = false) => ({
    messageId: messageId === null ? null : id(messageId),
    isLive,
    isTakenOver,
  });
  // The cache still says that the agent works, so the thread opens at its end.
  const cached = nextThreadOpening(null, at(null, false));
  expect(cached).toEqual({ messageId: null, isFinal: false });
  expect(nextThreadOpening(cached, at("ask", false))).toBeNull();
  expect(nextThreadOpening(cached, at("ask", true, true))).toBeNull();

  const live = nextThreadOpening(cached, at("ask", true));
  expect(live).toEqual({ messageId: "ask", isFinal: true });
  expect(nextThreadOpening(live, at("next", true))).toBeNull();

  // A turn that runs after all is followed at the end.
  const read = nextThreadOpening(null, at("ask", false));
  expect(nextThreadOpening(read, at(null, true))).toEqual({ messageId: null, isFinal: true });
});
