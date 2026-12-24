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
