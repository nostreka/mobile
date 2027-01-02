import { describe, expect, it, vi } from "vite-plus/test";

import { canUndo } from "./guidance";
import type { ConnectSessionSnapshot } from "./connectSession";
import type { NostrekaHostRouter } from "./hostRouter";
import type { SandboxJsonStore } from "./sandboxStore";
import {
  backgroundConsultations,
  conversationRows,
  decodeCaretaker,
  decodeDelivery,
  matterDraftKey,
  canOpenWorkThread,
  NostrekaTetClient,
  waitingThread,
  type TetContactPage,
} from "./tetClient";

const HOME = "env-home";
const CONTACT = { source: "seszat", environmentId: HOME, threadId: "tet-thread" } as const;
const HOST_GRANT = {
  hostId: "athena",
  routeId: "route-host",
  name: "Athena",
  environmentId: HOME,
  httpBaseUrl: "https://athena.remote.invalid",
  wsBaseUrl: "wss://athena.remote.invalid",
  online: true,
} as ConnectSessionSnapshot["authorizedHosts"][number];
const TET_GRANT = {
  hostId: "athena",
  routeId: "route-tet",
  name: "Athena",
  owner: "owner",
  homeEnvironmentId: HOME,
  online: true,
};

function makeQueue<T>() {
  const items: Array<T> = [];
  const waiting: Array<(item: T) => void> = [];
  return {
    push(item: T) {
      const waiter = waiting.shift();
      if (waiter === undefined) items.push(item);
      else waiter(item);
    },
    next: (): Promise<T> =>
      items.length > 0
        ? Promise.resolve(items.shift()!)
        : new Promise<T>((resolve) => waiting.push(resolve)),
    get size() {
      return items.length;
    },
  };
}

interface TetCall {
  readonly method: string;
  readonly foreground: boolean;
  readonly spaceId: string;
  readonly params: Record<string, unknown> | undefined;
  readonly signal: AbortSignal | undefined;
  readonly disconnect: () => void;
  readonly answer: (status: number, data: unknown) => void;
}

/** Every host route of this router throws, so Tet can only use `tetCall`. */
function makeTetOnlyRouter() {
  const calls = makeQueue<TetCall>();
  // The change feed runs beside every other call, so tests answer it separately.
  const changes = makeQueue<TetCall>();
  let count = 0;
  const tetCall = (
    method: string,
    spaceId: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
    foreground = false,
  ) =>
    new Promise<{ readonly status: number; readonly data: unknown }>((resolve, reject) => {
      if (method !== "changes") count++;
      signal?.addEventListener("abort", () => reject(new Error("Aborted.")), { once: true });
      (method === "changes" ? changes : calls).push({
        foreground,
        method,
        spaceId,
        params,
        signal,
        disconnect: () => reject(new Error("Connection lost.")),
        answer: (status, data) => resolve({ status, data }),
      });
    });
  const hostRoute = () => {
    throw new Error("Tet used a host route.");
  };
  const router = {
    tetCall: tetCall as NostrekaHostRouter["tetCall"],
    fetch: hostRoute,
    fetchBytes: hostRoute,
    createWebSocket: hostRoute,
    ensureHostClient: hostRoute,
  };
  return {
    router,
    next: calls.next,
    nextChanges: changes.next,
    get count() {
      return count;
    },
  };
}

function makeSession(snapshot: Partial<ConnectSessionSnapshot>) {
  let current: ConnectSessionSnapshot = {
    phase: "connected",
    signIn: null,
    authorizedHosts: [HOST_GRANT],
    tetGrant: null,
    lastError: null,
    ...snapshot,
  };
  const listeners = new Set<(snapshot: ConnectSessionSnapshot) => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener: (snapshot: ConnectSessionSnapshot) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    emit(patch: Partial<ConnectSessionSnapshot>) {
      current = { ...current, ...patch };
      for (const listener of listeners) listener(current);
    },
  };
}

function makeMemoryStorage(initial: unknown = null) {
  let value = initial;
  const store: SandboxJsonStore = {
    load: async () => value,
    save: async (next) => {
      value = structuredClone(next);
    },
    delete: async () => {
      value = null;
    },
  };
  return {
    store,
    get value() {
      return value;
    },
  };
}

const nextChange = (client: NostrekaTetClient, ready = () => true) =>
  new Promise<void>((resolve) => {
    const unsubscribe = client.subscribe(() => {
      if (!ready()) return;
      unsubscribe();
      resolve();
    });
  });

const page = (version: string, ids: ReadonlyArray<string>, hasOlder: boolean): TetContactPage => ({
  ref: CONTACT,
  version,
  title: "Tet",
  messages: ids.map((id) => ({
    id,
    ref: { ...CONTACT, messageId: id },
    role: "assistant",
    author: "Tet",
    text: id,
    createdAt: "2026-12-18T08:00:00.000Z",
    files: [],
  })),
  workLog: [],
  requests: [],
  running: false,
  readOnly: false,
  hasOlder,
});

async function openDrafts(client: NostrekaTetClient) {
  client.start();
  if (client.draftsReady()) return;
  await new Promise<void>((resolve) => {
    const unsubscribe = client.subscribeDrafts(() => {
      if (!client.draftsReady()) return;
      unsubscribe();
      resolve();
    });
  });
}

/** Queues the composer's text and starts its delivery. */
async function send(client: NostrekaTetClient, commandId: string) {
  await client.queueDraft(() => commandId);
  return { delivered: client.deliver() };
}

const outbox = (client: NostrekaTetClient) =>
  client
    .getDraft()
    .outbox.map(({ commandId, tried, stopped }) =>
      [commandId, tried && "tried", stopped].filter(Boolean).join(" "),
    );

// Catches a release offered as a plain switch, which would skip choosing what it publishes.
it("keeps a release apart from the actions with a switch", () => {
  const publication = {
    runId: 1,
    workflowId: 2,
    name: "Release",
    job: "publish",
    step: "Upload",
    asset: "app.zip",
    inputs: {},
  };
  const grant = {
    id: "one",
    repository: "github.com/studio/app",
    base: "main",
    host: "Desk",
    account: "ada",
    ready: true,
    actions: ["merge", "timetable", "release"],
    supported: ["merge", "timetable", "release", "later"],
    canPublish: true,
    publication,
  };
  const { grants, hosts } = decodeDelivery({
    grants: [grant],
    hosts: [
      { environmentId: "desk", name: "Desk", actions: ["merge", "release"] },
      { environmentId: "watch", name: "Watch", actions: [], canPublish: true },
      { environmentId: "tool", name: "Tool", actions: [] },
      { environmentId: "old", name: "Old", actions: ["release"] },
    ],
  });
  expect(grants[0]).toMatchObject({
    actions: ["merge", "timetable"],
    supported: ["merge", "timetable"],
    canPublish: true,
    publication,
  });
  expect(hosts.map((host) => [host.environmentId, host.actions])).toEqual([
    ["desk", ["merge"]],
    ["watch", []],
    ["tool", []],
  ]);
});

describe("NostrekaTetClient", () => {
  it("blocks host prefetch until the disk exclusion is known and always blocks the contact pair", async () => {
    const load = Promise.withResolvers<unknown>();
    const client = new NostrekaTetClient({
      draftStorage: makeMemoryStorage().store,
      session: makeSession({ phase: "idle", tetGrant: null }),
      storage: { ...makeMemoryStorage().store, load: () => load.promise },
    });
    expect(canOpenWorkThread(client.getSnapshot(), HOME, CONTACT.threadId)).toBe(false);
    client.start();
    expect(canOpenWorkThread(client.getSnapshot(), HOME, "work")).toBe(false);
    const ready = nextChange(client);
    load.resolve({ version: 1, threads: [CONTACT] });
    await ready;
    expect(canOpenWorkThread(client.getSnapshot(), HOME, CONTACT.threadId)).toBe(false);
    expect(canOpenWorkThread(client.getSnapshot(), HOME, "work")).toBe(true);
  });

  it("does not take a plain reservation from an older home for a place in the Space", async () => {
    const tet = makeTetOnlyRouter();
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({ tetGrant: { ...TET_GRANT, online: false } }),
      storage: makeMemoryStorage().store,
    });
    const from = { environmentId: HOME, threadId: "work" };
    const ask = async (value: object) => {
      const reserved = client.reserveHandoff("garden", "laptop", from);
      const call = await tet.next();
      expect(call.params).toEqual({ environmentId: "laptop", handoffFrom: from });
      call.answer(200, { value });
      return reserved;
    };
    const place = { environmentId: "laptop", threadId: "moved" };
    expect(await ask(place)).toBe(null);
    expect(await ask({ ...place, handoffId: "a".repeat(32) })).toMatchObject({
      ...place,
      handoffId: "a".repeat(32),
      handoffFrom: from,
    });
  });

  it("sends the queue in order, once each, across lost answers and a restart", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: { ...TET_GRANT, online: false } });
    const disk = makeMemoryStorage();
    const options = {
      session,
      router: tet.router,
      storage: makeMemoryStorage().store,
      draftStorage: disk.store,
    };
    const client = new NostrekaTetClient(options);
    await openDrafts(client);
    client.setText("First");
    client.setAnswer("question", { field: { customAnswer: "Yes" } });
    const { delivered } = await send(client, "one");
    expect(client.getDraft().text).toBe("");
    const lost = await tet.next();
    expect(lost.params).toEqual({ commandId: "one", text: "First" });
    expect(disk.value).toMatchObject({
      personal: { outbox: [{ commandId: "one", text: "First", tried: true }] },
    });
    // Written while the first is on its way.
    client.setText("Second");
    await client.queueDraft(() => "two");
    client.setText("Third");
    lost.disconnect();
    await delivered;
    // What a message sent again pointed at must reach Tet with it.
    const pointed = { text: "", quote: "Line", reply: { messageId: "m0", text: "Earlier" } };
    await client.queueMessage({ commandId: "three", ...pointed }, client.draftSession());
    expect(outbox(client)).toEqual(["one tried", "two", "three"]);
    expect(tet.count).toBe(1);

    const restarted = new NostrekaTetClient(options);
    await openDrafts(restarted);
    expect(restarted.getDraft()).toEqual(client.getDraft());
    expect(restarted.getDraft().answers.get("question")?.field?.customAnswer).toBe("Yes");
    const retried = restarted.deliver();
    const repeated = await tet.next();
    expect(repeated.params).toEqual(lost.params);
    // A second trigger, such as the next poll, must not start a second delivery.
    await restarted.deliver();
    repeated.answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    const second = await tet.next();
    expect(second.params).toEqual({ commandId: "two", text: "Second" });
    second.answer(200, { value: { ref: CONTACT, messageId: "m2" } });
    const third = await tet.next();
    expect(third.params).toEqual({ commandId: "three", ...pointed });
    third.answer(200, { value: { ref: CONTACT, messageId: "m3" } });
    await retried;
    expect(tet.count).toBe(4);
    expect(restarted.getDraft()).toMatchObject({ text: "Third", outbox: [] });
    session.emit({ phase: "revoked", tetGrant: null });
    expect(restarted.getDraft()).toMatchObject({ text: "", outbox: [] });
    expect(restarted.getDraft().answers.size).toBe(0);
    expect(disk.value).toBeNull();
  });

  it("holds the queue at a rejected message until the person takes it back or removes it", async () => {
    const tet = makeTetOnlyRouter();
    const options = {
      router: tet.router,
      session: makeSession({ tetGrant: { ...TET_GRANT, online: false } }),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    };
    const client = new NostrekaTetClient(options);
    await openDrafts(client);
    client.setText("Too long");
    await client.queueDraft(() => "bad");
    client.setText("Behind");
    const { delivered } = await send(client, "next");
    (await tet.next()).answer(409, {});
    await delivered;

    const restarted = new NostrekaTetClient(options);
    await openDrafts(restarted);
    expect(outbox(restarted)).toEqual(["bad rejected", "next"]);
    await restarted.deliver();
    expect(tet.count).toBe(1);
    restarted.setText("Newer draft");
    await restarted.withdrawMessage("bad", true);
    expect(restarted.getDraft().text).toBe("Too long\n\nNewer draft");
    const rest = restarted.deliver();
    const next = await tet.next();
    expect(next.params).toEqual({ commandId: "next", text: "Behind" });
    // Its delivery is under way, so neither a copy nor a removal may race it.
    await restarted.withdrawMessage("next", true);
    expect(outbox(restarted)).toEqual(["next tried"]);
    next.disconnect();
    await rest;
    const check = restarted.checkDelivery("next");
    const lookup = await tet.next();
    expect([lookup.method, lookup.params]).toEqual([
      "postOutcome",
      { kind: "tet", commandId: "next" },
    ]);
    lookup.answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    expect(await check).toBe(true);
    expect(restarted.getDraft()).toMatchObject({ text: "Too long\n\nNewer draft", outbox: [] });
  });

  it("reads the one pending message of earlier versions without sending it twice", async () => {
    const saved = (pending: object, text: string, revision: number) =>
      makeMemoryStorage({
        personal: { text, revision, answers: {}, pending: { commandId: "old", ...pending } },
      }).store;
    const open = async (draftStorage: SandboxJsonStore) => {
      const client = new NostrekaTetClient({
        router: makeTetOnlyRouter().router,
        session: makeSession({ tetGrant: { ...TET_GRANT, online: false } }),
        storage: makeMemoryStorage().store,
        draftStorage,
      });
      await openDrafts(client);
      return [client.getDraft().text, ...outbox(client)];
    };
    const sent = { text: "Sent", revision: 1 };
    expect(await open(saved({ ...sent, offline: "waiting" }, "Next", 2))).toEqual(["Next", "old"]);
    expect(await open(saved({ ...sent, offline: "tried" }, "Next", 2))).toEqual([
      "Next",
      "old tried",
    ]);
    // Sent online: the composer still held the same text, or an edited version of it.
    expect(await open(saved({ ...sent, queue: true }, "Sent", 1))).toEqual(["", "old tried"]);
    expect(await open(saved(sent, "Sent, edited", 2))).toEqual([
      "Sent, edited",
      "old tried failed",
    ]);
  });

  it("cannot dispatch before the retry payload is durable, including a sign-out during the write", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: { ...TET_GRANT, online: false } });
    const write = Promise.withResolvers<void>();
    const client = new NostrekaTetClient({
      session,
      router: tet.router,
      storage: makeMemoryStorage().store,
      draftStorage: { ...makeMemoryStorage().store, save: () => write.promise },
    });
    await openDrafts(client);
    client.setText("Message");
    const queued = client.queueDraft(() => "id");
    const delivered = client.deliver();
    await Promise.resolve();
    expect(tet.count).toBe(0);
    session.emit({ phase: "signed-out", tetGrant: null });
    write.resolve();
    await Promise.all([queued, delivered]);
    expect(tet.count).toBe(0);
  });

  it("retries a lost helper answer after restart without duplicating it or replacing the Tet draft", async () => {
    const tet = makeTetOnlyRouter();
    const options = {
      router: tet.router,
      session: makeSession({ tetGrant: { ...TET_GRANT, online: false } }),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    };
    const client = new NostrekaTetClient(options);
    await openDrafts(client);
    const matter = {
      id: "id",
      spaceId: "other",
      state: "question",
      runId: "run",
      canStop: true,
      request: { kind: "question", id: "q", prompt: "Choose", questions: [], dismissible: false },
    } as const;
    const action = { text: "Blue", answers: { color: "b" } };
    client.setText("For Tet");
    client.setAnswer(
      "q",
      { color: { selectedOptionValues: ["b"] } },
      matterDraftKey(CONTACT.threadId, matter),
    );
    const send = client.writeMatter(CONTACT.threadId, matter, action, () => "first");
    const call = await tet.next();
    expect(call.method).toBe("writeMatter");
    expect(call.params).toMatchObject({
      ...action,
      id: "id",
      targetThreadId: CONTACT.threadId,
      spaceId: "other",
      runId: "run",
      requestId: "q",
      commandId: "first",
    });
    call.disconnect();
    await expect(send).rejects.toMatchObject({ status: null });
    const restart = new NostrekaTetClient(options);
    await openDrafts(restart);
    expect(restart.getDraft().text).toBe("For Tet");
    expect(
      restart.getDraft(matterDraftKey(CONTACT.threadId, matter)).answers.get("q")?.color
        ?.selectedOptionValues,
    ).toEqual(["b"]);
    const retry = restart.writeMatter(
      CONTACT.threadId,
      { ...matter, runId: "next", request: { ...matter.request, id: "other" } },
      action,
      () => "duplicate",
    );
    const repeated = await tet.next();
    expect(repeated.params).toEqual(call.params);
    const save = options.draftStorage.save;
    options.draftStorage.save = async () => {
      throw new Error("Disk full");
    };
    repeated.answer(200, { value: { accepted: true } });
    await retry;
    let minted = false;
    await expect(
      restart.writeMatter(CONTACT.threadId, matter, action, () => {
        minted = true;
        return "duplicate";
      }),
    ).rejects.toThrow("Disk full");
    expect(minted).toBe(false);
    options.draftStorage.save = save;
    const confirmed = restart.getDraft(matterDraftKey(CONTACT.threadId, matter));
    expect(confirmed.pendingMatter).toBeUndefined();
    expect(confirmed.answers.has("q")).toBe(false);
  });

  it("follows the contact over the Tet grant: long poll, older page, backoff, actions, denial", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: TET_GRANT });
    const storage = makeMemoryStorage();
    let verifications = 0;
    const waits = makeQueue<{ readonly ms: number; readonly resolve: () => void }>();
    const client = new NostrekaTetClient({
      router: tet.router,
      session,
      storage: storage.store,
      draftStorage: makeMemoryStorage().store,
      onContactVerified: () => {
        verifications++;
      },
      wait: (ms, signal) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("Aborted.")), { once: true });
          waits.push({ ms, resolve });
        }),
    });

    client.start();
    (await tet.nextChanges()).answer(200, { revision: "r1" });
    const catalog = await tet.next();
    expect(catalog.foreground).toBe(false);
    expect([catalog.method, catalog.spaceId, catalog.params]).toEqual(["catalog", "personal", {}]);
    const learned = nextChange(client, () => client.getSnapshot().catalog !== null);
    catalog.answer(200, {
      value: {
        homeEnvironmentId: HOME,
        available: true,
        spaces: [{ id: "personal" }],
        contact: CONTACT,
      },
      revision: 1,
    });
    await learned;
    expect(client.isTetContactThread(HOME, "tet-thread")).toBe(true);
    expect(storage.value).toEqual({
      version: 1,
      threads: [{ environmentId: HOME, threadId: "tet-thread" }],
      threadSpaces: { home: "athena", spaces: [{ id: "personal" }], assignments: [] },
      helpers: [],
      private: [],
      isolated: [],
    });

    // A search jump must load through its target before the first live poll takes over.
    const follow = client.followContact("personal", "m3");
    const first = await tet.next();
    expect(first.foreground).toBe(true);
    expect([first.method, first.params]).toEqual([
      "contact",
      { after: undefined, through: "m3", older: false },
    ]);
    first.answer(200, { value: page("v1", ["m2", "m3"], true) });
    const work = await tet.next();
    expect(work.method).toBe("contactWork");
    expect(work.params).toEqual({ targetThreadId: CONTACT.threadId, eventIds: [] });
    const matter = {
      id: "m",
      state: "working",
      spaceId: "personal",
      canStop: true,
      cardAt: Date.parse("2026-12-18T08:01:00Z"),
    };
    const streaming = await tet.next();
    expect([work.foreground, streaming.foreground]).toEqual([false, false]);
    expect(streaming.params).toEqual({ after: "v1", through: "m2", older: false });
    expect(client.getSnapshot().contact).toMatchObject({ status: "live", page: { version: "v1" } });
    streaming.answer(200, { value: page("streaming", ["m2", "m3"], true) });
    const unchanged = await tet.next();
    work.answer(200, { value: { matters: [matter] } });
    const update = await tet.next();
    expect(update.method).toBe("contactWork");
    expect(client.getSnapshot().contact).toMatchObject({ workReady: true, matters: [matter] });
    const changed = nextChange(
      client,
      () => client.getSnapshot().contact.matters[0]?.state === "done",
    );
    update.answer(200, {
      value: { matters: [{ ...matter, state: "done", result: "matter/m/run" }] },
    });
    await changed;
    const { page: live, matters } = client.getSnapshot().contact;
    expect(conversationRows(live!, matters).map((row) => row.id)).toEqual(["m2", "m3"]);
    unchanged.answer(200, { value: { version: "streaming" } });
    const refresh = await tet.next();
    expect(refresh.method).toBe("contactWork");
    refresh.answer(200, { value: { matters } });
    const waiting = await tet.next();
    expect(verifications).toBe(3);
    expect(waiting.params).toEqual({ after: "streaming", through: "m2", older: false });

    expect(follow.older()).toBe(true);
    expect(waiting.signal?.aborted).toBe(true);
    const older = await tet.next();
    expect(older.params).toEqual({ after: undefined, through: "m2", older: true });
    older.answer(200, { value: page("v2", ["m1", "m2", "m3"], false) });
    (await tet.next()).answer(200, { value: { matters: [] } });
    const afterOlder = await tet.next();
    expect(afterOlder.params).toEqual({ after: "v2", through: "m1", older: false });
    expect(follow.older()).toBe(false);

    afterOlder.answer(503, { error: "Reconnect to Tet." });
    const backoff = await waits.next();
    expect(backoff.ms).toBe(3_500);
    expect(client.getSnapshot().contact).toMatchObject({
      status: "offline",
      page: { version: "v2" },
    });
    backoff.resolve();
    const resumed = await tet.next();
    expect(resumed.params).toEqual({ after: undefined, through: "m1", older: false });

    const actions = [
      [
        () => client.sendTet({ commandId: "8b0c2f59-3f43-4b0e-9f43-5b2a2f7e9a10", text: "Hi" }),
        "sendTet",
        { commandId: "8b0c2f59-3f43-4b0e-9f43-5b2a2f7e9a10", text: "Hi" },
        { ref: CONTACT, messageId: "m4" },
      ],
      [() => client.stopTet("run-1"), "stopTet", { targetRunId: "run-1" }, { stopped: true }],
      [
        () => client.cancelQueuedTet("run-2", "m5"),
        "cancelQueuedTet",
        { targetRunId: "run-2", messageId: "m5" },
        { cancelled: true },
      ],
      [
        () =>
          client.respondTet({
            targetThreadId: "tet-thread",
            requestId: "q1",
            answers: { a: "yes" },
          }),
        "respondTet",
        { targetThreadId: "tet-thread", requestId: "q1", answers: { a: "yes" } },
        { answered: true },
      ],
      [
        () => client.contactFile("matter/m/run", "job-file", new AbortController().signal),
        "contactFile",
        { messageId: "matter/m/run", fileId: "job-file" },
        { base64: "YWJj" },
      ],
    ] as const;
    for (const [run, method, params, value] of actions) {
      const result = run();
      const call = await tet.next();
      expect([call.method, call.spaceId, call.params]).toEqual([method, "personal", params]);
      call.answer(200, { value, revision: 2 });
      await expect(result).resolves.toEqual(value);
    }

    const denied = nextChange(client);
    resumed.answer(403, { error: "Unavailable through the Tet home." });
    await denied;
    expect(client.getSnapshot().contact.status).toBe("denied");
    const callsWhenDenied = tet.count;
    follow.stop();
    expect(tet.count).toBe(callsWhenDenied);
    expect(client.getSnapshot().contact.status).toBe("idle");
  });

  it("stops on denial for good and renders a long outage once", async () => {
    const tet = makeTetOnlyRouter();
    const waits = makeQueue<() => void>();
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({ tetGrant: null }),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
      wait: (_ms, signal) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("Aborted.")), { once: true });
          waits.push(resolve);
        }),
    });
    let renders = 0;
    client.subscribe(() => renders++);
    const follow = client.followContact();
    (await tet.next()).answer(200, { value: page("v1", ["m2"], true) });
    (await tet.next()).answer(200, { value: { matters: [] } });

    (await tet.next()).answer(503, { error: "Reconnect to Tet." });
    (await waits.next())();
    const rendersWhileOffline = renders;
    (await tet.next()).answer(503, { error: "Reconnect to Tet." });
    (await waits.next())();
    expect(renders).toBe(rendersWhileOffline);

    const denied = nextChange(client);
    (await tet.next()).answer(403, { error: "Unavailable through the Tet home." });
    await denied;
    const callsWhenDenied = tet.count;
    expect(follow.older()).toBe(false);
    expect(tet.count).toBe(callsWhenDenied);
  });

  it("never restores contact threads from before sign-out or from a stale saved copy", async () => {
    let releaseLoad = () => {};
    const loaded = new Promise<void>((resolve) => (releaseLoad = resolve));
    const storage = makeMemoryStorage({
      version: 1,
      threads: [{ environmentId: HOME, threadId: "old-tet-thread" }],
    });
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: TET_GRANT });
    const client = new NostrekaTetClient({
      router: tet.router,
      session,
      draftStorage: makeMemoryStorage().store,
      storage: { ...storage.store, load: () => loaded.then(storage.store.load) },
    });

    // Tet has no contact yet and answers before the saved copy loads.
    client.start();
    const learned = nextChange(client, () => client.getSnapshot().catalog !== null);
    (await tet.nextChanges()).answer(200, { revision: "r1" });
    (await tet.next()).answer(200, {
      value: { homeEnvironmentId: HOME, available: true, spaces: [], contact: null },
    });
    await learned;
    const read = nextChange(client);
    releaseLoad();
    await read;

    const sending = client.sendTet({
      commandId: "8b0c2f59-3f43-4b0e-9f43-5b2a2f7e9a10",
      text: "Hi",
    });
    const send = await tet.next();
    expect(storage.value).toEqual({
      version: 1,
      threads: [],
      threadSpaces: { home: "athena", spaces: [], assignments: [] },
      helpers: [],
      private: [],
      isolated: [],
    });
    session.emit({ phase: "signed-out", authorizedHosts: [], tetGrant: null });
    send.answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    await sending;
    expect(client.isTetContactThread(HOME, "tet-thread")).toBe(false);
    expect(storage.value).toEqual({ version: 1, ended: true });
  });

  it("keeps hiding the saved contact thread after a restart while Tet is offline, until sign-out", async () => {
    // What the previous launch saved from a live catalog.
    const storage = makeMemoryStorage({
      version: 1,
      threads: [{ environmentId: HOME, threadId: "tet-thread" }],
    });
    const tet = makeTetOnlyRouter();
    // The host grant to the same home is live; the Tet grant is not.
    const session = makeSession({ tetGrant: null });
    const client = new NostrekaTetClient({
      router: tet.router,
      session,
      storage: storage.store,
      draftStorage: makeMemoryStorage().store,
    });

    await nextChange(client);
    expect(client.isTetContactThread(HOME, "tet-thread")).toBe(true);
    expect(client.isTetContactThread(HOME, "work-thread")).toBe(false);
    expect(tet.count).toBe(0);

    const cleared = nextChange(client);
    session.emit({ phase: "signed-out", authorizedHosts: [] });
    await cleared;
    expect(client.isTetContactThread(HOME, "tet-thread")).toBe(false);
    expect(storage.value).toEqual({ version: 1, ended: true });
    expect(tet.count).toBe(0);
  });

  // On a phone network the whole catalog, most of a megabyte, used to arrive again after every change.
  it("names the lists it has and completes a catalog that holds only the changed rows", async () => {
    const tet = makeTetOnlyRouter();
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({ tetGrant: TET_GRANT }),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    });
    const row = (threadId: string) => ({
      ref: { environmentId: "work", threadId },
      spaceId: "personal",
    });
    const common = { homeEnvironmentId: HOME, available: true, contact: CONTACT };
    client.start();
    (await tet.nextChanges()).answer(200, { revision: "r1" });
    const whole = await tet.next();
    expect(whole.params).toEqual({});
    whole.answer(200, {
      value: {
        ...common,
        spaces: [{ id: "personal" }],
        assignments: [row("one"), row("two"), row("three")],
        marks: { assignments: "first", spaces: "same" },
        changes: {},
      },
    });
    (await tet.nextChanges()).answer(200, { revision: "r2" });
    const changed = await tet.next();
    expect(changed.params).toEqual({ have: { assignments: "first", spaces: "same" } });
    changed.answer(200, {
      value: {
        ...common,
        marks: { assignments: "second", spaces: "same" },
        changes: { spaces: 0, assignments: { steps: [{ row: row("new") }, [0, 1], [2, 1]] } },
      },
    });
    await tet.nextChanges();
    expect(client.getSnapshot().catalog).toMatchObject({
      spaces: [{ id: "personal" }],
      assignments: [row("new"), row("one"), row("three")],
      marks: { assignments: "second" },
    });
  });

  it("reads the catalog again after a change and hides only Tet's private helpers", async () => {
    const tet = makeTetOnlyRouter();
    const storage = makeMemoryStorage();
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({ tetGrant: TET_GRANT }),
      storage: storage.store,
      draftStorage: makeMemoryStorage().store,
    });
    const ref = (threadId: string) => ({ environmentId: "work", threadId });
    const catalog = {
      homeEnvironmentId: HOME,
      available: true,
      spaces: [{ id: "personal" }, { id: "secret", visibleToOthers: false, seesOthers: false }],
      contact: CONTACT,
    };
    client.start();
    (await tet.nextChanges()).answer(200, { revision: "r1" });
    (await tet.next()).answer(200, {
      value: {
        ...catalog,
        assignments: [
          { ref: ref("own"), spaceId: "personal" },
          { ref: ref("masked"), spaceId: "secret" },
          { ref: ref("private"), spaceId: "personal", helper: { added: false } },
          { ref: ref("added"), spaceId: "personal", helper: { added: true } },
          { ref: ref("other-space"), spaceId: "personal", hiddenHelper: true },
          { ref: ref("caretaker"), spaceId: "personal", hiddenHelper: "caretaker" },
          { ref: ref("caretaker-secret"), spaceId: "secret", hiddenHelper: "caretaker" },
          { ref: ref("unknown"), spaceId: "gone" },
        ],
      },
    });
    const feed = await tet.nextChanges();
    expect(feed.params).toEqual({ after: "r1" });
    expect(client.getSnapshot().helperThreads).toEqual([
      ref("private"),
      ref("other-space"),
      ref("caretaker"),
      ref("caretaker-secret"),
    ]);
    expect(client.getSnapshot().caretakerThreads).toEqual([
      ref("caretaker"),
      ref("caretaker-secret"),
    ]);
    expect(client.getSnapshot()).toMatchObject({
      privateThreads: [ref("unknown")],
      isolatedThreads: [
        { ...ref("masked"), ownRules: true },
        { ...ref("caretaker-secret"), ownRules: true },
        ref("unknown"),
      ],
    });
    // A list leaves the helper out, and its card can still open it.
    expect(canOpenWorkThread(client.getSnapshot(), "work", "private")).toBe(true);
    expect(canOpenWorkThread(client.getSnapshot(), "work", "caretaker")).toBe(true);

    // Saved snapshot keeps caretaker threads across restart, and an older snapshot without them still loads.
    const restarted = new NostrekaTetClient({
      router: makeTetOnlyRouter().router,
      session: makeSession({ tetGrant: null }),
      storage: storage.store,
      draftStorage: makeMemoryStorage().store,
    });
    await nextChange(restarted);
    expect(restarted.getSnapshot()).toMatchObject({
      placementReady: true,
      helperThreads: [
        ref("private"),
        ref("other-space"),
        ref("caretaker"),
        ref("caretaker-secret"),
      ],
      caretakerThreads: [ref("caretaker"), ref("caretaker-secret")],
    });
    const legacy = new NostrekaTetClient({
      router: makeTetOnlyRouter().router,
      session: makeSession({ tetGrant: null }),
      storage: makeMemoryStorage({
        version: 1,
        threads: [CONTACT],
        helpers: [ref("private")],
        private: [],
        isolated: [],
      }).store,
      draftStorage: makeMemoryStorage().store,
    });
    await nextChange(legacy);
    expect(legacy.getSnapshot()).toMatchObject({
      placementReady: true,
      helperThreads: [ref("private")],
      caretakerThreads: [],
    });

    feed.answer(200, { revision: "r1" });
    const changed = await tet.nextChanges();
    changed.answer(200, { revision: "r2" });
    (await tet.next()).answer(200, {
      value: {
        ...catalog,
        assignments: [{ ref: ref("private"), spaceId: "personal", helper: { added: true } }],
      },
    });
    await tet.nextChanges();
    expect(client.getSnapshot().helperThreads).toEqual([]);
    expect(client.getSnapshot().caretakerThreads).toEqual([]);

    // Its first message can leave before the next catalog.
    const reserved = client.reserveThread("work", "secret");
    (await tet.next()).answer(200, { value: { source: "seszat", ...ref("fresh") } });
    expect(await reserved).toBe("fresh");
    expect(client.getSnapshot()).toMatchObject({
      privateThreads: [],
      isolatedThreads: [{ ...ref("fresh"), ownRules: true }],
    });
  });

  it("refuses to start a thread in a Space whose access ended meanwhile", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: TET_GRANT });
    const client = new NostrekaTetClient({
      router: tet.router,
      session,
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    });
    client.start();
    const fresh = { environmentId: "work", threadId: "new" };
    expect(client.messageRules(fresh, "secret")).toBe("waiting");
    (await tet.nextChanges()).answer(200, { revision: "r1" });
    const learned = nextChange(client, () => client.getSnapshot().catalog !== null);
    (await tet.next()).answer(200, {
      value: {
        homeEnvironmentId: HOME,
        available: true,
        spaces: [{ id: "secret", kind: "space", seesOthers: false }],
      },
    });
    await learned;
    expect(client.messageRules(fresh, "secret")).toBe("open");
    expect(client.messageRules(fresh, "other")).toBe("refused");

    const reserved = client.reserveThread("work", "secret");
    const call = await tet.next();
    session.emit({ tetGrant: null });
    call.answer(200, { value: { source: "seszat", environmentId: "work", threadId: "fresh" } });
    await expect(reserved).rejects.toThrow("Access ended.");
    expect(client.messageRules(fresh, "secret")).toBe("refused");
    expect(client.messageRules(fresh, "personal")).toBe("open");
  });

  it("keeps threads of closed Spaces refused once access ends, whichever home had them", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: TET_GRANT });
    const storage = makeMemoryStorage();
    const start = () => {
      const client = new NostrekaTetClient({
        router: tet.router,
        session,
        storage: storage.store,
        draftStorage: makeMemoryStorage().store,
      });
      client.start();
      return client;
    };
    const client = start();
    const answer = async (closed: ReadonlyArray<string>) => {
      const read = client.refreshCatalog();
      (await tet.next()).answer(200, {
        value: {
          homeEnvironmentId: HOME,
          available: true,
          spaces: [
            { id: "closed", kind: "space", seesOthers: false },
            { id: "open", kind: "space" },
          ],
          assignments: ["first", "second"].map((threadId) => ({
            ref: { environmentId: "work", threadId },
            spaceId: closed.includes(threadId) ? "closed" : "open",
          })),
        },
      });
      await read;
    };
    const refused = (from = client) =>
      ["first", "second"].filter(
        (id) => from.messageRules({ environmentId: "work", threadId: id }) === "refused",
      );
    session.emit({ tetGrant: { ...TET_GRANT, online: false } });
    await answer(["first"]);
    expect(refused()).toEqual([]);

    // Another home takes over and knows nothing about the first one's rules.
    session.emit({ tetGrant: { ...TET_GRANT, hostId: "other", online: false } });
    await answer(["second"]);
    session.emit({ tetGrant: null });
    expect(refused()).toEqual(["first", "second"]);

    const restarted = start();
    await restarted.threadsLoaded();
    expect(refused(restarted)).toEqual(["first", "second"]);

    // The first home is back with a new word about its thread.
    session.emit({ tetGrant: { ...TET_GRANT, online: false } });
    await answer([]);
    session.emit({ tetGrant: null });
    expect(refused()).toEqual(["second"]);
  });

  it("reserves a fork in its source's Space, and asks nobody about Personal", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: { ...TET_GRANT, online: false } });
    const storage = makeMemoryStorage();
    const start = (from = session) => {
      const client = new NostrekaTetClient({
        router: tet.router,
        session: from,
        storage: storage.store,
        draftStorage: makeMemoryStorage().store,
      });
      client.start();
      return client;
    };
    const ref = (threadId: string) => ({ environmentId: "work", threadId });
    const withoutTet = start(makeSession({ tetGrant: null }));
    await withoutTet.threadsLoaded();
    expect(await withoutTet.reserveBeside(ref("own"))).toBeNull();

    const client = start();
    // Before the home has said anything, the source could be anywhere.
    await expect(client.reserveBeside(ref("own"))).rejects.toThrow("Tet is offline.");
    const read = client.refreshCatalog();
    (await tet.next()).answer(200, {
      value: {
        homeEnvironmentId: HOME,
        available: true,
        spaces: [{ id: "personal" }, { id: "secret", kind: "space", seesOthers: false }],
        assignments: [{ ref: ref("private"), spaceId: "secret" }],
      },
    });
    await read;
    expect(await client.reserveBeside(ref("own"))).toBeNull();
    expect(tet.count).toBe(1);

    const fork = client.reserveBeside(ref("private"));
    const call = await tet.next();
    expect([call.method, call.spaceId, call.params]).toEqual([
      "reserve",
      "secret",
      { environmentId: "work" },
    ]);
    call.answer(200, { value: { source: "seszat", ...ref("fork") } });
    expect(await fork).toBe("fork");
    // Its first message can leave before the home lists it.
    expect(client.getSnapshot().isolatedThreads).toContainEqual({ ...ref("fork"), ownRules: true });

    const refused = client.reserveBeside(ref("private"));
    (await tet.next()).answer(503, { error: "Offline." });
    await expect(refused).rejects.toThrow("Offline.");
  });

  describe("what a thread's messages may take along", () => {
    const thread = { environmentId: "work", threadId: "thread" };
    const other = { environmentId: "work", threadId: "other" };
    const reserved = (threadId: string) => ({
      value: { source: "seszat", environmentId: "work", threadId },
    });
    /** A home that is known but only answers calls, so no change feed runs beside them. */
    async function placed(space: string) {
      const tet = makeTetOnlyRouter();
      const session = makeSession({ tetGrant: { ...TET_GRANT, online: false } });
      const storage = makeMemoryStorage();
      const start = async (from: ReturnType<typeof makeSession> = session) => {
        const client = new NostrekaTetClient({
          router: tet.router,
          session: from,
          storage: storage.store,
          draftStorage: makeMemoryStorage().store,
        });
        client.start();
        await client.threadsLoaded();
        return client;
      };
      const catalog = (spaceId?: string) => ({
        value: {
          homeEnvironmentId: HOME,
          available: true,
          spaces: [
            { id: "personal" },
            { id: "open", kind: "space" },
            { id: "archived", kind: "space", archived: true },
            { id: "sealed", kind: "space", seesOthers: false, visibleToOthers: false },
            {
              id: "hidden",
              name: "Home projects",
              kind: "space",
              seesOthers: true,
              visibleToOthers: false,
            },
            { id: "put away", kind: "space", seesOthers: false, archived: true },
          ],
          assignments: spaceId ? [{ ref: thread, spaceId }] : [],
          contact: CONTACT,
        },
      });
      const client = await start();
      const learn = async (spaceId?: string) => {
        const read = client.refreshCatalog();
        (await tet.next()).answer(200, catalog(spaceId));
        await read;
      };
      await learn(space);
      return { tet, session, storage, start, catalog, client, learn };
    }

    it.each([
      ["signing out", { phase: "signed-out", tetGrant: null }],
      ["a revocation", { phase: "revoked", tetGrant: null }],
      ["losing Tet and then the network", { phase: "offline", tetGrant: null }],
    ] as const)("refuses a closed thread after %s, also after a restart", async (_, end) => {
      const { client, session, start, storage } = await placed("gone");
      expect(client.messageRules(thread)).toBe("closed");
      if (end.phase === "offline") session.emit({ tetGrant: null });
      session.emit(end);
      expect(client.messageRules(thread)).toBe("refused");
      expect(client.messageRules(other)).toBe("open");
      await Promise.resolve();
      const restarted = await start(makeSession({ phase: "offline", tetGrant: null }));
      expect(restarted.messageRules(thread)).toBe("refused");
      if (end.phase !== "offline")
        expect(storage.value).toEqual({ version: 1, closed: { athena: [thread] }, ended: true });

      // The home is back, and its word counts again.
      session.emit({ phase: "connected", tetGrant: { ...TET_GRANT, online: false } });
      expect(client.messageRules(thread)).not.toBe("refused");
    });

    it.each(["sealed", "hidden", "put away"])(
      "takes the person's own rules to a %s Space",
      async (space) => {
        const { client, session, start, tet, learn } = await placed(space);
        expect(client.messageRules(thread)).toBe("open");
        expect(client.messageRules(other, space)).toBe("open");
        expect(client.messageRules(other, "archived")).toBe("open");
        expect(client.messageRules(other, "gone")).toBe("refused");
        const fork = client.reserveBeside(thread);
        (await tet.next()).answer(200, reserved("other"));
        await fork;
        expect(client.messageRules(other)).toBe("open");
        // Before the home answers again, after a restart and after a new sign-in.
        const boot = makeSession({ phase: "idle" });
        const restarted = await start(boot);
        expect(restarted.getSnapshot().threadSpaces).toBeNull();
        boot.emit({ phase: "offline", tetGrant: { ...TET_GRANT, online: false } });
        expect(restarted.messageRules(thread)).toBe("open");
        expect(restarted.messageRules(other, space)).toBe("waiting");
        expect(restarted.getSnapshot()).toMatchObject({
          catalog: null,
          privateThreads: [],
          threadSpaces: {
            spaces: expect.arrayContaining([
              expect.objectContaining({ id: "hidden", name: "Home projects" }),
              expect.objectContaining({ id: "put away", archived: true }),
            ]),
            assignments: [
              { ref: thread, spaceId: space },
              { ref: other, spaceId: space },
            ],
          },
        });
        boot.emit({ phase: "connected", tetGrant: null });
        expect(restarted.getSnapshot().threadSpaces).toBeNull();
        expect((await start()).getSnapshot().threadSpaces).toBeNull();
        session.emit({ phase: "signed-out", tetGrant: null });
        expect(client.messageRules(thread)).toBe("refused");
        await expect(client.reserveBeside(thread)).rejects.toThrow("Access ended.");
        session.emit({ phase: "connected", tetGrant: { ...TET_GRANT, online: false } });
        expect(client.messageRules(thread)).toBe("open");
        // Losing the Space's name leaves them out again.
        await learn("gone");
        expect(client.messageRules(thread)).toBe("closed");
        await learn(space);
        expect(client.messageRules(thread)).toBe("open");
      },
    );

    it("treats an archived Space by its switches alone", async () => {
      const { client, session } = await placed("archived");
      expect(client.messageRules(thread)).toBe("open");
      expect(client.getSnapshot().isolatedThreads).toEqual([]);
      session.emit({ phase: "signed-out", tetGrant: null });
      expect(client.messageRules(thread)).toBe("open");
    });

    it("leaves the rules out by a saved copy that does not say why a thread is isolated", async () => {
      const saved = { version: 1, threads: [], helpers: [], private: [], isolated: [thread] };
      const tet = makeTetOnlyRouter();
      const client = new NostrekaTetClient({
        router: tet.router,
        session: makeSession({ tetGrant: { ...TET_GRANT, online: false } }),
        storage: makeMemoryStorage({ ...saved, closed: { athena: [thread] } }).store,
        draftStorage: makeMemoryStorage().store,
      });
      client.start();
      await client.threadsLoaded();
      expect(client.messageRules(thread)).toBe("closed");
    });

    it("keeps a closed thread closed after signing in again, until the home has spoken", async () => {
      const { client, session, tet, learn } = await placed("gone");
      session.emit({ phase: "signed-out", tetGrant: null });
      session.emit({ phase: "connected", tetGrant: { ...TET_GRANT, online: false } });
      expect(client.messageRules(thread)).toBe("closed");
      const sent = client.sendTet({
        commandId: "8b0c2f59-3f43-4b0e-9f43-5b2a2f7e9a10",
        text: "Hi",
      });
      (await tet.next()).answer(200, { value: { ref: CONTACT, messageId: "m1" } });
      await sent;
      expect(client.isTetContactThread(HOME, "tet-thread")).toBe(true);
      expect(client.messageRules(thread)).toBe("closed");
      session.emit({ tetGrant: null });
      expect(client.messageRules(thread)).toBe("refused");

      session.emit({ tetGrant: { ...TET_GRANT, online: false } });
      await learn("open");
      expect(client.messageRules(thread)).toBe("open");
    });

    it("treats a thread with an unknown place as closed and private, also after a restart", async () => {
      const { client, session, start, tet, learn } = await placed("open");
      expect(client.messageRules(thread)).toBe("open");
      const preview = client.previewMove(thread, "open", "sealed");
      (await tet.next()).answer(404, { error: "This source is unavailable here." });
      await expect(preview).rejects.toThrow();
      expect(client.messageRules(thread)).toBe("closed");

      const restarted = await start();
      expect(restarted.messageRules(thread)).toBe("closed");
      expect(restarted.getSnapshot().privateThreads).toEqual([thread]);

      session.emit({ tetGrant: null });
      expect(client.messageRules(thread)).toBe("refused");
      session.emit({ tetGrant: { ...TET_GRANT, online: false } });
      (await tet.next()).answer(500, {});
      await learn("open");
      expect(client.messageRules(thread)).toBe("open");
      expect(client.getSnapshot().privateThreads).toEqual([]);
    });

    it("keeps a reservation until a catalog that was asked for after it", async () => {
      const { client, tet, catalog, learn } = await placed("open");
      const older = client.refreshCatalog();
      const asked = await tet.next();
      const fork = client.reserveThread("work", "gone");
      (await tet.next()).answer(200, reserved("other"));
      expect(await fork).toBe("other");
      asked.answer(200, catalog("open"));
      await older;
      expect(client.messageRules(other)).toBe("closed");
      await expect(
        Promise.race([client.reserveBeside(other), tet.next().then(({ spaceId }) => spaceId)]),
      ).resolves.toBe("gone");

      await learn("open");
      expect(client.messageRules(other)).toBe("open");
    });

    it("does not take a reservation from a home that another one has replaced", async () => {
      const { client, session, tet } = await placed("open");
      for (const reserve of [
        () => client.reserveThread("work", "sealed"),
        () => client.reserveHandoff("sealed", "work", thread),
      ]) {
        session.emit({ tetGrant: { ...TET_GRANT, online: false } });
        const pending = reserve();
        const call = await tet.next();
        session.emit({ tetGrant: { ...TET_GRANT, hostId: "other", online: false } });
        call.answer(200, { value: { ...reserved("fresh").value, handoffId: "handoff" } });
        await expect(pending).rejects.toThrow("Access ended.");
      }
    });

    it("keeps what is hidden through any number of offline restarts", async () => {
      const { client, start } = await placed("gone");
      const { privateThreads, contactThreads } = client.getSnapshot();
      expect([privateThreads, contactThreads]).toMatchObject([
        [thread],
        [{ threadId: "tet-thread" }],
      ]);
      for (let restart = 0; restart < 3; restart++) {
        const { placementReady, ...restarted } = (await start()).getSnapshot();
        expect(placementReady).toBe(true);
        expect(restarted).toMatchObject({ privateThreads, contactThreads });
      }
    });

    it("lets nothing replace the saved record before it is read or a home has answered", async () => {
      const { session, storage, tet, catalog } = await placed("gone");
      const saved = structuredClone(storage.value);
      const load = Promise.withResolvers<void>();
      session.emit({ tetGrant: { ...TET_GRANT, hostId: "other", online: false } });
      const client = new NostrekaTetClient({
        router: tet.router,
        session,
        storage: { ...storage.store, load: () => load.promise.then(storage.store.load) },
        draftStorage: makeMemoryStorage().store,
      });
      client.start();
      const hear = async () => {
        const sent = client.sendTet({
          commandId: "8b0c2f59-3f43-4b0e-9f43-5b2a2f7e9a10",
          text: "Hi",
        });
        (await tet.next()).answer(200, { value: { ref: CONTACT, messageId: "m1" } });
        await sent;
      };
      await hear();
      expect(client.getSnapshot().contactThreadsReady).toBe(false);
      expect(storage.value).toEqual(saved);

      load.resolve();
      await client.threadsLoaded();
      await hear();
      expect(client.getSnapshot().threadSpaces).toBeNull();
      // The new home has not said where anything is, so what the first one said stands.
      expect(storage.value).toMatchObject({ closed: { athena: [thread] } });
      expect(storage.value).not.toMatchObject({ closed: { other: expect.anything() } });
      expect(client.messageRules(thread)).toBe("closed");
      const read = client.refreshCatalog();
      (await tet.next()).answer(200, catalog("open"));
      await read;
      expect(client.messageRules(thread)).toBe("open");
    });

    it("ignores a catalog that was asked for before one it already has", async () => {
      const { client, tet, catalog } = await placed("open");
      const older = client.refreshCatalog();
      const asked = await tet.next();
      const newer = client.refreshCatalog();
      (await tet.next()).answer(200, catalog("gone"));
      await newer;
      asked.answer(200, catalog("open"));
      await older;
      expect(client.messageRules(thread)).toBe("closed");
    });

    it("tells the home which day this build covers when known, and omits client otherwise", async () => {
      const { client, tet, catalog } = await placed("open");
      try {
        vi.stubEnv("EXPO_PUBLIC_NOSTREKA_BUILD_THROUGH", "2027-01-01");
        const dated = client.refreshCatalog();
        const first = await tet.next();
        expect(first.params).toEqual({ client: { app: "phone", through: "2027-01-01" } });
        first.answer(200, {
          value: { ...catalog("open").value, marks: { spaces: "m1" } },
        });
        await dated;

        const withMarks = client.refreshCatalog();
        const second = await tet.next();
        expect(second.params).toEqual({
          have: { spaces: "m1" },
          client: { app: "phone", through: "2027-01-01" },
        });
        second.answer(200, catalog("open"));
        await withMarks;
      } finally {
        vi.unstubAllEnvs();
      }

      const undated = client.refreshCatalog();
      const third = await tet.next();
      expect(third.params).toEqual({});
      third.answer(200, catalog("open"));
      await undated;
    });

    it("applies the new Space's rules as soon as the home confirms a move", async () => {
      const { client, tet, catalog } = await placed("open");
      const moved = client.moveThread(thread, "open", "gone", "preview");
      const result = { readers: [], unavailable: [], preview: "preview", undo: "back" };
      (await tet.next()).answer(200, { value: result });
      const read = await tet.next();
      expect(read.method).toBe("catalog");
      expect(client.messageRules(thread)).toBe("closed");
      read.answer(200, catalog("gone"));
      expect(await moved).toEqual(result);
      expect(client.messageRules(thread)).toBe("closed");

      // An older home only confirms.
      const back = client.moveThread(thread, "gone", "open", "back");
      (await tet.next()).answer(200, { value: true });
      const reread = await tet.next();
      expect(client.messageRules(thread)).toBe("open");
      reread.answer(200, catalog("open"));
      expect(await back).toEqual({});
    });

    it("takes every thread of a home too old to place them for a Personal one", async () => {
      const { client, tet, catalog } = await placed("open");
      const read = client.refreshCatalog();
      const { assignments: _, ...value } = catalog().value;
      (await tet.next()).answer(200, { value });
      await read;
      expect(await client.reserveBeside(thread)).toBeNull();
    });

    it("moves a thread to another computer with the Space its messages follow", async () => {
      const { client, session, tet, learn } = await placed("sealed");
      const online = () => session.emit({ tetGrant: TET_GRANT });
      const offline = () => session.emit({ tetGrant: { ...TET_GRANT, online: false } });
      expect(client.spaceToMoveWith(thread)).toBeNull();
      online();
      expect(client.spaceToMoveWith(thread)).toBe("sealed");
      expect(client.spaceToMoveWith(other)).toBe("personal");
      const fork = client.reserveThread("work", "sealed");
      (await tet.next()).answer(200, reserved("other"));
      await fork;
      expect(client.spaceToMoveWith(other)).toBe("sealed");

      session.emit({ tetGrant: null });
      expect(client.spaceToMoveWith(thread)).toBeNull();
      expect(client.spaceToMoveWith({ ...thread, threadId: "own" })).toBe("personal");
      offline();
      await learn("open");
      online();
      expect(client.spaceToMoveWith(thread)).toBe("open");
    });

    it("carries a thread from an open Space on once access has ended", async () => {
      const { client, session, tet } = await placed("sealed");
      const fork = client.reserveThread("work", "open");
      (await tet.next()).answer(200, reserved("other"));
      await fork;
      session.emit({ tetGrant: null });
      expect(await client.reserveBeside(other)).toBeNull();
    });

    it("does not carry a closed thread on once access has ended", async () => {
      const { client, session } = await placed("sealed");
      session.emit({ tetGrant: null });
      await expect(client.reserveBeside(thread)).rejects.toThrow("Access ended.");
      expect(await client.reserveBeside(other)).toBeNull();
    });
  });

  it("ignores a catalog that comes after access ended", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: { ...TET_GRANT, online: false } });
    const client = new NostrekaTetClient({
      router: tet.router,
      session,
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    });
    client.start();
    const read = client.refreshCatalog();
    const call = await tet.next();
    session.emit({ tetGrant: null });
    call.answer(200, { value: { homeEnvironmentId: HOME, available: true, spaces: [] } });
    await read;
    expect(client.getSnapshot().catalog).toBeNull();
  });

  it("still reads the catalog of a home that refuses the change feed", async () => {
    const tet = makeTetOnlyRouter();
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({ tetGrant: TET_GRANT }),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    });
    client.start();
    (await tet.nextChanges()).answer(400, { error: "Unknown home request." });
    const catalog = await tet.next();
    expect(catalog.method).toBe("catalog");
    const learned = nextChange(client, () => client.getSnapshot().placementReady);
    catalog.answer(200, { value: { homeEnvironmentId: HOME, available: true, spaces: [] } });
    await learned;
  });

  it("keeps references through a queued edit and sends them only to a home with file search", async () => {
    const tet = makeTetOnlyRouter();
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({ tetGrant: { ...TET_GRANT, online: false } }),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    });
    await openDrafts(client);
    const refresh = async (fileSearchVersion?: number) => {
      const result = client.refreshCatalog();
      (await tet.next()).answer(200, {
        value: { homeEnvironmentId: HOME, available: true, spaces: [], fileSearchVersion },
      });
      await result;
    };
    await refresh(1);
    const reference = {
      space: "personal",
      name: "Bids/Offer.pdf",
      collection: "folder" as const,
      revisionId: "r2",
      attached: false,
    };
    client.setText("Compare");
    await client.addReference(reference, client.draftSession());
    await client.queueDraft(() => "first");
    await client.withdrawMessage("first", true);
    expect(client.getDraft().selected).toEqual([reference]);
    const { delivered } = await send(client, "second");
    const call = await tet.next();
    expect(call.method).toBe("sendTet");
    expect(call.params).toEqual({ commandId: "second", text: "Compare", selected: [reference] });
    call.answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    await delivered;
    await client.addReference(reference, client.draftSession());
    const unsupported = client.call("fileSearch", "personal");
    (await tet.next()).answer(400, { error: "Unknown home request." });
    await expect(unsupported).rejects.toThrow();
    expect(client.getSnapshot().catalog?.fileSearchVersion).not.toBe(1);
    const failed = await send(client, "third");
    await failed.delivered;
    expect(client.getDraft().outbox).toMatchObject([{ selected: [reference], stopped: "failed" }]);
  });

  it("keeps an attached file for the retry of a message whose delivery is unknown", async () => {
    const tet = makeTetOnlyRouter();
    const removed: string[] = [];
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({ tetGrant: null }),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
      files: {
        read: async ({ name, mimeType }) => ({ name, mime: mimeType, base64: "YWJj" }),
        remove: ({ id }) => void removed.push(id),
      },
    });
    await openDrafts(client);
    await client.addAttachments(
      [
        {
          id: "scan",
          type: "file",
          name: "scan.pdf",
          mimeType: "application/pdf",
          sizeBytes: 3,
          fileUri: "file:///scan.pdf",
        },
      ],
      client.draftSession(),
    );
    const files = [{ name: "scan.pdf", mime: "application/pdf", base64: "YWJj" }];
    const { delivered } = await send(client, "command");
    const first = await tet.next();
    expect(first.params).toEqual({ commandId: "command", text: "", files });
    first.disconnect();
    await delivered;
    expect(removed).toEqual([]);

    const retried = client.deliver();
    const second = await tet.next();
    expect(second.params).toEqual({ commandId: "command", text: "", files });
    second.answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    await retried;
    expect(removed).toEqual(["scan"]);
  });

  it("drops what was prepared before a sign-out instead of giving it to the next account", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: { ...TET_GRANT, online: false } });
    const drafts = makeMemoryStorage();
    const removed: string[] = [];
    const client = new NostrekaTetClient({
      router: tet.router,
      session,
      storage: makeMemoryStorage().store,
      draftStorage: drafts.store,
      files: {
        read: async ({ name, mimeType }) => ({ name, mime: mimeType, base64: "YWJj" }),
        remove: ({ id }) => void removed.push(id),
      },
    });
    await openDrafts(client);
    const file = (id: string) => ({
      id,
      type: "file" as const,
      name: id,
      mimeType: "application/pdf",
      sizeBytes: 3,
      fileUri: `file:///${id}`,
    });
    const first = client.draftSession();
    session.emit({ phase: "signed-out", tetGrant: null });
    expect(await client.shareIntoDraft({ text: "Shared" })).toBeNull();
    session.emit({ phase: "connected", tetGrant: { ...TET_GRANT, routeId: "other-account" } });

    const text = "Private";
    await client.addAttachments([file("picked")], first);
    await client.restoreDraft({ text, attachments: [file("withdrawn")] }, first);
    await client.queueMessage({ commandId: "again", text, attachments: [file("copied")] }, first);
    expect(client.getDraft()).toMatchObject({ text: "", outbox: [] });
    expect(client.getDraft().attachments ?? []).toEqual([]);
    expect(drafts.value).toBeNull();
    expect(removed).toEqual(["picked", "withdrawn", "copied"]);
  });

  it("shows the saved conversation offline and sends what was written there once Tet answers", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: TET_GRANT });
    const disk = makeMemoryStorage();
    const drafts = makeMemoryStorage();
    const options = {
      session,
      router: tet.router,
      storage: makeMemoryStorage().store,
      draftStorage: drafts.store,
      pageStorage: disk.store,
    };
    const online = new NostrekaTetClient(options);
    await openDrafts(online);
    (await tet.nextChanges()).disconnect();
    const live = nextChange(online, () => online.getSnapshot().contact.status === "live");
    online.followContact();
    (await tet.next()).answer(200, { value: page("v1", ["m1", "m2"], false) });
    await live;
    online.setForeground(false);
    await Promise.resolve();

    session.emit({ phase: "offline", tetGrant: { ...TET_GRANT, online: false } });
    const client = new NostrekaTetClient(options);
    const loaded = nextChange(client, () => client.getSnapshot().contact.page !== null);
    await openDrafts(client);
    await loaded;
    expect(client.getSnapshot().contact.page?.messages.map(({ id }) => id)).toEqual(["m1", "m2"]);
    client.setText("From the forest");
    await client.queueDraft(() => "written-offline");
    expect(client.getDraft()).toMatchObject({ text: "", outbox: [{ text: "From the forest" }] });
    client.setText("Next thought");

    const sent = new Promise<void>((resolve) => {
      const stop = client.subscribeDrafts(() => {
        if (client.getDraft().outbox.length) return;
        stop();
        resolve();
      });
    });
    session.emit({ phase: "connected", tetGrant: TET_GRANT });
    let changes = await tet.nextChanges();
    while (changes.signal?.aborted) changes = await tet.nextChanges();
    changes.answer(200, { revision: "r1" });
    let call = await tet.next();
    while (call.method !== "sendTet") call = await tet.next();
    expect(call.params).toEqual({ commandId: "written-offline", text: "From the forest" });
    call.answer(200, { value: { ref: CONTACT, messageId: "m3" } });
    await sent;
    expect(client.getDraft().text).toBe("Next thought");

    session.emit({ phase: "signed-out", tetGrant: null });
    expect(disk.value).toBeNull();
    expect(drafts.value).toBeNull();
  });

  it("moves a thread as previewed and knows its new Space before the move resolves", async () => {
    const tet = makeTetOnlyRouter();
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({}),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    });
    const thread = { environmentId: "work", threadId: "plan" };
    const ref = { source: "seszat", ...thread };
    const moving = client.moveThread(thread, "personal", "secret", "digest");
    const move = await tet.next();
    expect(move).toMatchObject({
      method: "move",
      spaceId: "personal",
      params: { ref, to: "secret", preview: "digest" },
    });
    move.answer(200, { value: {} });
    (await tet.next()).answer(200, {
      value: {
        homeEnvironmentId: HOME,
        available: true,
        spaces: [{ id: "personal" }, { id: "secret", visibleToOthers: false }],
        assignments: [{ ref, spaceId: "secret" }],
      },
    });
    await moving;
    expect(client.getSnapshot()).toMatchObject({
      catalog: { assignments: [{ ref, spaceId: "secret" }] },
      // The switch limits agents, so the person's lists still name the thread.
      privateThreads: [],
    });
  });

  it("keeps a thread out of the Space it has left until a newer catalog places it", async () => {
    const tet = makeTetOnlyRouter();
    const client = new NostrekaTetClient({
      router: tet.router,
      session: makeSession({}),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    });
    const thread = { environmentId: "work", threadId: "plan" };
    const catalog = {
      value: { homeEnvironmentId: HOME, available: true, spaces: [{ id: "personal" }] },
    };
    const older = client.refreshCatalog();
    const olderRead = await tet.next();
    const refused = client.previewMove(thread, "personal", "other").catch(() => "refused");
    (await tet.next()).answer(404, { error: "Not found" });
    expect(await refused).toBe("refused");
    olderRead.answer(200, catalog);
    await older;
    expect(client.getSnapshot().privateThreads).toEqual([thread]);
    const newerRead = await tet.next();
    const placed = new Promise<void>((resolve) => {
      const stop = client.subscribe(() => {
        if (client.getSnapshot().privateThreads.length) return;
        stop();
        resolve();
      });
    });
    newerRead.answer(200, catalog);
    await placed;
  });

  it("puts a helper's first answer and an integration's question where they arrived", () => {
    const at = (minute: number) => Date.parse("2026-12-18T08:00:00.000Z") + minute * 60_000;
    const { messages } = page("v1", ["before", "after"], false);
    const conversation = {
      ref: CONTACT,
      hasOlder: false,
      messages: messages.map((message, index) => ({
        ...message,
        createdAt: new Date(at(index * 10)).toISOString(),
      })),
    };
    const matter = {
      id: "m",
      state: "done",
      spaceId: "personal",
      canStop: false,
      thread: { environmentId: "work", threadId: "private" },
      replies: [
        { id: "matter/m/1", at: at(5), text: "First" },
        { id: "reply/m/c", at: at(12), own: true as const, text: "And then?" },
        { id: "matter/m/2", at: at(15), text: "Second" },
      ],
    };
    const action = { id: "a", spaceId: "hidden", status: "pending" as const };
    const deadline = {
      createdAt: new Date(at(20)).toISOString(),
      expiresAt: "2026-12-18T09:00:00Z",
    };
    const asked = {
      ...action,
      ...deadline,
      id: "b",
      integration: "mail",
      tool: "send",
      summary: "Mail · Send",
      args: {},
    };
    const rows = conversationRows(conversation, [matter], [{ ...action, ...deadline }, asked]);
    expect(rows.map(({ id }) => id)).toEqual(["before", "matter/m/1", "after", "integration/b"]);
    expect(rows[1]).toMatchObject({ followUps: [{ id: "reply/m/c" }, { id: "matter/m/2" }] });

    const job = {
      ...matter,
      startedAt: at(1),
      cardAt: at(15),
      replies: matter.replies.map((reply) => ({ ...reply, at: reply.at + 600_000 })),
    };
    const running = { ...job, state: "working", replies: [] };
    const before = conversationRows(conversation, [running]);
    expect(before.map((row) => row.id)).toEqual(["before", "job/m", "after"]);
    expect(conversationRows(conversation, [job])[1]).toMatchObject({
      id: before[1]?.id,
      reply: job.replies[0],
      followUps: job.replies.slice(1),
    });
    expect(conversationRows(conversation, [{ ...job, added: true }])[1]).toMatchObject({
      id: before[1]?.id,
      reply: undefined,
      followUps: [],
    });
    const adopted = { agent: "Agent", host: "Host" };
    expect(conversationRows(conversation, [{ ...running, adopted }])).toEqual(
      conversation.messages,
    );
  });

  it("keeps a consultation with its question and leaves Tet's eventual reply at the end", () => {
    const contact = page("v1", ["ask", "next", "answer"], false);
    const conversation = {
      ...contact,
      messages: contact.messages.map((message, index) => ({
        ...message,
        role: message.id === "answer" ? message.role : ("user" as const),
        createdAt: new Date(Date.parse(message.createdAt) + index * 1000).toISOString(),
      })),
    };
    const startedAt = Date.parse(conversation.messages[0]!.createdAt) + 1;
    const job = {
      id: "search",
      spaceId: "personal",
      thread: { environmentId: "work", threadId: "search" },
      state: "done",
      canStop: false,
      startedAt,
      consultation: true as const,
      originMessageId: "ask",
      report: { summary: "Helper findings" },
      replies: [],
    };
    const pending = { ...job, replyPending: true as const };
    const current = { ...pending, id: "current", originMessageId: "next" };
    const hidden = { ...pending, id: "hidden", thread: undefined };
    const rows = conversationRows(conversation, [job, current, hidden]);
    expect(rows.map((row) => row.id)).toEqual([
      "ask",
      "job/search",
      "next",
      "job/current",
      "answer",
    ]);
    expect(rows[1]).toEqual({ id: "job/search", consultation: job });
    expect(backgroundConsultations(conversation, [pending, current, hidden])).toEqual([pending]);
    const peer = { ...conversation.messages[1]!, id: "peer", agent: true };
    expect(
      backgroundConsultations({ ...conversation, messages: [...conversation.messages, peer] }, [
        pending,
        current,
      ]),
    ).toEqual([pending]);
    expect(backgroundConsultations(conversation, [job, { ...pending, added: true }])).toEqual([]);
    expect(conversationRows(conversation, [{ ...job, added: true }])[1]).toMatchObject({
      id: "job/search",
      reply: undefined,
    });
  });

  it("opens a helper question in its own thread when its project's owning Space is hidden", () => {
    const thread = { environmentId: HOME, threadId: "helper-thread" };
    const item = {
      id: "helper:job-1",
      kind: "helper" as const,
      spaceId: "proj-1",
      title: "Secret job",
      thread,
      masked: false,
    };
    const catalog = {
      homeEnvironmentId: HOME,
      available: true,
      spaces: [
        { id: "personal" },
        { id: "secret", visibleToOthers: false },
        { id: "proj-1", parentId: "secret" },
      ],
    };
    expect(waitingThread(item, { catalog, contactThreads: [] })).toEqual(thread);
  });
});

it("does not undo a newer change from an old receipt, even for the same entry", () => {
  const row = {
    kind: "skill",
    name: "notes",
    status: "saved",
    revision: 1,
    undoRevision: 1,
  } as const;
  expect(canUndo({ revision: 1, change: row }, row)).toBe(true);
  expect(canUndo({ revision: 2, change: { ...row, revision: 2 } }, row)).toBe(false);
  expect(canUndo({ revision: 1, change: { ...row, name: "other" } }, row)).toBe(false);
});

it("decodes caretaker replies with missing, unknown, and extra fields", () => {
  expect(decodeCaretaker(null)).toEqual({ mode: "off", work: [] });
  expect(decodeCaretaker({ mode: "future" })).toEqual({ mode: "off", work: [] });
  for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "3", null]) {
    expect(decodeCaretaker({ mode: "care", threads: invalid })).toEqual({
      mode: "care",
      work: [],
    });
  }
  expect(decodeCaretaker({ mode: "act", threads: 12 })).toEqual({
    mode: "act",
    threads: 12,
    work: [],
  });
  expect(
    decodeCaretaker({
      mode: "care",
      threads: 3,
      reviews: false,
      host: false,
      rest: "2026-12-25T09:30:00.000Z",
      extraField: 42,
      work: [
        {
          reason: "unknown-reason",
          startedAt: "2026-12-25T09:00:00.000Z",
          tasks: [{ project: "p1", ref: "a1", title: "Fix sync", extra: true }, "ignored"],
        },
        null,
        { tasks: "not-an-array" },
      ],
    }),
  ).toEqual({
    mode: "care",
    threads: 3,
    reviews: false,
    host: false,
    rest: "2026-12-25T09:30:00.000Z",
    work: [
      {
        reason: "unknown-reason",
        startedAt: "2026-12-25T09:00:00.000Z",
        tasks: [{ project: "p1", ref: "a1", title: "Fix sync" }],
      },
      { reason: "", tasks: [] },
    ],
  });
});
