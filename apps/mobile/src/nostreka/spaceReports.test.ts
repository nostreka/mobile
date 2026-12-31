import { expect, it } from "vite-plus/test";
import {
  createReports,
  groupAssessment,
  handedReport,
  repairProject,
  reportAccessKey,
  reportMarkers,
  reportOutcome,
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

it("clears data and hides on 401/403 after a read, withdraws stale data on 404 delete, and keeps network retry", async () => {
  // 401 on refresh after a successful read clears data and hides the section.
  let answer: FrictionReportsResponse | number = list;
  const authLost = createReports(
    "a",
    true,
    async () => (typeof answer === "number" ? Promise.reject(answer) : answer),
    status,
  );
  await authLost.refresh();
  expect(authLost.snapshot().data).toEqual(list);
  answer = 401;
  await authLost.refresh();
  expect(authLost.snapshot()).toMatchObject({ hidden: true, deleting: [] });
  expect(authLost.snapshot().data).toBeUndefined();

  // 401 and 403 on delete clear data, drop queued deletes and hide immediately.
  for (const denied of [401, 403] as const) {
    const calls: unknown[] = [];
    const reports = createReports(
      `denied-${denied}`,
      true,
      async (_, id) => {
        calls.push(id);
        if (!id) return list;
        return Promise.reject(denied);
      },
      status,
    );
    await reports.refresh();
    const firstDelete = reports.remove("second");
    reports.remove("first");
    await firstDelete;
    expect(calls).toEqual([undefined, { remove: "second" }]);
    expect(reports.snapshot()).toMatchObject({
      hidden: true,
      deleting: [],
      errors: [],
    });
    expect(reports.snapshot().data).toBeUndefined();
  }

  // 404 on delete withdraws stale data before rereading and keeps it gone if the reread fails.
  const rereadStarted = Promise.withResolvers<void>();
  const reread = Promise.withResolvers<FrictionReportsResponse>();
  let reads = 0;
  const stale = createReports(
    "stale",
    true,
    async (_, id) => {
      if (id) return Promise.reject(404);
      reads += 1;
      if (reads === 1) return list;
      if (reads === 2) {
        rereadStarted.resolve();
        return reread.promise;
      }
      return remaining;
    },
    status,
  );
  await stale.refresh();
  const snapshots: Array<FrictionReportsResponse | undefined> = [];
  stale.subscribe(() => snapshots.push(stale.snapshot().data));
  const removing = stale.remove("second");
  await rereadStarted.promise;
  expect(stale.snapshot().data).toBeUndefined();
  expect(snapshots).toContain(undefined);
  reread.reject(500);
  await removing;
  expect(stale.snapshot()).toMatchObject({ failed: true });
  expect(stale.snapshot().data).toBeUndefined();
  expect(stale.snapshot().hidden).toBeUndefined();
  await stale.refresh();
  expect(stale.snapshot()).toMatchObject({ data: remaining, failed: false });
});

it("drops private titles, counts and late replies on access loss, source move, or Space switch", async () => {
  const spaces = [{ id: "a" }, { id: "p", parentId: "a" }];
  const sources = {
    assignments: [
      { ref: { environmentId: "env-1", threadId: "t-1" }, spaceId: "a" },
      { ref: { environmentId: "env-1", threadId: "t-2" }, spaceId: "p" },
    ],
    privateThreads: [{ environmentId: "env-1", threadId: "t-3" }],
    isolatedThreads: [{ environmentId: "env-1", threadId: "t-4", ownRules: true }],
  };
  const key = reportAccessKey("a", "online", "home", [spaces], sources);
  expect(
    reportAccessKey("a", "online", "home", [[...spaces].reverse()], {
      assignments: [...sources.assignments].reverse(),
      privateThreads: [...sources.privateThreads],
      isolatedThreads: [...sources.isolatedThreads],
    }),
  ).toBe(key);
  for (const changed of [
    reportAccessKey("b", "online", "home", [spaces], sources),
    reportAccessKey("a", "none", "home", [spaces], sources),
    reportAccessKey("a", "online", "other", [spaces], sources),
    reportAccessKey("a", "online", "home", [[{ id: "a" }]], sources),
    reportAccessKey(
      "a",
      "online",
      "home",
      [[{ id: "a", visibleToOthers: false }, spaces[1]!]],
      sources,
    ),
    // Moving a source thread or marking it private/isolated invalidates even when Spaces are unchanged.
    reportAccessKey("a", "online", "home", [spaces], {
      ...sources,
      assignments: [
        { ref: { environmentId: "env-1", threadId: "t-1" }, spaceId: "other" },
        sources.assignments[1]!,
      ],
    }),
    reportAccessKey("a", "online", "home", [spaces], {
      ...sources,
      privateThreads: [...sources.privateThreads, { environmentId: "env-1", threadId: "t-1" }],
    }),
    reportAccessKey("a", "online", "home", [spaces], {
      ...sources,
      isolatedThreads: [{ environmentId: "env-1", threadId: "t-4", ownRules: false }],
    }),
  ])
    expect(changed).not.toBe(key);
  // A late read or delete from before a source thread moved is aborted and ignored.
  const pendingRead = Promise.withResolvers<FrictionReportsResponse>();
  const pendingDelete = Promise.withResolvers<FrictionReportsResponse>();
  const signals: AbortSignal[] = [];
  let reads = 0;
  const reports = createReports(
    key,
    true,
    async (signal, id) => {
      signals.push(signal);
      if (id) return pendingDelete.promise;
      return ++reads === 1 ? list : pendingRead.promise;
    },
    status,
  );
  await reports.refresh();
  reports.toggleGroup("g");
  const lateRead = reports.refresh();
  reports.dispose();
  expect(signals[1]?.aborted).toBe(true);
  pendingRead.resolve(list);
  await lateRead;
  expect(reports.snapshot()).toEqual({ expanded: true, opened: [], errors: [], deleting: [] });

  const deletingReports = createReports(
    key,
    true,
    async (signal, id) => {
      signals.push(signal);
      return id ? pendingDelete.promise : list;
    },
    status,
  );
  await deletingReports.refresh();
  const deletion = deletingReports.remove("second");
  deletingReports.dispose();
  expect(signals[3]?.aborted).toBe(true);
  pendingDelete.resolve(remaining);
  await deletion;
  expect(deletingReports.snapshot()).toEqual({
    expanded: true,
    opened: [],
    errors: [],
    deleting: [],
  });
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

const checked = {
  verdict: "confirmed",
  conclusion: "The folder is missing",
  proposal: "Create it",
  at: "2026-01-04",
} as const;

it("tells the state of a problem from its assessment and its repair, and nothing for an older or newer home", () => {
  expect(reportOutcome(undefined)).toBeUndefined();
  expect(reportOutcome({ ...checked, verdict: "later" as never })).toBeUndefined();
  expect(reportOutcome(checked)).toBe("confirmed");
  expect(reportOutcome({ ...checked, task })).toBe("handled");
  expect(reportOutcome({ ...checked, verdict: "handled", task: { ...task, stage: "done" } })).toBe(
    "repaired",
  );
});

it("lifts an assessment above the entries only when it answers all of them", () => {
  const same = [
    { ...second, assessment: checked },
    { ...first, assessment: { ...checked, from: "second" } },
  ];
  expect(groupAssessment({ ...group, entries: same }).shared).toBe(same[0]);
  const mixed = [{ ...second, assessment: checked }, first];
  expect(groupAssessment({ ...group, entries: mixed })).toEqual({
    shared: undefined,
    outcomes: ["confirmed"],
  });
  expect(groupAssessment(group)).toEqual({ shared: undefined, outcomes: [] });
});

it("suggests a project only when the report leaves no doubt", () => {
  expect(repairProject({ ...group, projectId: "p" }, ["o", "p"])).toBe("p");
  expect(repairProject(group, ["o"])).toBe("o");
  expect(repairProject(group, ["o", "p"])).toBeUndefined();
});

it("keeps the form only while the result it repeats still holds", () => {
  const handing = { entry: "first", assessment: "read" };
  const showing = (assessment?: ReportEntry["assessment"]) =>
    handedReport(
      {
        ...list,
        groups: [{ ...group, entries: [{ ...first, ...(assessment && { assessment }) }] }],
      },
      handing,
    );
  expect(showing({ ...checked, id: "read" })?.entry.id).toBe("first");
  expect(showing({ ...checked, id: "read", task })).toBeDefined();
  expect(showing({ ...checked, id: "other" })).toBeUndefined();
  expect(showing()).toBeUndefined();
  expect(handedReport(undefined, handing)).toBeUndefined();
});

it("shows the task that undoes a repair, and says so when that failed", async () => {
  let fail = true;
  let answer = list;
  const asked: unknown[] = [];
  const reports = createReports(
    "undo",
    true,
    async (_, change) => {
      asked.push(change);
      if (!change) return answer;
      if (fail) throw new Error("offline");
      answer = remaining;
      return answer;
    },
    status,
  );
  await reports.refresh();
  await reports.undo("first", "repair-a");
  expect(reports.snapshot()).toMatchObject({ data: list, undoFailed: "first" });
  // A refusal reads the reports again and asks for nothing else.
  expect(asked).toEqual([undefined, { undo: "first", task: "repair-a" }, undefined]);
  fail = false;
  await reports.undo("first", "repair-a");
  expect(asked.at(-2)).toEqual({ undo: "first", task: "repair-a" });
  expect(reports.snapshot().data).toEqual(remaining);
  expect(reports.snapshot().undoFailed).toBeUndefined();
});
