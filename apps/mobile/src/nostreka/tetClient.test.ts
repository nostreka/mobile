import { describe, expect, it } from "vite-plus/test";

import type { ConnectSessionSnapshot } from "./connectSession";
import type { NostrekaHostRouter } from "./hostRouter";
import type { SandboxJsonStore } from "./sandboxStore";
import {
  conversationRows,
  matterDraftKey,
  canOpenWorkThread,
  NostrekaTetClient,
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
  let count = 0;
  const tetCall = (
    method: string,
    spaceId: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
    foreground = false,
  ) =>
    new Promise<{ readonly status: number; readonly data: unknown }>((resolve, reject) => {
      count++;
      signal?.addEventListener("abort", () => reject(new Error("Aborted.")), { once: true });
      calls.push({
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

  it("retains the queued payload and separate answers across navigation until delivery or revocation", async () => {
    const tet = makeTetOnlyRouter();
    const session = makeSession({ tetGrant: { ...TET_GRANT, online: false } });
    const client = new NostrekaTetClient({
      router: tet.router,
      session,
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    });
    await openDrafts(client);
    client.setText("Hello");
    client.setAnswer("q1", { a: { customAnswer: "Yes" } });
    const send = client.sendDraft(true, () => "first");
    const first = await tet.next();
    first.answer(503, {});
    await expect(send).rejects.toMatchObject({ status: 503 });
    expect(client.getDraft().text).toBe("Hello");
    expect(client.getDraft().answers.get("q1")?.a?.customAnswer).toBe("Yes");
    expect(client.getDraft("other").text).toBe("");
    const retry = client.sendDraft(false, () => "second");
    const next = await tet.next();
    expect(next.params).toEqual({ commandId: "first", queue: true, text: "Hello" });
    next.answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    await retry;
    expect(client.getDraft().pending).toBeUndefined();
    expect(client.getDraft().text).toBe("");
    client.setText("Private");
    session.emit({ phase: "revoked", tetGrant: null });
    expect(client.getDraft().text).toBe("");
    expect(client.getDraft().answers.size).toBe(0);
  });

  it("releases a 409 across restart but reuses the edited send's ID after a lost acknowledgement", async () => {
    const tet = makeTetOnlyRouter();
    const options = {
      router: tet.router,
      session: makeSession({ tetGrant: { ...TET_GRANT, online: false } }),
      storage: makeMemoryStorage().store,
      draftStorage: makeMemoryStorage().store,
    };
    const client = new NostrekaTetClient(options);
    await openDrafts(client);
    client.setText("Rejected");
    const rejected = client.sendDraft(false, () => "old");
    (await tet.next()).answer(409, {});
    await expect(rejected).rejects.toMatchObject({ status: 409 });
    expect(client.getDraft().text).toBe("Rejected");
    client.setText("Edited");

    const restarted = new NostrekaTetClient(options);
    await openDrafts(restarted);
    const sent = restarted.sendDraft(false, () => "fresh");
    const send = await tet.next();
    expect(send.params).toEqual({ commandId: "fresh", text: "Edited" });
    send.disconnect();
    await expect(sent).rejects.toMatchObject({ status: null });
    expect(restarted.getDraft().pending?.commandId).toBe("fresh");
    const check = restarted.checkDelivery();
    const lookup = await tet.next();
    expect([lookup.method, lookup.params]).toEqual([
      "postOutcome",
      { kind: "tet", commandId: "fresh" },
    ]);
    lookup.answer(200, { value: null });
    expect(await check).toBe(false);
    const retry = restarted.sendDraft(true, () => "different");
    const retried = await tet.next();
    expect(retried.params).toEqual(send.params);
    retried.answer(503, {});
    await expect(retry).rejects.toMatchObject({ status: 503 });
    const confirmed = restarted.checkDelivery();
    restarted.setText("Later edit");
    (await tet.next()).answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    expect(await confirmed).toBe(true);
    expect(restarted.getDraft().pending).toBeUndefined();
    expect(restarted.getDraft().text).toBe("Later edit");
  });

  it("keeps the original send and answers on a 401, then retries manually after restart without erasing a newer edit", async () => {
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
    client.setText("Original");
    client.setAnswer("question", { field: { customAnswer: "Yes" } });
    const sending = client.sendDraft(true, () => "stable");
    const send = await tet.next();
    expect(disk.value).toMatchObject({
      personal: { pending: { commandId: "stable", revision: 1, text: "Original", queue: true } },
    });
    send.answer(503, {});
    await expect(sending).rejects.toMatchObject({ status: 503 });
    const follow = client.followContact();
    const denied = nextChange(client, () => client.getSnapshot().contact.status === "denied");
    (await tet.next()).answer(401, {});
    await denied;
    expect(client.getDraft().text).toBe("Original");
    expect(client.getDraft().answers.get("question")?.field?.customAnswer).toBe("Yes");
    expect(client.getDraft().pending?.commandId).toBe("stable");
    follow.stop();

    const restarted = new NostrekaTetClient(options);
    await openDrafts(restarted);
    expect(restarted.getDraft()).toEqual(client.getDraft());
    expect(tet.count).toBe(2);
    restarted.setText("Next draft");
    const retry = restarted.sendDraft(false, () => "other");
    const next = await tet.next();
    expect(next.params).toEqual({ commandId: "stable", queue: true, text: "Original" });
    restarted.setText("Original");
    next.answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    await retry;
    const confirmed = new NostrekaTetClient(options);
    await openDrafts(confirmed);
    expect(confirmed.getDraft().pending).toBeUndefined();
    expect(confirmed.getDraft().text).toBe("Original");
    session.emit({ phase: "connected", tetGrant: null });
    expect(disk.value).toBeNull();
    expect(confirmed.getDraft().answers.size).toBe(0);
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
    const send = client.sendDraft(false, () => "id");
    expect(tet.count).toBe(0);
    session.emit({ phase: "signed-out", tetGrant: null });
    write.resolve();
    await send;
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
    });

    const follow = client.followContact();
    const first = await tet.next();
    expect(first.foreground).toBe(true);
    expect([first.method, first.params]).toEqual([
      "contact",
      { after: undefined, through: undefined, older: false },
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
    expect(conversationRows(live!, matters).map((row) => row.id)).toEqual(["m2", "m3", "matter/m"]);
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
    (await tet.next()).answer(200, {
      value: { homeEnvironmentId: HOME, available: true, spaces: [], contact: null },
    });
    await learned;
    expect(storage.value).toEqual({ version: 1, threads: [] });
    releaseLoad();

    const sending = client.sendTet({
      commandId: "8b0c2f59-3f43-4b0e-9f43-5b2a2f7e9a10",
      text: "Hi",
    });
    const send = await tet.next();
    session.emit({ phase: "signed-out", authorizedHosts: [], tetGrant: null });
    send.answer(200, { value: { ref: CONTACT, messageId: "m1" } });
    await sending;
    expect(client.isTetContactThread(HOME, "tet-thread")).toBe(false);
    expect(storage.value).toBeNull();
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
    expect(storage.value).toBeNull();
    expect(tet.count).toBe(0);
  });
});
