import { expect, it } from "vite-plus/test";
import {
  changesFor,
  commonSettings,
  searchIndex,
  undoOf,
  viewTasks,
  withEdits,
  type BoardTask,
  type TaskView,
} from "./taskBoard";

const task = (ref: string, over: Partial<BoardTask> = {}): BoardTask => ({
  project: "nostreka",
  ref,
  uid: ref,
  title: ref,
  stage: "ready",
  updatedAt: "2026-01-01T10:00:00Z",
  ...over,
});
const projects = [{ id: "nostreka", name: "Nostreka" }];
const refs = (tasks: readonly BoardTask[]) => tasks.map(({ ref }) => ref);

it("finds open and closed tasks without case or Polish letters, whatever the tab", () => {
  const tasks = [
    task("ab12", { title: "Załączniki gubią się po zmianie wątku" }),
    task("cd34", { stage: "done", closedAt: "2026-01-01T10:00:00Z", next: "Wyślij ZAŁĄCZNIK" }),
    task("ef56", { title: "Coś innego" }),
  ];
  const index = searchIndex({ tasks, projects });
  const view: TaskView = { tab: "watch", query: "", filters: {}, sort: "recent" };
  const find = (query: string) => refs(viewTasks(tasks, { ...view, query }, index));
  expect(find("zalacznik")).toEqual(["ab12", "cd34"]);
  expect(find("ŁĄCZNIKI watku")).toEqual(["ab12"]);
  expect(find("#EF56 nostreka")).toEqual(["ef56"]);
});

it("limits closed tasks to the local day even while searching, until the filter is removed", () => {
  const midnight = new Date(2026, 11, 27).getTime();
  const tasks = [
    task("today", { closedAt: new Date(midnight).toISOString() }),
    task("yesterday", { closedAt: new Date(midnight - 1).toISOString() }),
    task("unknown", { stage: "done" }),
    task("open"),
  ];
  const index = searchIndex({ tasks, projects });
  const view: TaskView = {
    tab: "closed",
    query: "",
    filters: { closedToday: true },
    sort: "recent",
  };
  expect(refs(viewTasks(tasks, view, index, midnight))).toEqual(["today"]);
  expect(refs(viewTasks(tasks, { ...view, query: "nostreka" }, index, midnight))).toEqual([
    "today",
  ]);
  expect(refs(viewTasks(tasks, { ...view, filters: {} }, index, midnight))).toEqual([
    "today",
    "yesterday",
    "unknown",
  ]);
  expect(viewTasks(tasks, view, index, new Date(2026, 11, 28).getTime())).toEqual([]);
});

it("leaves mixed settings alone and undoes exactly what it changed", () => {
  const tasks = [
    task("a", { watch: true, priority: 1, involve: "decide" }),
    task("b", { priority: 0 }),
    task("c", { stage: "done" }),
  ];
  expect(commonSettings(tasks)).toEqual({ deep: false, paused: false });
  const changes = changesFor(tasks, { watch: true, priority: 0 });
  expect(changes).toEqual([
    { project: "nostreka", ref: "a", set: { priority: 0 } },
    { project: "nostreka", ref: "b", set: { watch: true } },
    { project: "nostreka", ref: "c", set: { watch: true } },
  ]);
  expect(undoOf(tasks, changes).map(({ set }) => set)).toEqual([
    { priority: 1 },
    { watch: false },
    { watch: false },
  ]);
  // Clearing a priority is a change, not a setting left alone.
  expect(changesFor(tasks, { priority: null }).map(({ ref }) => ref)).toEqual(["a", "b"]);
  // What is paused above a task cannot be resumed on it, also when both are paused.
  const under = [
    task("d", { stage: "paused", inheritedPause: true }),
    task("e", { stage: "paused", inheritedPause: true, paused: true }),
    task("f", { stage: "paused", paused: true }),
  ];
  expect(commonSettings(under).paused).toBe(true);
  expect(changesFor(under, { paused: false }).map(({ ref }) => ref)).toEqual(["f"]);
});

it("keeps a change over an older read, and lets a refused one or a newer read win", () => {
  const read = [task("a"), task("b")];
  const change = [{ project: "nostreka", ref: "a", set: { watch: true, paused: true } }];
  const waiting = { pending: [change], saved: new Map() };
  expect(withEdits(read, 10, waiting)[0]).toMatchObject({ watch: true, stage: "paused" });
  expect(withEdits(read, 10, { ...waiting, pending: [] })).toEqual(read);
  const answer = task("a", { stage: "answered" });
  const saved = new Map([["nostreka/a", { task: answer, at: 20 }]]);
  expect(withEdits(read, 10, { pending: [], saved })).toEqual([answer, read[1]]);
  expect(withEdits(read, 30, { pending: [], saved })).toEqual(read);
});

it("shows and filters inherited involvement but only changes and undoes the task’s own choice", () => {
  const own = task("a", { together: true, involve: "accept" });
  const child = task("b", { together: "Garden", involve: "decide" });
  const hidden = task("hidden", { together: "" });
  expect(commonSettings([hidden]).involve).toBe("together");
  expect(changesFor([hidden], { involve: "report" })).toEqual([]);
  const older = task("c");
  const tasks = [own, child, older];
  expect(commonSettings([own, child]).involve).toBe("together");
  expect(commonSettings([older]).involve).toBe("report");
  const view: TaskView = {
    tab: "open",
    query: "",
    filters: { involve: "together" },
    sort: "recent",
  };
  expect(viewTasks(tasks, view, new Map())).toEqual([own, child]);
  const changes = changesFor(tasks, { involve: "report", deep: true });
  expect(changes.map(({ set }) => set)).toEqual([
    { involve: "report", deep: true },
    { deep: true },
    { deep: true },
  ]);
  const undo = undoOf(tasks, changes);
  expect(undo.map(({ set }) => set)).toEqual([
    { involve: "together", deep: false },
    { deep: false },
    { deep: false },
  ]);
  const pending = withEdits(tasks, 0, { pending: [changes], saved: new Map() });
  expect(refs(viewTasks(pending, view, new Map()))).toEqual(["b"]);
  expect(changesFor(pending, { involve: "together" }).map(({ ref }) => ref)).toEqual(["a", "c"]);
});

it("filters what a plan leaves to agents and undoes to what the task itself said", () => {
  const own = task("a", { trust: true });
  const child = task("b", { trust: "Garden" });
  const accepts = task("c", { trust: "", involve: "accept" });
  const plain = task("d");
  const all = [own, child, accepts, plain];
  const view: TaskView = {
    tab: "open",
    query: "",
    filters: { involve: "trust" },
    sort: "recent",
  };
  expect(refs(viewTasks(all, view, new Map()))).toEqual(["a", "b", "c"]);
  expect(commonSettings([own, child]).involve).toBe("trust");
  expect(commonSettings([accepts]).involve).toBe("accept");
  expect(changesFor(all, { involve: "report" }).map(({ ref }) => ref)).toEqual(["a", "c"]);
  const changes = changesFor(all, { involve: "decide" });
  expect(undoOf(all, changes).map(({ set }) => set.involve)).toEqual([
    "trust",
    "report",
    "accept",
    "report",
  ]);
  const pending = withEdits(all, 0, { pending: [changes], saved: new Map() });
  expect(refs(viewTasks(pending, view, new Map()))).toEqual([]);
  const undone = withEdits(pending, 0, { pending: [undoOf(all, changes)], saved: new Map() });
  expect(commonSettings([undone[0]!]).involve).toBe("trust");
  const cleared = withEdits([accepts], 0, {
    pending: [changesFor([accepts], { involve: "report" })],
    saved: new Map(),
  });
  expect(commonSettings(cleared).involve).toBe("trust");
});
