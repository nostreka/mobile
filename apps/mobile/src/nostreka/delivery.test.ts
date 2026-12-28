import { expect, it } from "vite-plus/test";
import {
  isActive,
  isMerged,
  plannedReleases,
  pullName,
  pullsOf,
  releasesOf,
  scheduleOf,
} from "./delivery";
import type { BoardTask, ReleaseSchedule, TaskPull } from "./taskBoard";

const pull = (number: number, over: Partial<TaskPull> = {}): TaskPull => ({
  url: `https://github.com/nostreka/seszat/pull/${number}`,
  state: "queued",
  at: "2026-01-01T10:00:00Z",
  ...over,
});
const task = (ref: string, pulls: readonly TaskPull[]): BoardTask => ({
  project: "p",
  ref,
  uid: ref,
  title: ref,
  stage: "working",
  updatedAt: "2026-01-01T10:00:00Z",
  delivery: { pulls },
});

it("shows a pull request of two tasks once, as the newest read has it", () => {
  const pulls = pullsOf([
    task("a", [pull(1), pull(2, { state: "done", at: "2026-01-02T10:00:00Z" })]),
    task("b", [pull(1, { state: "stopped", at: "2026-01-01T12:00:00+01:00", ci: "failed" })]),
    task("c", [pull(3, { url: "javascript:alert(1)" })]),
  ]);
  expect(pulls.map(({ url, state, tasks }) => [pullName(url), state, tasks.length])).toEqual([
    ["seszat#1", "stopped", 2],
    ["seszat#2", "done", 1],
  ]);
});

it("calls nothing merged or released that is not confirmed", () => {
  expect(isMerged(pull(1, { state: "cancelled" }))).toBe(false);
  expect(isActive(pull(1, { state: "stopped", mergedAt: "2026-01-01T10:00:00Z" }))).toBe(false);
  const released = (number: number, at: string, over: Partial<TaskPull>) =>
    pull(number, { state: "done", releasedAt: at, ...over });
  const pulls = pullsOf([
    task("a", [
      pull(1, { state: "done" }),
      pull(2, { state: "merged", version: "1.2" }),
      released(3, "2026-01-01T10:00:00Z", { version: "1.1", places: ["tet"] }),
      released(6, "2026-01-03T10:00:00Z", { places: ["web", "tet"] }),
    ]),
    task("b", [
      released(4, "2026-01-01T10:05:00Z", { version: "1.1", places: ["web", "tet"] }),
      released(5, "2026-01-03T10:00:00Z", { places: ["tet", "web"] }),
      released(7, "2026-01-01T09:00:00Z", {
        version: "1.1",
        url: "https://git.example.org/team/other/~pulls/7",
      }),
    ]),
  ]);
  expect(
    releasesOf(pulls).map(({ repository, version, at, places, pulls: shipped }) => [
      [repository, version].join(" "),
      at,
      places.toSorted().join(),
      shipped.length,
    ]),
  ).toEqual([
    [" ", "2026-01-03T10:00:00Z", "tet,web", 2],
    ["seszat 1.1", "2026-01-01T10:05:00Z", "tet,web", 2],
    ["other 1.1", "2026-01-01T09:00:00Z", "", 1],
  ]);
});

it("joins what each task knows of the schedule", () => {
  const planned = (ref: string, updatedAt: string, schedule: ReleaseSchedule) => ({
    ...task(ref, []),
    updatedAt,
    delivery: { pulls: [], schedule },
  });
  const zone = "Europe/Warsaw";
  expect(
    scheduleOf([
      planned("a", "2026-01-03T10:00:00Z", { zone, everyHours: 3 }),
      planned("b", "2026-01-02T10:00:00Z", { zone, everyHours: 6, nightlyHour: 4 }),
      planned("c", "2026-01-01T10:00:00Z", { zone, phone: true }),
      planned("d", "2026-01-01T10:00:00Z", { zone: "UTC", nightlyHour: 1 }),
    ]),
  ).toEqual({ zone, everyHours: 3, nightlyHour: 4, phone: true });
  expect(plannedReleases({ zone, phone: true }, 0)).toEqual([]);
});

it("plans releases on the clock of the schedule's zone, through a change of time", () => {
  const hours = (now: string) =>
    plannedReleases({ zone: "Europe/Warsaw", everyHours: 3, nightlyHour: 4 }, Date.parse(now)).map(
      ({ at, nightly }) => new Date(at).toISOString().slice(11, 16) + (nightly ? " nightly" : ""),
    );
  expect(hours("2026-12-26T07:34:00Z")).toEqual([
    "08:00",
    "11:00",
    "14:00",
    "17:00",
    "20:00",
    "23:00",
    "02:00",
    "03:00 nightly",
    "05:00",
  ]);
  // 2:00 becomes 3:00 on this night, so the train at 3:00 comes an hour sooner.
  expect(hours("2026-03-28T22:30:00Z").slice(0, 3)).toEqual(["23:00", "01:00", "02:00 nightly"]);
  expect(plannedReleases({ zone: "Nowhere/Else", everyHours: 3 }, 0)).toEqual([]);
});

it("keeps per-destination confirmations compatible and never treats unconfirmed merges as released", () => {
  const pulls = pullsOf([
    task("a", [
      pull(1, {
        state: "merged",
        reason: "deployment_waiting",
        places: ["GitHub Releases"],
        destinations: [{ place: "GitHub Releases", kind: "published", at: "2026-01-02T10:00:00Z" }],
      }),
      pull(2, {
        state: "done",
        reason: "installed",
        places: ["GitHub Releases", "pkg"],
        destinations: [
          { place: "GitHub Releases", kind: "published", at: "2026-01-02T10:00:00Z" },
          { place: "pkg", kind: "installed", at: "2026-01-02T10:05:00Z" },
        ],
        releasedAt: "2026-01-02T10:05:00Z",
      }),
      pull(3, { state: "stopped", reason: "prerequisite_no_rollout" }),
      pull(4, { state: "stopped", reason: "prerequisite_superseded" }),
    ]),
  ]);
  expect(releasesOf(pulls).map((r) => [r.places.toSorted().join(), r.pulls.length])).toEqual([
    ["GitHub Releases,pkg", 1],
  ]);
});
