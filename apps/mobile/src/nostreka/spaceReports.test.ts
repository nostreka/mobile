import { expect, it } from "vite-plus/test";
import {
  createReports,
  reportAccessKey,
  reportMarkers,
  reportRows,
  type ReportEntry,
  type ReportGroup,
  type FrictionReportsResponse,
} from "./spaceReports";

const task = {
  uid: "id",
  project: "app",
  projectId: "p",
  ref: "a1",
  title: "Private title",
  link: "",
  stage: "open",
  paused: true,
  onlyWithPerson: true,
};
const first: ReportEntry = {
  id: "first",
  symptom: "Upload stopped",
  impact: "Draft lost",
  location: "file.ts",
  task,
  source: { kind: "tet", spaceId: "a" },
  createdAt: "2026-01-01",
  updatedAt: "2026-01-02",
  seenCount: 6,
};
const second = {
  ...first,
  id: "second",
  impact: "Retry required",
  location: "other.ts",
  updatedAt: "2026-01-03",
  task: null,
};
const group: ReportGroup = {
  id: "g",
  spaceId: "a",
  symptom: first.symptom,
  impact: first.impact,
  location: first.location,
  count: 2,
  totalSeen: 7,
  firstSeenAt: first.createdAt,
  lastSeenAt: second.updatedAt,
  tasks: [task, task],
  entries: [first, second],
};
const list = { spaceId: "a", totalReports: 2, groups: [group] };
const remaining = { ...list, totalReports: 1, groups: [{ ...group, count: 1, entries: [first] }] };
const status = (error: unknown) => (typeof error === "number" ? error : null);

it("shows a repeatedly seen single observation directly and only differences under an expanded group", () => {
  const single = reportRows({ ...group, entries: [first], count: 1 }, false);
  expect(single.multiple).toBe(false);
  expect(single.entries[0]?.entry).toBe(first);
  expect(reportRows(group, false)).toEqual({ multiple: true, tasks: [task], entries: [] });
  expect(reportRows(group, true).entries).toEqual([
    { entry: second, symptom: null, impact: second.impact, location: second.location },
    { entry: first, symptom: null, impact: null, location: null },
  ]);
  expect(reportMarkers(task, false)).toEqual({
    paused: true,
    onlyWithPerson: true,
    missing: false,
  });
  expect(reportMarkers(null, true).missing).toBe(false);
  expect(reportMarkers(null, false).missing).toBe(true);
});

it("keeps an observation on failure and installs only the successful retry snapshot without collapsing", async () => {
  let fail = true;
  const reports = createReports(
    "a",
    false,
    async (_, id) => {
      if (!id) return list;
      if (fail) throw new Error("offline");
      return remaining;
    },
    status,
  );
  reports.toggle();
  await reports.refresh();
  reports.toggleGroup("g");
  await reports.remove("second");
  expect(reports.snapshot()).toMatchObject({ data: list, errors: ["second"], deleting: [] });
  fail = false;
  const pending = reports.remove("second");
  expect(reports.snapshot().deleting).toEqual(["second"]);
  expect(reports.remove("second")).toBeUndefined();
  await pending;
  expect(reports.snapshot()).toMatchObject({
    data: remaining,
    deleted: "second",
    errors: [],
    expanded: true,
    opened: ["g"],
  });
});

it("rereads after a stale delete and only hides reports when the read is denied or unsupported", async () => {
  let answer: FrictionReportsResponse | number = list;
  const reports = createReports(
    "a",
    true,
    async (_, id) => {
      if (id) return Promise.reject(404);
      if (typeof answer === "number") return Promise.reject(answer);
      return answer;
    },
    status,
  );
  await reports.refresh();
  answer = remaining;
  await reports.remove("second");
  expect(reports.snapshot().data).toEqual(remaining);
  answer = 500;
  await reports.refresh();
  expect(reports.snapshot().failed).toBe(true);
  answer = 403;
  await reports.refresh();
  expect(reports.snapshot().hidden).toBe(true);
  expect(reports.snapshot().data).toBeUndefined();
  const older = createReports("b", true, () => Promise.reject(404), status);
  await older.refresh();
  expect(older.snapshot().hidden).toBe(true);
  const pre801 = createReports("c", true, () => Promise.reject(400), status);
  await pre801.refresh();
  expect(pre801.snapshot().hidden).toBe(true);
});

it("drops private titles, counts and late replies on access loss or a Space switch", async () => {
  const spaces = [{ id: "a" }, { id: "p", parentId: "a" }];
  const key = reportAccessKey("a", "online", "home", spaces);
  expect(reportAccessKey("a", "online", "home", [...spaces].reverse())).toBe(key);
  for (const changed of [
    reportAccessKey("b", "online", "home", spaces),
    reportAccessKey("a", "none", "home", spaces),
    reportAccessKey("a", "online", "other", spaces),
    reportAccessKey("a", "online", "home", [{ id: "a" }]),
    reportAccessKey("a", "online", "home", [{ id: "a", visibleToOthers: false }, spaces[1]!]),
  ])
    expect(changed).not.toBe(key);
  const pending = Promise.withResolvers<FrictionReportsResponse>();
  const signals: AbortSignal[] = [];
  const reports = createReports(
    key,
    true,
    async (signal, id) => {
      signals.push(signal);
      return id ? pending.promise : list;
    },
    status,
  );
  await reports.refresh();
  reports.toggleGroup("g");
  const deletion = reports.remove("second");
  reports.dispose();
  expect(signals[1]?.aborted).toBe(true);
  pending.resolve(remaining);
  await deletion;
  expect(reports.snapshot()).toEqual({ expanded: true, opened: [], errors: [], deleting: [] });
});

it("ignores an earlier refresh that arrives after deletion and preserves expansion", async () => {
  const late = Promise.withResolvers<FrictionReportsResponse>();
  let reads = 0;
  const reports = createReports(
    "a",
    true,
    async (_, id) => {
      if (id) return remaining;
      return ++reads === 1 ? list : late.promise;
    },
    status,
  );
  await reports.refresh();
  reports.toggleGroup("g");
  const pending = reports.refresh();
  await reports.remove("second");
  late.resolve(list);
  await pending;
  expect(reports.snapshot()).toMatchObject({ data: remaining, opened: ["g"], expanded: true });
});
