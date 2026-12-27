import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createQueueAnswers } from "./queueAnswerStore";
import { taskItem } from "./spaceQueue";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  let away = () => {};
  const store = createQueueAnswers({
    homeId: () => "home",
    refreshCatalog: () => Promise.resolve(),
    watchApp: (onAway) => {
      away = onAway;
      return () => {
        away = () => {};
      };
    },
  });
  const give = (ref: string, result?: "fails") => {
    const item = taskItem({
      project: "p",
      ref,
      uid: ref,
      title: ref,
      stage: "decide",
      updatedAt: "2026-01-01T10:00:00Z",
    });
    const problem = result && ({ kind: "unconfirmed", asked: undefined } as const);
    const send = vi.fn(() => Promise.resolve(problem));
    const onFailed = vi.fn();
    store.giveAnswer({
      answer: { id: item.key, item, spaceId: "s", title: ref, text: "Yes" },
      send,
      onFailed,
    });
    return { send, onFailed };
  };
  return { store, give, putAway: () => away() };
}

it("sends an answer once: after the time for Undo, with the next one, or when the app goes away", async () => {
  const { give, putAway } = setup();
  const first = give("1");
  expect(first.send).not.toHaveBeenCalled();
  const second = give("2");
  expect(first.send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(8_000);
  expect(second.send).toHaveBeenCalledTimes(1);
  const third = give("3");
  putAway();
  await vi.advanceTimersByTimeAsync(8_000);
  for (const { send } of [first, second, third]) expect(send).toHaveBeenCalledTimes(1);
});

it("never sends an answer that was taken back", async () => {
  const { store, give } = setup();
  const { send } = give("4");
  expect(store.undoAnswer()?.key).toBe("p/4");
  expect(store.read().answered.has("p/4")).toBe(false);
  await vi.advanceTimersByTimeAsync(8_000);
  expect(send).not.toHaveBeenCalled();
});

it("brings back an answer that failed and keeps the one given after it", async () => {
  const { store, give } = setup();
  const failing = give("5", "fails");
  give("6");
  await vi.advanceTimersByTimeAsync(0);
  expect(failing.onFailed).toHaveBeenCalledTimes(1);
  const { answered, outgoing, problems } = store.read();
  expect(answered.has("p/5")).toBe(false);
  expect(problems.get("p/5")?.kind).toBe("unconfirmed");
  expect(outgoing?.answer.id).toBe("p/6");
});
