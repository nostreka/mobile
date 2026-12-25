import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { TetCallError, type TetMovePlan, type TetMoveResult } from "./tetClient";
import { moveAsShown } from "./threadMove";

const plan = (preview: string, change: Partial<TetMovePlan> = {}): TetMovePlan => ({
  readers: ["Home"],
  unavailable: [],
  preview,
  ...change,
});
const conflict = () => new TetCallError({ status: 409, message: "Changed." });

function start(
  shown: TetMovePlan | null,
  previews: ReadonlyArray<TetMovePlan | Error>,
  moves: ReadonlyArray<TetMoveResult | Error>,
) {
  const answers = <T>(queue: ReadonlyArray<T | Error>) => {
    const left = [...queue];
    return async () => {
      const next = left.shift();
      if (next === undefined || next instanceof Error) throw next ?? new Error("Not expected.");
      return next;
    };
  };
  const previewMove = vi.fn(answers(previews));
  const moveThread = vi.fn(answers(moves));
  const controller = new AbortController();
  const phases: string[] = [];
  const outcome = moveAsShown({
    client: { previewMove, moveThread },
    ref: { environmentId: "work", threadId: "thread" },
    from: "a",
    to: "b",
    shown,
    signal: controller.signal,
    onPhase: (phase) => phases.push(phase),
  });
  const committed = () => moveThread.mock.calls.map((call: readonly unknown[]) => call[3]);
  return { outcome, controller, phases, committed, previewMove };
}

describe("moveAsShown", () => {
  afterEach(() => void vi.useRealTimers());

  it("moves with a new digest while the reach stays the same or narrows", async () => {
    const run = start(plan("one"), [plan("two")], [conflict(), { undo: "back" }]);
    expect(await run.outcome).toEqual({ moved: { undo: "back" }, plan: plan("two") });
    expect(run.committed()).toEqual(["one", "two"]);

    const narrowed = start(
      plan("one", { readers: ["Home", "Work"], unavailable: ["Notes"] }),
      [plan("two", { readers: ["Home"], unavailable: [] })],
      [conflict(), { undo: "back" }],
    );
    expect(await narrowed.outcome).toEqual({
      moved: { undo: "back" },
      plan: plan("two", { readers: ["Home"], unavailable: [] }),
    });
    expect(narrowed.committed()).toEqual(["one", "two"]);
  });

  it.each([
    { readers: ["Home", "Work"] },
    { readers: ["Home", "Home"] },
    { unavailable: ["Notes"] },
    { matter: { space: "a", continues: false } },
  ])("does not move when access changed to %o", async (change) => {
    const run = start(plan("one"), [plan("two", change)], [conflict()]);
    expect(await run.outcome).toEqual({ changed: plan("two", change) });
    expect(run.committed()).toEqual(["one"]);
  });

  it("gives up when the same plan, or a second one, is refused", async () => {
    const same = start(plan("one"), [plan("one")], [conflict()]);
    await expect(same.outcome).rejects.toThrow("Changed.");
    const again = start(plan("one"), [plan("two"), plan("three")], [conflict(), conflict()]);
    await expect(again.outcome).rejects.toThrow("Changed.");
    expect(again.committed()).toEqual(["one", "two"]);
  });

  it("waits for a working thread, also on an older home and across an outage", async () => {
    vi.useFakeTimers();
    const offline = new TetCallError({ status: null, message: "Offline." });
    const run = start(
      plan("one"),
      [plan("two", { busy: true }), conflict(), offline, plan("three")],
      [conflict(), {}],
    );
    await vi.runAllTimersAsync();
    expect(await run.outcome).toMatchObject({ moved: {} });
    expect(run.committed()).toEqual(["one", "three"]);
  });

  it("shows what an older home kept back while the thread worked", async () => {
    const run = start(null, [plan("one")], []);
    expect(await run.outcome).toEqual({ changed: plan("one") });
  });

  it("never moves after the sheet was closed", async () => {
    vi.useFakeTimers();
    const run = start(plan("one", { busy: true }), [plan("two", { busy: true })], []);
    await vi.advanceTimersByTimeAsync(0);
    run.controller.abort();
    expect(await run.outcome).toBeNull();
    expect(run.committed()).toEqual([]);
    expect(run.phases).not.toContain("moving");
  });
});
