import { linkedTasks, taskCanShowThread } from "./taskLinks";
import {
  buildThreadFeed,
  deriveThreadFeedPresentation,
} from "@t3tools/client-runtime/work-log/thread-feed";
import {
  EnvironmentId,
  MessageId,
  PreviewTabId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { it, expect } from "vite-plus/test";
import { makeThreadShellFixture } from "../test-fixtures";
import {
  handoffAbandoned,
  handoffArrived,
  handoffBlock,
  draftDestination,
  draftRows,
  liveSearchHosts,
  passageSpace,
  timelineOfflineNotice,
  proWorkspace,
  preferredPrepareSource,
  feedVisibility,
  hostReadingState,
  threadAccess,
  readingState,
  remoteTabRow,
  rowLineOrder,
  timeline,
  timelineRow,
  visibleHostThreads,
} from "./shell";
import { CASES } from "./threadList.cases.mjs";
import { openThreads } from "./threadList";
import {
  NostrekaTetClient,
  type NostrekaTetSnapshot,
  type TetSpace,
  tetWaiting,
  waitingThread,
  takesOwnRules,
} from "./tetClient";

it("orders work across hosts, and excludes only Tet's matching pair", () => {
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
  const all = timeline(threads, state);
  expect(all.rows.map((row) => row.value)).toEqual(["running", "questions", null]);
  expect(all.rows.map((row) => row.thread)).toEqual([run, ask, stale]);
});

it("keeps a running question both asking and at work, and searches only live computers", () => {
  const state = (id: string) => (id === "awake" ? ("live" as const) : ("cached" as const));
  const thread = makeThreadShellFixture({
    id: ThreadId.make("question"),
    title: "Generating",
    environmentId: EnvironmentId.make("awake"),
    remoteWorking: true,
    hasPendingUserInput: true,
  });
  expect(timeline([thread], state).rows).toMatchObject([{ questions: true, running: true }]);
  expect(liveSearchHosts(["sleeping", "awake"], state)).toEqual(["awake"]);
  expect(visibleHostThreads([thread], null, state)).toEqual([]);
});

it("lists unseen results as new, drops a failure once seen and names a usage limit", () => {
  const thread = (id: string, over: Partial<Parameters<typeof makeThreadShellFixture>[0]>) =>
    makeThreadShellFixture({
      id: ThreadId.make(id),
      environmentId: EnvironmentId.make("a"),
      ...over,
    });
  const at = "2026-01-01T10:00:00Z";
  const run = (status: "failed" | "completed") => ({
    ...makeThreadShellFixture().latestRun!,
    status,
    requestedAt: at,
    startedAt: at,
    completedAt: at,
  });
  const failed = (lastErrorClass?: "usage_limit") => ({
    ...makeThreadShellFixture().runtime!,
    status: "failed" as const,
    ...(lastErrorClass ? { lastErrorClass } : {}),
  });
  const before = "2026-01-01T09:00:00Z";
  const after = "2026-01-01T11:00:00Z";
  const threads = [
    thread("done", { latestRun: run("completed"), lastVisitedAt: before }),
    thread("failed", { latestRun: run("failed"), runtime: failed(), lastVisitedAt: before }),
    thread("seen", { latestRun: run("failed"), runtime: failed(), lastVisitedAt: after }),
    thread("limit", {
      latestRun: run("failed"),
      runtime: failed("usage_limit"),
      lastVisitedAt: after,
    }),
  ];
  const all = timeline(threads, () => "live");
  const value = Object.fromEntries(all.rows.map((row) => [row.thread.id, row.value]));
  expect(value).toEqual({ done: "unread", failed: "failed", seen: null, limit: "limited" });
  expect(all.rows.filter((row) => row.new)).toHaveLength(2);
});

it("keeps a cached question while its computer is away", () => {
  const thread = makeThreadShellFixture({
    environmentId: EnvironmentId.make("asleep"),
    connectionPhase: "offline",
    hasPendingUserInput: true,
    remoteWorking: true,
  });
  expect(timeline([thread], () => "cached").rows).toMatchObject([
    { value: "questions", running: false, offline: true },
  ]);
});

it("puts what a thread asks the person before a failed check, and the failed check first otherwise", () => {
  const order = (fields: Parameters<typeof makeThreadShellFixture>[0], hasDetail: boolean) =>
    rowLineOrder(timelineRow(makeThreadShellFixture(fields), () => "live").questions, hasDetail);
  for (const waits of [
    { hasPendingUserInput: true },
    { hasPendingApprovals: true },
    { pendingGuestMessageCount: 1 },
  ]) {
    expect(order(waits, false)).toEqual(["status", "pullRequest", "line"]);
    expect(order(waits, true)).toEqual(["status", "pullRequest", "line"]);
  }
  expect(order({}, false)).toEqual(["pullRequest", "line", "status"]);
  expect(order({}, true)).toEqual(["pullRequest", "status", "line"]);
});

it("names each sleeping computer with its age, and the phone when it is the one offline", () => {
  const hosts = [
    { environmentId: "a", environmentLabel: "Office", displayUrl: "host:13774" },
    { environmentId: "b", environmentLabel: "Home", displayUrl: "host:13773" },
  ];
  const now = Date.parse("2026-01-01T12:00:00Z");
  const saved = (id: string) => now - (id === "a" ? 5 : 120) * 60_000;
  const notice = (state: (id: string) => "live" | "cached", connected = true, list = hosts) =>
    timelineOfflineNotice(list, state, connected, saved, now);
  const homeAway = (id: string) => (id === "a" ? "live" : "cached");
  expect(notice(homeAway)).toBe("Home is asleep · saved 2h ago");
  expect(notice(() => "cached")).toBe(
    "Office is asleep · saved 5m ago\nHome is asleep · saved 2h ago",
  );
  expect(notice(() => "cached", false)).toBe("You’re offline · saved 5m ago");
  expect(notice(() => "live")).toBeNull();
  const sameName = hosts.map((host) => ({ ...host, environmentLabel: "hephaistos" }));
  expect(notice(homeAway, true, sameName)).toContain("hephaistos (host:13773)");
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

it("keeps directly paired hosts readable across sign-out but rejects revoked Connect grants", () => {
  const expired = { lastVerifiedAtMs: null, ageMs: null, expired: true, windowMs: 86400000 };
  const window = { session: expired, environments: new Map() };
  expect(hostReadingState(window, false, "a", "pair-1", true, undefined)).toBe("live");
  expect(hostReadingState(window, false, "a", "pair-1", false, undefined)).toBe("expired");
  expect(hostReadingState(window, false, "a", "nostreka-connect:a", true, undefined)).toBe(
    "expired",
  );
  // A direct channel outlives Connect, for longer than saved content may be read.
  for (const [grantOnline, state] of [
    [true, "live"],
    [false, "expired"],
  ] as const)
    expect(hostReadingState(window, false, "a", "nostreka-connect:a", true, grantOnline)).toBe(
      state,
    );
  const fresh = { ...expired, expired: false };
  expect(
    hostReadingState(
      { session: fresh, environments: new Map([["a", fresh]]) },
      true,
      "a",
      "nostreka-connect:a",
      true,
      undefined,
    ),
  ).toBe("expired");
});

it("blocks queue and approvals until verified, and removes access to cached diffs on expiry", () => {
  expect(threadAccess("live", false, true, true).canOperate).toBe(true);
  expect(threadAccess("live", true, true, true).live).toBe(false);
  expect(threadAccess("live", false, true, false).canOperate).toBe(false);
  expect(threadAccess("cached", false, true, true)).toEqual({
    readable: true,
    live: false,
    canOperate: false,
  });
  expect(threadAccess("expired", false, true, true)).toEqual({
    readable: false,
    live: false,
    canOperate: false,
  });
  expect(threadAccess("live", false, false, true).readable).toBe(false);
});

it("keeps an offline draft on its saved computer and offers the live computer for retargeting", () => {
  const saved = { environmentId: "A" };
  const live = { environmentId: "B" };
  const hosts = [saved, live];
  const state = (id: string) => (id === "B" ? ("live" as const) : ("expired" as const));
  const draft = draftDestination(hosts, state, "A");
  expect(draft).toEqual({ id: "A", choices: [live] });
  expect(draftDestination(hosts, state, draft.choices[0]!.environmentId).id).toBe("B");
  expect(draftDestination(hosts, state, undefined, "A").id).toBe("B");
  expect(draftDestination(hosts, () => "live", undefined, "B").id).toBe("B");
});

it("targets the selected repo and removes default-only actions for other and reference locations", () => {
  const primary = { location: { id: "a", cwd: "/a" }, attachment: { role: "working" } };
  const other = { location: { id: "b", cwd: "/b" }, attachment: { role: "working" } };
  expect(proWorkspace([primary, other], "b", "/a")).toEqual({
    active: other,
    cwd: "/b",
    allowDefaultActions: false,
  });
  expect(
    proWorkspace([{ ...primary, attachment: { role: "reference" } }], null, "/a")
      .allowDefaultActions,
  ).toBe(false);
  expect(proWorkspace([], null, "/a")).toMatchObject({ cwd: "/a", allowDefaultActions: true });
  const gone = { ...other, attachment: { role: "reference", managedReference: { expired: true } } };
  expect(proWorkspace([gone, primary], "b", "/a").active).toBe(primary);
  expect(proWorkspace([gone], "b", "/a")).toMatchObject({ active: undefined, cwd: "/a" });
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

it("counts what waits in Tet once, names a hidden Space's items and masks an unknown one's", () => {
  const work = EnvironmentId.make("work");
  const added = makeThreadShellFixture({
    id: ThreadId.make("added"),
    environmentId: work,
    hasPendingUserInput: true,
  });
  const page = { step: "code", site: "example.org" };
  const soon = { createdAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-01T01:00:00Z" };
  const action = {
    ...soon,
    status: "pending" as const,
    integration: "mail",
    tool: "send_mail",
    summary: "Mail · Send",
    args: {},
  };
  const snapshot = {
    ...new NostrekaTetClient().getSnapshot(),
    ...({
      grant: "online",
      contactThreads: [{ environmentId: "home", threadId: "tet" }],
      catalog: {
        homeEnvironmentId: "home",
        available: true,
        spaces: [
          { id: "personal" },
          { id: "secret", visibleToOthers: false, archived: true },
          { id: "filed", archived: true },
        ],
        contactWaiting: true,
        waitingJobs: [
          { environmentId: work, threadId: "added", spaceId: "personal", title: "Added" },
          { environmentId: work, threadId: "own", spaceId: "secret", title: "Own", page },
          { environmentId: work, threadId: "lost", spaceId: "gone", title: "Leaked", page },
          { environmentId: work, threadId: "other", spaceId: "personal", title: "Other", page },
        ],
        integrationActions: [
          {
            ...action,
            id: "helper",
            spaceId: "secret",
            origin: { environmentId: work, threadId: "own" },
          },
          {
            ...action,
            id: "tet",
            spaceId: "secret",
            origin: { environmentId: "home", threadId: "tet" },
          },
          { ...action, id: "lost", spaceId: "gone" },
          // An older home still leaves out what a hidden Space asks.
          { id: "old", spaceId: "secret", status: "pending", ...soon },
          {
            id: "late",
            spaceId: "personal",
            status: "pending",
            ...soon,
            expiresAt: soon.createdAt,
          },
        ],
        decisions: [
          { spaceId: "secret", issue: "ab12", title: "Decide" },
          { spaceId: "gone", issue: "cd34", title: "Leaked" },
          { spaceId: "filed", issue: "ef56", title: "Archived" },
        ],
        integrationSignIns: [
          { id: "mail", spaceId: "personal", name: "Mail" },
          { id: "bank", spaceId: "secret" },
        ],
      },
    } satisfies Partial<NostrekaTetSnapshot>),
  };
  const items = tetWaiting(snapshot, Date.parse("2026-01-01T00:30:00Z"));
  const list = timeline([added], () => "live", undefined, items);
  expect(
    list.waiting.map(({ kind, spaceId, masked, title, page }) =>
      [kind, spaceId, masked, title, page?.site].slice(0, page ? 5 : 4),
    ),
  ).toEqual([
    ["question", "personal", false, undefined],
    ["helper", "secret", false, "Own", "example.org"],
    ["helper", "gone", true, undefined],
    ["helper", "personal", false, "Other", "example.org"],
    ["action", "secret", false, undefined],
    ["action", "secret", false, undefined],
    ["action", "gone", true, undefined],
    ["action", "secret", true, undefined],
    ["decision", "secret", false, "Decide"],
    ["decision", "gone", true, undefined],
    ["decision", "filed", false, "Archived"],
    ["signIn", "personal", false, "Mail"],
    ["signIn", "secret", true, undefined],
  ]);
  // Tet's conversation cannot show a question from a hidden Space, so its own thread opens.
  const own = { environmentId: work, threadId: "own" };
  expect(
    list.waiting.flatMap((item) => {
      const thread = waitingThread(item, snapshot);
      return thread ? [[item.id, thread]] : [];
    }),
  ).toEqual([
    [`helper/${JSON.stringify([work, "own"])}`, own],
    ["action/helper", own],
  ]);
  // A card without its thread does not hide the question, and one with it does not repeat it.
  const card = { id: "m", spaceId: "secret", state: "question", canStop: false } as const;
  const helpers = (matters: NostrekaTetSnapshot["contact"]["matters"]) =>
    tetWaiting({ ...snapshot, contact: { ...snapshot.contact, workReady: true, matters } }, 0)
      .filter((item) => item.kind === "helper" && item.spaceId === "secret")
      .map((item) => item.title);
  expect(helpers([card])).toEqual(["Own"]);
  expect(helpers([{ ...card, title: "Own", thread: own }])).toEqual(["Own"]);
  // A helper's own row keeps its question while its computer is away, so Tet does not repeat it.
  expect(timeline([added], () => "cached", undefined, items).waiting).toHaveLength(13);
});

it("shows a draft only in its own Space, and none of its text where that Space is unknown", () => {
  const draft = (text: string, spaceId?: string) => ({ text, attachments: [], spaceId });
  const key = (name: string) => `new-task:projectless-${name}`;
  const drafts = {
    [key("own")]: draft("Shopping list"),
    [key("garden")]: draft("Water the shopping trees", "garden-project"),
    [key("hidden")]: draft("Secret shopping", "hidden"),
    // Its Space is gone, or nobody has said yet what it is.
    [key("gone")]: draft("Old shopping", "gone"),
    [key("empty")]: draft(" ", "garden"),
    "new-task:in-a-project": draft("Shopping in a project"),
  };
  const spaces: Record<string, { visibleToOthers?: boolean }> = {
    personal: {},
    garden: {},
    "garden-project": {},
    hidden: { visibleToOthers: false },
  };
  const rows = (query = "", spaceIds: readonly string[] = []) =>
    draftRows(
      drafts,
      query,
      spaceIds,
      (id) => spaces[id],
      (id) => (id === "garden-project" ? "garden" : id),
    ).map((row) => [row.key.slice(key("").length), row.masked]);
  expect(rows()).toEqual([
    ["own", false],
    ["garden", false],
    ["hidden", false],
    ["gone", true],
  ]);
  expect(rows("", ["garden"])).toEqual([["garden", false]]);
  expect(rows("", ["personal"])).toEqual([["own", false]]);
  expect(rows("", ["hidden"])).toEqual([["hidden", false]]);
  // A match would tell what a masked draft says.
  expect(rows("shopping")).toEqual([
    ["own", false],
    ["garden", false],
    ["hidden", false],
  ]);
});

it("finds a passage's own Space, also a hidden one, and none for an unknown Space", () => {
  const ref = (threadId: string, source = "chatgpt") => ({
    source,
    environmentId: "home",
    threadId,
  });
  const catalog = {
    spaces: [{ id: "personal" }, { id: "secret", visibleToOthers: false }],
    history: [
      { ref: ref("offer"), spaceId: "secret" },
      { ref: ref("lost"), spaceId: "gone" },
    ],
    files: [{ id: "note", spaceId: "personal" }],
  };
  const spaceOf = (_: string, id: string) => (id === "live" ? catalog.spaces[1] : undefined);
  const refs = [
    ref("offer"),
    ref("live", "seszat"),
    ref("note", "library"),
    ref("tet-old", "tet"),
    ref("lost"),
    ref("offer", "backup"),
    ref("unplaced", "seszat"),
  ];
  expect(refs.map((hit) => passageSpace(catalog, hit, spaceOf)?.id)).toEqual([
    "secret",
    "secret",
    "personal",
    "personal",
    undefined,
    undefined,
    undefined,
  ]);

  const fileRef = {
    version: 1 as const,
    spaceId: "personal",
    itemId: "doc1",
    revisionId: "r1",
    currentRevisionId: "r2",
    origin: "saved" as const,
    delivery: "confirmed" as const,
  };
  const catalogWithFileRefs = {
    ...catalog,
    files: [{ id: "note", spaceId: "personal", fileRef }],
  };
  expect(
    passageSpace(catalogWithFileRefs, { ...ref("note", "library"), fileRef }, spaceOf)?.id,
  ).toBe("personal");
  // Unauthorized Space in fileRef must never resolve or expose its title.
  expect(
    passageSpace(
      catalogWithFileRefs,
      { ...ref("note", "library"), fileRef: { ...fileRef, spaceId: "forbidden" } },
      spaceOf,
    ),
  ).toBeUndefined();
  // Unsupported fileRef falls back to legacy exact ID lookup.
  expect(
    passageSpace(
      catalogWithFileRefs,
      { ...ref("note", "library"), fileRef: { ...fileRef, version: 2 } },
      spaceOf,
    )?.id,
  ).toBe("personal");
  expect(passageSpace(catalogWithFileRefs, ref("doc1", "library"), spaceOf)?.id).toBe("personal");
});

it("groups child tasks by Space without exposing private links or crossing isolated Spaces", () => {
  const first = { spaceId: "own", issue: "a", threadIds: ["root"] };
  const child = { spaceId: "own", issue: "b", threadIds: ["child"], closed: true };
  const links = [
    first,
    child,
    { ...first, spaceId: "private" },
    { ...first, spaceId: "shared", title: "Visible" },
  ];
  const ids = ["root", "child"];
  const groups = linkedTasks(links, { id: "own", seesOthers: true }, ids);
  expect([...groups.keys()]).toEqual(["own", "shared"]);
  expect(groups.get("own")).toEqual([first, child]);
  expect([...linkedTasks(links, { id: "own", seesOthers: false }, ids).keys()]).toEqual(["own"]);
});

it("ends a reservation only for its own move, never while the outcome is open", () => {
  const reservation = { handoffId: "a".repeat(32), environmentId: "laptop", threadId: "moved" };
  type Handoff = NonNullable<Parameters<typeof handoffArrived>[0]>;
  const move = (state: Handoff["state"], patch = {}) =>
    ({ ...reservation, label: "Laptop", state, ...patch }) as unknown as Handoff;
  const arrived = (handoff: Handoff | null | undefined) => handoffArrived(handoff, reservation);
  expect(arrived(move("departed"))).toBe(true);
  expect(arrived(move("failed"))).toBe(false);
  expect(arrived(move("pending"))).toBe(undefined);
  expect(arrived(move("departing"))).toBe(undefined);
  expect(arrived(null)).toBe(undefined);
  // An earlier attempt that failed says nothing about this one.
  expect(arrived(move("failed", { handoffId: "b".repeat(32) }))).toBe(undefined);
});

// Guessing here either drops an arrived thread's Space or keeps a dead reservation for good.
it("ends an abandoned reservation only on proof", () => {
  const reservation = {
    handoffId: "a".repeat(32),
    environmentId: "laptop",
    threadId: "moved",
    expires: 100,
  };
  const waiting = { handoff: { ...reservation, label: "Laptop", state: "pending" } } as never;
  const abandoned = (
    source: Parameters<typeof handoffAbandoned>[0],
    wasPending: boolean,
    now: number,
    has?: boolean,
  ) => handoffAbandoned(source, reservation, wasPending, now, () => has);
  expect(abandoned({}, true, 0)).toBe(false);
  expect(abandoned({}, false, 99, false)).toBe(undefined);
  expect(abandoned({}, false, 100, true)).toBe(true);
  expect(abandoned({}, false, 100, false)).toBe(false);
  // Either computer is away, or the move is still there.
  expect(abandoned({}, false, 100)).toBe(undefined);
  expect(abandoned(undefined, true, 100, false)).toBe(undefined);
  expect(abandoned(waiting, true, 100, false)).toBe(undefined);
});

// Tet's conversation counts as Personal, so an iPad's command palette could send it away.
it("never moves Tet's own conversation", () => {
  expect(handoffBlock("personal", true, true, false)).toBe("tet-conversation");
  expect(handoffBlock("personal", true, false, false)).toBe(null);
});

it("shows guidance cards in every Space but an unknown one", () => {
  const spaces = [
    { id: "open", seesOthers: true, visibleToOthers: true },
    { id: "blind", seesOthers: false, visibleToOthers: true },
    { id: "hidden", seesOthers: true, visibleToOthers: false },
    { id: "archived", seesOthers: true, visibleToOthers: true, archived: true },
  ];
  const shown = ["personal", "open", "blind", "hidden", "archived", "gone"].filter((id) =>
    takesOwnRules(id, spaces),
  );
  expect(shown).toEqual(["personal", "open", "blind", "hidden", "archived"]);
});

it("reaches a Space's own projects even when hidden", () => {
  const hidden = { id: "lessmore", seesOthers: false, visibleToOthers: false };
  const project = { ...hidden, id: "game", parentId: "lessmore", kataProject: "game" };
  const other = { id: "other", seesOthers: true, visibleToOthers: true };
  const links = [
    { spaceId: "game", issue: "a", threadIds: ["t1"] },
    { spaceId: "other", issue: "b", threadIds: ["t1"], title: "Cross-space" },
  ];
  expect([...linkedTasks(links, hidden, ["t1"], [hidden, project, other]).keys()]).toEqual([
    "game",
  ]);
});

it("hides threads from a hidden Personal under another Space's task", () => {
  const hiddenPersonal = { id: "personal", visibleToOthers: false, seesOthers: false };
  const visiblePersonal = { id: "personal", visibleToOthers: true, seesOthers: true };
  const workProject = { id: "work-proj", parentId: "work", seesOthers: true };
  const personalProject = {
    id: "personal-proj",
    parentId: "personal",
    seesOthers: false,
    visibleToOthers: false,
  };
  expect(taskCanShowThread(workProject, hiddenPersonal)).toBe(false);
  expect(taskCanShowThread(workProject, visiblePersonal)).toBe(true);
  expect(taskCanShowThread(personalProject, hiddenPersonal)).toBe(true);
});

it("names a remote tab only when neither its page nor its thread is private", () => {
  const thread = { environmentId: "a", threadId: "t" };
  const tab = {
    remote: {
      browser: "b",
      worker: "w",
      peer: "p",
      thread: ThreadId.make("t"),
      tab: PreviewTabId.make("tab"),
    },
    environmentId: "a",
    title: "Payroll",
    origin: "https://example.com",
    personal: false,
    generation: 1,
    private: false,
    controller: "agent",
    edited: false,
    idle: 0,
    canCloseUnused: false,
  } as const;
  const row = ({
    page = tab as Parameters<typeof remoteTabRow>[0],
    hidden = false,
    masked = false,
    space = { id: "personal" } as TetSpace | null,
    known = true,
    state = "live" as "live" | "cached" | "expired",
  } = {}) =>
    remoteTabRow(
      page,
      hidden ? [thread] : [],
      () => state,
      () => masked,
      () => space ?? undefined,
      known
        ? { rootThreadId: tab.remote.thread, relationshipToParent: null, parentThreadId: null }
        : null,
    );
  const page = { title: "Payroll", origin: "https://example.com" };
  expect(row()).toEqual({ page, thread: "listed", reachable: true });
  expect(row({ page: { ...tab, private: true } })).toMatchObject({ page: null, thread: "listed" });
  expect(row({ masked: true })).toMatchObject({ page: null, thread: "private" });
  expect(row({ hidden: true })).toMatchObject({ page, thread: "tet" });
  const child = remoteTabRow(
    tab,
    [],
    () => "live",
    (_, id) => id === "parent",
    () => undefined,
    {
      rootThreadId: ThreadId.make("parent"),
      parentThreadId: ThreadId.make("parent"),
      relationshipToParent: "subagent",
    },
  );
  expect(child).toMatchObject({ page: null, thread: "private" });
  // The list of private threads leaves out Tet's helpers, also one in an unknown Space.
  expect(row({ hidden: true, space: null })).toMatchObject({ page: null, thread: "private" });
  const secret = { id: "secret", visibleToOthers: false };
  expect(row({ hidden: true, space: secret })).toMatchObject({ page, thread: "tet" });
  expect(row({ state: "cached" })).toMatchObject({ thread: "listed", reachable: false });
  expect(row({ state: "expired" })).toEqual({ page: null, thread: "unknown", reachable: false });
  expect(row({ known: false })).toEqual({ page: null, thread: "unknown", reachable: false });
  // The person's own page has no computer that could be offline.
  const own = { ...tab, personal: true, remote: { ...tab.remote, peer: "@personal" } };
  expect(row({ page: own, known: false, state: "expired" })).toEqual({
    page,
    thread: "none",
    reachable: true,
  });
});

it("prefers an attached reference when preparing a fresh workspace for an expired location", () => {
  const refSameDir = {
    attachment: { role: "reference" },
    location: { id: "loc-ref", gitDirectory: "/repo/.git", gitCommonDirectoryIdentity: "repo-1" },
    repository: { canonicalKey: "github.com/nostreka/app" },
  };
  const expired = {
    attachment: { role: "working" },
    location: {
      id: "loc-exp",
      gitDirectory: "/repo/.git/worktrees/old",
      gitCommonDirectoryIdentity: "repo-1",
    },
    repository: { canonicalKey: "github.com/nostreka/app" },
  };
  expect(preferredPrepareSource(expired, [refSameDir])).toBe("loc-ref");

  const refSameCanonical = {
    attachment: { role: "reference" },
    location: {
      id: "loc-clone",
      gitDirectory: "/clone/.git",
      gitCommonDirectoryIdentity: "repo-2",
    },
    repository: { canonicalKey: "github.com/Nostreka/App" },
  };
  expect(preferredPrepareSource(expired, [refSameCanonical])).toBe("loc-clone");

  expect(preferredPrepareSource(expired, [])).toBe("loc-exp");

  const gone = {
    ...refSameDir,
    attachment: { role: "reference", managedReference: { expired: true } },
  };
  expect(preferredPrepareSource(expired, [gone])).toBe("loc-exp");
  expect(preferredPrepareSource(expired, [gone, refSameCanonical])).toBe("loc-clone");
});

it.each(CASES)("the list of threads $name", ({ spaces, threads, chosen = [], list }) => {
  const environmentId = EnvironmentId.make("a");
  const now = Date.parse("2026-01-31T12:00:00Z");
  const at = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const placed = new Map(threads.map((thread) => [thread.id, thread.spaceId]));
  const shells = threads.map(({ id, days, ...thread }) => ({
    ...makeThreadShellFixture({
      id: ThreadId.make(id),
      environmentId,
      latestUserMessageAt: at(days),
      ...(thread.pinned ? { pinnedAt: at(days) } : {}),
      ...(thread.settled ? { settledOverride: "settled" as const, settledAt: at(0) } : {}),
      ...(thread.waiting ? { hasPendingUserInput: true } : {}),
      ...(thread.running ? { remoteWorking: true } : {}),
      ...(thread.unread
        ? {
            lastVisitedAt: at(days + 1),
            latestRun: {
              ...makeThreadShellFixture().latestRun!,
              status: "completed" as const,
              requestedAt: at(days),
              startedAt: at(days),
              completedAt: at(days),
            },
          }
        : {}),
    }),
  }));
  const hidden = threads.flatMap((thread) =>
    thread.hidden ? [{ environmentId, threadId: thread.id }] : [],
  );
  const { rows } = timeline(
    visibleHostThreads(shells, hidden, () => "live"),
    () => "live",
  );
  const found = openThreads(
    rows,
    spaces,
    (_, id) => spaces.find((space) => space.id === placed.get(id)),
    chosen,
  );
  const ids = (part: typeof rows) => part.map((row) => row.thread.id);
  expect({
    pinned: ids(found.pinned),
    groups: Object.fromEntries(found.groups.map((group) => [group.space.id, ids([...group.rows])])),
    singles: ids(found.singles),
  }).toEqual(list);
});
