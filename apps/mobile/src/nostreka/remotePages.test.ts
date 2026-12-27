import { type PageRequest, PreviewTabId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { BrowserTabs, nostrekaBrowserTabs, remotePageUrl } from "./browserTabs";
import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectRouteRecord,
} from "./connect/transport.d.mts";
import { createMediaBridge } from "./mediaBridge";
import { createSettler } from "./pageSettler";
import { CASES, explore, play } from "./remotePages.cases.mjs";
import { lostItsPage } from "./remotePages.mjs";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const flush = () => vi.advanceTimersByTimeAsync(0);
let refs = 0;
const ref = () => `00000000-0000-4000-8000-${String(++refs).padStart(12, "0")}`;

const remote = {
  browser: "browser",
  worker: "w",
  peer: "peer",
  thread: ThreadId.make("thread"),
  tab: PreviewTabId.make("tab"),
};
const page: PageRequest = {
  tabId: remote.tab,
  remoteBrowser: remote,
  origin: "https://example.org",
  step: "code",
  field: "field",
  private: true,
};

describe.each(Object.entries(CASES))("%s a page", (_, rows) => {
  it.each(rows)("$name", (row) => {
    const { does, looks, over, shows, answers } = play(row);
    expect(does).toEqual(row.does);
    if (row.looks) expect(looks).toEqual(row.looks);
    if (row.over) expect(over).toEqual(row.over);
    expect(shows).toMatchObject(row.shows ?? {});
    expect(answers).toEqual(row.answers ?? {});
  });
});

it("keeps its rules in random sequences with a second device and late, lost and outdated messages", () => {
  expect(explore({ runs: 5_000, moves: 60 })).toBeNull();
});

it("counts only a timely yes of the viewer to the last question", async () => {
  const asked: number[] = [];
  const settler = createSettler((attempt) => asked.push(attempt));
  const answers: boolean[] = [];
  const ask = () => void settler.wait().then((ok) => answers.push(ok));
  ask();
  // Timers stand still while the app is suspended.
  vi.setSystemTime(Date.now() + 30_000);
  settler.answer(asked[0]!, true);
  await flush();
  ask();
  await vi.advanceTimersByTimeAsync(30_000);
  settler.answer(asked[1]!, true);
  ask();
  settler.answer(asked[1]!, true);
  await flush();
  expect(answers).toEqual([false, false]);
  settler.answer(asked[2]!, true);
  await flush();
  ask();
  settler.stop();
  settler.answer(asked[3]!, true);
  await flush();
  expect(answers).toEqual([false, false, true, false]);
});

it("offers no ready answer to a page request that an older host stripped of its page", () => {
  const question = (id: string) => ({ id, header: "Takeover", options: [] });
  const request = { id: "page:1", questions: [question("q")] };
  expect(lostItsPage(request)).toBe(true);
  expect(lostItsPage({ id: "other", questions: [question("takeover")] })).toBe(true);
  expect(lostItsPage({ ...request, page })).toBe(false);
  // Older Tet homes ask with the header alone. Those keep their button.
  expect(lostItsPage({ id: "other", questions: [question("q")] })).toBe(false);
});

describe("a page of the owner's Browser over Connect", () => {
  const route = {
    id: "route",
    host: remote.browser,
    device: "phone",
    service: "browser",
    side: "device",
    mode: "control",
    origin: "https://connect.nos.re",
    secret: "secret",
    token: "token",
    browser: { scope: "owner", generation: 1, placement: "p", session: "s" },
  } as unknown as ConnectRouteRecord;

  function browser(abilities: Record<string, unknown> = {}, tabs = new BrowserTabs()) {
    const record = {
      ...remote,
      environment: "work",
      controller: "executor",
      owner: null as string | null,
      private: false,
      generation: 1,
      version: 1,
      partition: "thread",
      opener: null,
    };
    const asked: Array<Record<string, unknown>> = [];
    let refused: string | null = null;
    const channels: Array<ConnectChannelLike> = [];
    // Set to hold back the replies to an operation.
    const held = new Map<string, Array<(meta?: Record<string, unknown>) => void>>();
    const settings = { revision: 1, scope: "thread", languages: ["en"], timeZone: "UTC" };
    const answer = (body: Record<string, unknown>): Record<string, unknown> => {
      switch (body.op) {
        case "hello":
          return {
            protocol: 2,
            browser: route.host,
            scope: "owner",
            generation: 1,
            placement: "p",
            worker: remote.worker,
            ...abilities,
          };
        case "catalog":
          return { tabs: [{ ...record }], closed: [], settings };
        case "personal":
          Object.assign(record, {
            peer: "@personal",
            environment: "personal",
            thread: "own",
            personal: true,
            controller: "owner",
            owner: route.device,
          });
          return { record: { ...record } };
        case "invite":
          if (body.generation !== record.generation) return { refused: "controller" };
          Object.assign(
            record,
            body.target ?? { peer: "@personal", environment: "personal", thread: "own" },
            { generation: record.generation + 1, version: record.version + 1 },
          );
          return { record: { ...record } };
        case "control": {
          if (refused) return { refused };
          if (body.generation !== record.generation) return { refused: "controller" };
          const owner = body.controller === "owner";
          Object.assign(record, {
            controller: body.controller,
            owner: owner ? route.device : null,
            private: owner && body.private === true,
            generation: record.generation + 1,
            version: record.version + 1,
            ...(typeof body.request === "string" && { returned: body.request }),
          });
          return { record: { ...record } };
        }
        default:
          return { ok: true };
      }
    };
    const dial = (_: ConnectRouteRecord, options: ConnectChannelOpenOptions) => {
      const channel = {
        active: true,
        path: "relay",
        onclose: options.onclose,
        close() {
          if (!channel.active) return;
          channel.active = false;
          channel.onclose?.(1006);
        },
        async send({ id, body }: { id: string; body: Record<string, unknown> }) {
          asked.push(body);
          const meta = answer(body);
          const reply = (other = meta) => {
            if (channel.active) channel.onmessage?.({ id, meta: other });
          };
          const waiting = held.get(String(body.op));
          if (waiting) waiting.push(reply);
          else queueMicrotask(reply);
        },
      } as unknown as ConnectChannelLike & { active: boolean };
      channels.push(channel);
      queueMicrotask(() => options.onopen?.(channel));
      return channel;
    };
    tabs.sync([route], true, dial);
    const open = async (viewer = tabs) => {
      const shown: Array<Record<string, unknown>> = [];
      const stream = viewer.open(remote, "work" as never, {
        open: () => {},
        message: (data) => {
          if (typeof data === "string") shown.push(JSON.parse(data));
        },
        close: () => {},
      });
      await flush();
      return { stream, shown };
    };
    const controls = () => asked.filter(({ op }) => op === "control");
    const refuse = (reason: string) => (refused = reason);
    return { tabs, record, channels, held, asked, open, controls, refuse, dial };
  }

  it("follows the person's own page from thread to thread and keeps it from an older Browser", async () => {
    const { tabs, asked, channels, record, held } = browser({ personalTabs: true });
    Object.assign(record, { origin: "https://example.org/a?code=secret" });
    expect(await tabs.personalTabs(remote.browser)).toBe(true);
    const own = await tabs.openPersonal(remote.browser, "https://example.org/", ref());
    expect(own).toMatchObject({ personal: true, controller: "you", remote: { peer: "@personal" } });
    const shown: Array<Record<string, unknown>> = [];
    const followed: Array<unknown> = [];
    const closed: Array<number> = [];
    // The route can still name the thread that was invited before.
    const watch = (page: typeof own, environment: string) =>
      tabs.open(
        page.remote,
        environment as never,
        {
          open: () => {},
          message: (data) => typeof data === "string" && shown.push(JSON.parse(data)),
          close: (code) => closed.push(code),
        },
        (next) => followed.push(next.remote),
      );
    const first = watch(own, "work");
    await flush();
    expect(shown.at(-1)).toMatchObject({
      personal: true,
      invited: false,
      canStay: false,
      origin: "https://example.org",
    });
    const changed = () => channels.at(-1)!.onmessage?.({ event: "changed" });
    held.set("command", []);
    first.send(JSON.stringify({ type: "gecko", id: 1, epoch: 1, command: { op: "sync" } }));
    await flush();
    Object.assign(record, { version: 2, origin: "https://link.example/path" });
    held.get("command")![0]!({ record: { ...record } });
    await flush();
    expect(shown.slice(-2)).toMatchObject([
      { type: "control", origin: "https://link.example" },
      { type: "gecko", id: 1 },
    ]);
    Object.assign(record, { version: 3, origin: "https://next.example/path" });
    changed();
    await flush();
    expect(shown.at(-1)).toMatchObject({ origin: "https://next.example", generation: 1 });

    const target = { peer: "host", environment: "work", thread: "chosen" };
    const invited = await tabs.invite(own, target, ref());
    expect(asked.at(-1)).toMatchObject({ op: "invite", generation: 1, target });
    changed();
    await flush();
    // Its view leads to the same page instead of calling it lost.
    expect(followed).toEqual([invited.remote]);
    expect(closed).toEqual([4404]);
    await expect(tabs.invite(own, null, ref())).rejects.toMatchObject({
      status: 409,
    });

    watch(invited, "work");
    await flush();
    expect(shown.at(-1)).toMatchObject({ personal: true, invited: true, controller: "you" });
    const detached = await tabs.invite(invited, null, ref());
    expect(detached.remote).toEqual(own.remote);
    changed();
    await flush();
    const stream = watch(detached, "personal");
    await flush();
    expect(shown.at(-1)).toMatchObject({ invited: false, origin: "https://next.example" });
    await stream.change({ take: true, private: true, epoch: detached.generation });
    await flush();
    expect(shown.at(-1)).toMatchObject({ private: true, origin: "https://next.example" });
    expect(await tabs.catalog(remote.browser)).toMatchObject([{ private: true, origin: "" }]);
    Object.assign(record, {
      owner: "second-device",
      version: record.version + 1,
      generation: record.generation + 1,
    });
    changed();
    await flush();
    expect(shown.at(-1)).toMatchObject({ controller: "another-viewer", private: true, origin: "" });

    const older = browser();
    expect(await older.tabs.personalTabs(remote.browser)).toBe(false);
    expect(older.tabs.access(remote.browser)).toBe("ready");
  });

  it("updates an agent tab with the frame and reveals its private site only on the controlling phone", async () => {
    const { open, record, held, tabs, dial } = browser();
    const { stream, shown } = await open();
    held.set("command", []);
    stream.send(JSON.stringify({ type: "gecko", id: 1, epoch: 1, command: { op: "sync" } }));
    await flush();
    Object.assign(record, { version: 2, origin: "https://login.example/account" });
    held.get("command")![0]!({ record: { ...record } });
    await flush();
    expect(shown.slice(-2)).toMatchObject([
      { type: "control", controller: "agent", origin: "https://login.example" },
      { type: "gecko", id: 1 },
    ]);
    await stream.change({ take: true, private: true, epoch: 1 });
    await flush();
    expect(shown.at(-1)).toMatchObject({
      controller: "you",
      private: true,
      origin: "https://login.example",
    });
    expect(await tabs.catalog(remote.browser)).toMatchObject([{ private: true, origin: "" }]);

    const other = new BrowserTabs();
    other.sync([{ ...route, device: "second-device" }], true, dial);
    const second = await open(other);
    expect(second.shown.at(-1)).toMatchObject({
      controller: "another-viewer",
      private: true,
      origin: "",
    });
    second.stream.close();
    stream.close();
  });

  it("closes only unused agent tabs and keeps one that Browser refuses to close", async () => {
    const { tabs, record, held, asked } = browser();
    expect(await tabs.catalog(remote.browser)).toMatchObject([{ canCloseUnused: false }]);
    Object.assign(record, { canCloseUnused: true, generation: 3 });
    const [unused] = await tabs.catalog(remote.browser);
    held.set("closeUnused", []);
    const closing = tabs.closeUnused(remote.browser, [
      { ...unused!, canCloseUnused: false },
      unused!,
      unused!,
    ]);
    await flush();
    held.get("closeUnused")![0]!({ refused: "busy" });
    await flush();
    held.get("closeUnused")![1]!({ closed: true });
    expect(await closing).toBe(1);
    const request = { op: "closeUnused", tab: remote.tab, worker: remote.worker, generation: 3 };
    expect(asked.filter(({ op }) => String(op).startsWith("close"))).toEqual([request, request]);
  });

  it("takes only public https addresses for a new page", () => {
    expect(remotePageUrl(" example.org/a?b=1#c ")).toBe("https://example.org/a?b=1#c");
    for (const address of [
      "",
      "http://example.org",
      "https://localhost",
      "https://app.localhost",
      "https://printer.local",
      "https://api.internal",
      "https://127.0.0.1/secret",
      "https://10.0.0.1/",
      "https://192.168.1.1/",
      "https://172.16.0.1/",
      "https://169.254.169.254/",
      "https://100.64.0.1/",
      "https://[::1]/",
      "https://example.org:8443",
      "https://me:secret@example.org",
      "javascript:alert(1)",
      "file:///etc/hosts",
    ])
      expect(remotePageUrl(address)).toBeNull();
  });

  it("binds each change to the period on screen and tells the host the request", async () => {
    const { open, controls, record } = browser({ returns: true, keptFields: true });
    const { stream, shown } = await open();
    expect(await stream.change({ take: true, private: true, epoch: 1 })).toEqual({ changed: true });
    await flush();
    expect(shown.at(-1)).toMatchObject({ controller: "you", epoch: 2, keptFields: true });
    // The person saw an earlier period, so this is not about the page as it is now.
    expect(await stream.change({ take: false, epoch: 1, request: "old" })).toEqual({
      changed: false,
    });
    expect(controls()).toHaveLength(1);
    expect(await stream.change({ take: false, epoch: 2, request: "asked" })).toEqual({
      changed: true,
    });
    expect(controls()[1]).toMatchObject({
      controller: "executor",
      generation: 2,
      request: "asked",
    });
    expect(record).toMatchObject({ controller: "executor", generation: 3 });
    await flush();
    expect(shown.at(-1)).toMatchObject({ controller: "agent", returns: true, returned: "asked" });
  });

  it("sends an older Browser no field that it would refuse", async () => {
    const { open, controls } = browser();
    const { stream, shown } = await open();
    await stream.change({ take: true, private: false, epoch: 1 });
    await stream.change({ take: false, epoch: 2, request: "asked" });
    expect(controls()[1]).not.toHaveProperty("request");
    expect(shown.at(-1)).not.toHaveProperty("returns");
  });

  it("says when Browser left the page with the person", async () => {
    const { open, record, refuse } = browser({ returns: true });
    const { stream } = await open();
    await stream.change({ take: true, private: true, epoch: 1 });
    refuse("updating");
    expect(await stream.change({ take: false, epoch: 2, request: "asked" })).toEqual({
      changed: false,
      kept: true,
    });
    expect(record).toMatchObject({ controller: "owner", generation: 2 });
  });

  it("remembers input that got lost with the connection until the next hand-back", async () => {
    const { tabs, open, channels, held } = browser({ returns: true });
    const reconnect = async () => {
      channels.at(-1)!.close();
      await flush();
      return (await open()).stream;
    };
    const send = async (
      stream: { readonly send: (data: string) => void },
      id: number,
      op: string,
      epoch = 2,
    ) => {
      stream.send(JSON.stringify({ type: "gecko", id, epoch, command: { op } }));
      await flush();
    };
    let { stream } = await open();
    await stream.change({ take: true, private: true, epoch: 1 });
    await send(stream, 1, "edit");
    stream = await reconnect();
    expect(tabs.lostInput(remote, 2)).toBe(false);

    held.set("command", []);
    // Looking at the page is nothing that the person did there.
    await send(stream, 2, "sync");
    stream = await reconnect();
    expect(tabs.lostInput(remote, 2)).toBe(false);
    await send(stream, 3, "edit");
    stream = await reconnect();
    // The person hears about it once, and the second attempt goes through.
    expect(tabs.lostInput(remote, 2)).toBe(true);
    expect(tabs.lostInput(remote, 2)).toBe(false);
    // After a change of control it is no longer about the page that goes back.
    await send(stream, 4, "edit");
    stream.close();
    expect(tabs.lostInput(remote, 3)).toBe(false);
  });

  it("counts input that the WebView posted before it heard that the connection ended", async () => {
    const { channels } = browser({ returns: true }, nostrekaBrowserTabs);
    const events: Array<string> = [];
    const bridge = createMediaBridge(
      { openMedia: () => expect.unreachable() },
      "https://work.example",
      { threadId: remote.thread, tabId: remote.tab, interactive: true },
      (_, { type }) => events.push(type),
      { remote, environmentId: "work" as never, onFollow: () => {} },
    );
    const type = (id: number) =>
      bridge.receive({
        type: "socket",
        id,
        event: "send",
        data: JSON.stringify({ type: "gecko", id: 1, epoch: 2, command: { op: "edit" } }),
      });
    bridge.receive({ type: "socket", id: 1, event: "open", maxWidth: 1, maxHeight: 1 });
    await flush();
    await bridge.change({ take: true, private: true, epoch: 1 });
    channels.at(-1)!.close();
    await flush();
    expect(events.at(-1)).toBe("close");
    expect(nostrekaBrowserTabs.lostInput(remote, 2)).toBe(false);
    type(1);

    // The view is back in the same period, where its own input arrives.
    bridge.receive({ type: "socket", id: 2, event: "open", maxWidth: 1, maxHeight: 1 });
    await flush();
    type(2);
    await flush();
    expect(nostrekaBrowserTabs.lostInput(remote, 2)).toBe(true);
    bridge.stop();
    expect(nostrekaBrowserTabs.lostInput(remote, 2)).toBe(false);
    nostrekaBrowserTabs.clear();
  });

  it("finishes a hand-back whose screen closed and reads how one ended whose reply got lost", async () => {
    const { open, record, channels, held } = browser({ returns: true });
    const { stream } = await open();
    await stream.change({ take: true, private: false, epoch: 1 });
    const closing = stream.change({ take: false, epoch: 2, request: "asked" });
    stream.close();
    expect(await closing).toEqual({ changed: true });

    const again = await open();
    await again.stream.change({ take: true, private: false, epoch: 3 });
    held.set("control", []);
    const lost = again.stream.change({ take: false, epoch: 4, request: "asked" });
    await flush();
    expect(record.generation).toBe(5);
    channels.at(-1)!.close();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await lost).toEqual({ changed: true });
    expect(channels.length).toBeGreaterThan(1);

    // Browser has not got it, which does not mean that it never will.
    held.clear();
    const third = await open();
    await third.stream.change({ take: true, private: false, epoch: 5 });
    held.set("control", []);
    const late = third.stream.change({ take: false, epoch: 6, request: "asked" });
    await flush();
    Object.assign(record, { controller: "owner", generation: 6 });
    channels.at(-1)!.close();
    const unknown = expect(late).rejects.toThrow("Browser did not say");
    await vi.advanceTimersByTimeAsync(1_000);
    await unknown;
  });
});
