import { type PageRequest, PreviewTabId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { BrowserTabs } from "./browserTabs";
import type { PageChange, PageChangeResult } from "./connect/browser-page.d.mts";
import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectRouteRecord,
} from "./connect/transport.d.mts";
import {
  askedInThread,
  askedOnCard,
  createSettler,
  follow,
  followedHelp,
  leaveHelp,
  lostItsPage,
  NO_PAGE_CONTROL,
  PageControl,
  type PageHelp,
  type PageHolder,
  returnedPages,
  returnToHelp,
  waitingPage,
  type WaitingPage,
} from "./pageRequest";
import type { TetHelperQuestion } from "./tetClient";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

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
let requests = 0;
const ask = (more: Partial<PageRequest> = {}) =>
  follow({ ...page, ...more }, "Type the code", askedInThread(`request-${++requests}`));

const agent = (generation: number): PageHolder => ({
  canOperate: true,
  controller: "agent",
  generation,
  private: false,
});
const you = (generation: number, hidden: boolean): PageHolder => ({
  ...agent(generation),
  controller: "you",
  private: hidden,
});

function view(help?: PageHelp, waiting?: WaitingPage) {
  const changes: Array<{
    readonly change: PageChange;
    readonly answer: (result: PageChangeResult) => void;
    readonly lose: () => void;
  }> = [];
  const settles: Array<number> = [];
  const problems: Array<string> = [];
  const revealed: Array<string> = [];
  const settler = createSettler((attempt) => settles.push(attempt));
  let state = NO_PAGE_CONTROL;
  let passesOn = true;
  let checks = 0;
  const control = new PageControl({
    help,
    change: (change) =>
      new Promise((answer, reject) =>
        changes.push({ change, answer, lose: () => reject(new Error("lost")) }),
      ),
    settle: settler.wait,
    reveal: (field) => revealed.push(field),
    passesOn: () => passesOn,
    onHandedBack: () => checks++,
    onState: (next) => (state = next),
    onProblem: (problem) => problems.push(problem),
  });
  control.waiting(waiting);
  return {
    control,
    settler,
    changes,
    settles,
    problems,
    revealed,
    outdated: () => (passesOn = false),
    get state() {
      return state;
    },
    get checks() {
      return checks;
    },
  };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

describe("taking the page of a request", () => {
  it("takes it once, in the mode asked for and for the period on screen", async () => {
    const help = ask();
    const { control, changes, revealed, ...rest } = view(help);
    control.show(agent(4));
    expect(changes.map(({ change }) => change)).toEqual([{ take: true, private: true, epoch: 4 }]);
    changes[0]!.answer({ changed: true });
    await flush();
    control.show(you(5, true));
    expect(revealed).toEqual(["field"]);
    expect(rest.problems).toEqual([]);
    // The person handed it back elsewhere, or came back to a page that an agent has again.
    control.show(agent(6));
    view(help).control.show(agent(6));
    expect(changes).toHaveLength(1);
  });

  it("asks again after a refusal only while the person is on their way", async () => {
    const waiting = view(ask());
    waiting.control.show(agent(1));
    waiting.changes[0]!.answer({ changed: false });
    await flush();
    // The same period would only be refused again.
    expect(waiting.changes).toHaveLength(1);
    waiting.control.show(agent(2));
    expect(waiting.changes[1]!.change).toMatchObject({ take: true, epoch: 2 });

    const help = ask();
    const left = view(help);
    left.control.show(agent(1));
    leaveHelp(help);
    left.changes[0]!.answer({ changed: false });
    await flush();
    left.control.show(agent(2));
    expect(left.changes).toHaveLength(1);
  });

  it("remembers a refusal in the next view of the same request", async () => {
    const help = ask();
    const first = view(help);
    first.control.show(agent(4));
    first.changes[0]!.answer({ changed: false });
    await flush();
    const second = view(help);
    second.control.show(agent(4));
    expect(second.changes).toEqual([]);

    // A refusal that arrives after the next view had the page does not ask for it again.
    const slow = ask();
    const before = view(slow);
    before.control.show(agent(4));
    const after = view(slow);
    after.control.show(you(5, true));
    before.changes[0]!.answer({ changed: false });
    await flush();
    after.control.show(agent(6));
    expect(after.changes).toEqual([]);
  });

  it("leaves the choice to the person after an absence, a restart or for another device", () => {
    const away = ask();
    returnToHelp(away, 60_000);
    const glance = ask();
    returnToHelp(glance, 2_000);
    const taken = (help: PageHelp | undefined, holder = agent(1)) => {
      const { control, changes } = view(help);
      control.show(holder);
      return changes.length;
    };
    expect(taken(away)).toBe(0);
    expect(taken(glance)).toBe(1);
    // A route outlives the process, but what it names does not.
    expect(followedHelp("from-an-earlier-launch")).toBeUndefined();
    expect(taken(followedHelp("from-an-earlier-launch"))).toBe(0);
    const theirs = ask();
    expect(taken(theirs, { ...agent(1), controller: "another-viewer" })).toBe(0);
    expect(taken(theirs, agent(2))).toBe(0);
  });

  it("never lets a private request be used in shared control, but a shared one in private", () => {
    const hidden = view(ask());
    hidden.control.show(you(3, false));
    expect(hidden.state).toMatchObject({ mine: false, exposed: true });
    expect(hidden.revealed).toEqual([]);
    expect(hidden.changes[0]!.change).toEqual({ take: true, private: true, epoch: 3 });

    const shared = view(ask({ private: false }));
    shared.control.show(you(3, true));
    expect(shared.state).toMatchObject({ mine: true, exposed: false });
    expect(shared.changes).toEqual([]);
  });
});

describe("a request that waits for a tab", () => {
  const waiting = (hidden: boolean, instruction = "Sign in"): WaitingPage => {
    const { page, request } = ask({ private: hidden });
    return { page, instruction, request };
  };

  it("leaves a tab from the list passive and is followed, in its mode, once the person takes it", () => {
    const next = waiting(true);
    const shown = view(undefined, next);
    shown.control.show(agent(1));
    expect(shown.changes).toEqual([]);
    expect(shown.state.help).toBeNull();
    void shown.control.take(false);
    expect(shown.state.help).toMatchObject({ instruction: "Sign in", request: next.request });
    expect(shown.changes[0]!.change).toEqual({ take: true, private: true, epoch: 1 });
  });

  it("covers a page that the person has in shared control when the request is private", () => {
    const shown = view(undefined, waiting(true));
    shown.control.show(you(1, false));
    expect(shown.state).toMatchObject({
      mine: false,
      exposed: true,
      help: { page: { step: "code" } },
    });
    expect(shown.changes).toEqual([]);
  });

  it("replaces the one on screen before the person can answer it", async () => {
    const old = ask({ private: false });
    const shown = view(old);
    shown.control.show(you(5, false));
    const newer = waiting(true, "Enter the card");
    shown.control.waiting(newer);
    expect(shown.state).toMatchObject({ exposed: true, help: { instruction: "Enter the card" } });
    // The person never chose to take the page for this one, so it does not take it by itself.
    expect(shown.changes).toEqual([]);
    // Another view of the old request, as after a reload, does not bring it back.
    const again = view(old);
    again.control.show(agent(6));
    expect(again.control.state.help).toBeNull();
    expect(again.changes).toEqual([]);

    void shown.control.take(true);
    shown.changes[0]!.answer({ changed: true });
    shown.control.show(you(6, true));
    void shown.control.release(6);
    await flush();
    shown.settler.answer(shown.settles[0]!, true);
    await flush();
    expect(shown.changes[1]!.change).toMatchObject({ request: newer.request.requestId });
    shown.changes[1]!.answer({ changed: true });
    await flush();
    // Handed back is handed back, also while the host still lists it.
    shown.control.show(agent(7));
    shown.control.waiting({ ...newer });
    shown.control.show(you(8, false));
    expect(shown.state.help).toBeNull();
  });
});

describe("handing the page back", () => {
  async function working(help?: PageHelp, waiting?: WaitingPage) {
    const shown = view(help, waiting);
    shown.control.show(you(5, (help ?? waiting)?.page.private ?? false));
    void shown.control.release(5);
    await flush();
    return shown;
  }

  it("names the request, and only after everything the person typed has arrived", async () => {
    const help = ask();
    const { settler, settles, changes, problems, control } = await working(help);
    expect(changes).toEqual([]);
    settler.answer(settles[0]!, true);
    await flush();
    expect(changes.map(({ change }) => change)).toEqual([
      { take: false, epoch: 5, request: help.request.requestId },
    ]);
    expect(returnedPages.get(help.request)).toBeUndefined();
    changes[0]!.answer({ changed: true });
    await flush();
    expect(returnedPages.get(help.request)).toBe("answered");
    expect(problems).toEqual([]);
    // From here on it is a tab like any other, whose next hand-back answers nothing.
    control.show(agent(6));
    control.show(you(7, false));
    void control.release(7);
    await flush();
    settler.answer(settles[1]!, true);
    await flush();
    expect(changes[1]!.change).toEqual({ take: false, epoch: 7 });
  });

  it("releases nothing when input got lost or the page closed first, and lets the person retry", async () => {
    const help = ask();
    const { settler, settles, changes, problems, control } = await working(help);
    settler.answer(settles[0]!, false);
    await flush();
    void control.release(5);
    await flush();
    // A viewer that stays silent has not confirmed anything, and its late yes comes too late.
    await vi.advanceTimersByTimeAsync(30_000);
    settler.answer(settles[1]!, true);
    await flush();
    expect(changes).toEqual([]);
    expect(problems).toEqual(["unsent", "unsent"]);
    void control.release(5);
    await flush();
    settler.answer(settles[1]!, true);
    await flush();
    expect(changes).toEqual([]);
    settler.answer(settles[2]!, true);
    await flush();
    expect(changes).toHaveLength(1);

    const closed = await working(ask());
    closed.settler.stop();
    closed.settler.answer(closed.settles[0]!, true);
    await flush();
    expect(closed.changes).toEqual([]);
    expect(closed.problems).toEqual(["unsent"]);
  });

  it("counts only what Browser confirmed", async () => {
    const release = async (help: PageHelp) => {
      const shown = await working(help);
      shown.settler.answer(shown.settles[0]!, true);
      await flush();
      return shown;
    };
    const refused = ask();
    const other = await release(refused);
    other.changes[0]!.answer({ changed: false });
    await flush();
    expect(other.problems).toEqual(["not-released"]);
    expect(returnedPages.get(refused.request)).toBeUndefined();

    const uncertain = ask();
    const lost = await release(uncertain);
    lost.changes[0]!.lose();
    await flush();
    expect(lost.problems).toEqual(["unknown"]);
    expect(returnedPages.get(uncertain.request)).toBeUndefined();

    // The reply got lost, but the page shows the period that only this hand-back could begin.
    const seen = ask();
    const shown = await release(seen);
    shown.control.show(null);
    shown.control.show(agent(6));
    await flush();
    expect(returnedPages.get(seen.request)).toBe("answered");
    expect(shown.problems).toEqual([]);
  });

  // What Tet's home sends for a helper: the card has its own ID, and Seszat only knows `requestId`.
  const cardOf = (requestId: string): TetHelperQuestion => ({
    id: `5f2b7c0e9d1a4e6f8b3c-${requestId}`,
    requestId,
    kind: "question",
    prompt: "Question",
    dismissible: true,
    page,
    questions: [
      {
        id: "takeover",
        header: "Takeover",
        question: "Enter the code",
        options: [{ label: "The page is yours again" }],
      },
    ],
  });

  it("answers a helper by the ID that Seszat knows, from its card and from the list of tabs", async () => {
    const followed = cardOf("page:followed");
    const listed = cardOf("page:listed");
    for (const [card, help, waiting] of [
      [followed, follow(page, "Enter the code", askedOnCard(followed)), undefined],
      [listed, undefined, waitingPage(remote, null, [listed])],
    ] as const) {
      const shown = await working(help, waiting);
      shown.settler.answer(shown.settles[0]!, true);
      await flush();
      expect(shown.changes[0]!.change).toMatchObject({ take: false, request: card.requestId });
      expect(shown.checks).toBe(0);
      shown.changes[0]!.answer({ changed: true });
      await flush();
      expect(shown.checks).toBe(1);
      expect(returnedPages.get(askedOnCard(card))).toBe("answered");
      // Without an answer of the host the person gives it, but nobody is led to the page again.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(returnedPages.get(askedOnCard(card))).toBe("confirm");
      expect(waitingPage(remote, null, [card])).toBeUndefined();
      const asked = { id: card.requestId!, page, questions: card.questions };
      expect(waitingPage(remote, [asked], [])).toBeUndefined();
      // A new request for the same page shows at once.
      expect(waitingPage(remote, null, [card, cardOf("page:new")])?.request.key).toBe("page:new");
    }
  });

  it("releases without a request when an older home does not say Seszat's ID", async () => {
    const { requestId: _, ...older } = cardOf("page:older");
    const shown = await working(undefined, waitingPage(remote, null, [older]));
    shown.settler.answer(shown.settles[0]!, true);
    await flush();
    expect(shown.changes[0]!.change).toEqual({ take: false, epoch: 5 });
    shown.changes[0]!.answer({ changed: true });
    await flush();
    expect(returnedPages.get(askedOnCard(older))).toBe("confirm");
  });

  it("finds a waiting request only by a tab that has an ID, and trusts the thread over a card", () => {
    const card = cardOf("page:card");
    const nameless = { ...remote, tab: undefined } as unknown as typeof remote;
    const asked = { ...card, page: { ...page, remoteBrowser: nameless } };
    expect(waitingPage(nameless, null, [asked])).toBeUndefined();
    expect(waitingPage(undefined, null, [{ id: "plain", questions: [] }])).toBeUndefined();
    const other = { ...remote, tab: PreviewTabId.make("other") };
    expect(waitingPage(other, null, [card])).toBeUndefined();
    expect(waitingPage(remote, [], [card])).toBeUndefined();
  });

  it("releases only the period in which the person decided", async () => {
    const shown = view(ask());
    shown.control.show(you(4, true));
    shown.control.show(you(6, true));
    void shown.control.release(4);
    await flush();
    expect(shown.settles).toEqual([]);
    expect(shown.changes).toEqual([]);
  });

  it("ignores a yes that comes after the end, even if the timer stood still", async () => {
    const shown = await working(ask());
    vi.setSystemTime(Date.now() + 30_000);
    shown.settler.answer(shown.settles[0]!, true);
    await flush();
    expect(shown.changes).toEqual([]);
    expect(shown.problems).toEqual(["unsent"]);
  });

  it("leaves the answer to the person when an older Browser cannot pass it on", async () => {
    const help = ask();
    const shown = await working(help);
    shown.outdated();
    shown.settler.answer(shown.settles[0]!, true);
    await flush();
    shown.changes[0]!.answer({ changed: true });
    await flush();
    expect(returnedPages.get(help.request)).toBe("confirm");
  });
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

  function browser(abilities: Record<string, unknown> = {}) {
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
    const tabs = new BrowserTabs();
    tabs.sync([route], true, dial);
    const open = async () => {
      const shown: Array<Record<string, unknown>> = [];
      const stream = tabs.open(remote, "work" as never, {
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
    return { record, channels, held, open, controls, refuse };
  }

  it("binds each change to the period on screen and tells the host the request", async () => {
    const { open, controls, record } = browser({ returns: true, keptFields: true });
    const { stream, shown } = await open();
    expect(await stream.change({ take: true, private: true, epoch: 1 })).toEqual({ changed: true });
    await flush();
    expect(shown.at(-1)).toMatchObject({ controller: "you", epoch: 2, keptFields: true });
    expect(stream.passesOn()).toBe(true);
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
  });

  it("sends an older Browser no field that it would refuse", async () => {
    const { open, controls } = browser();
    const { stream } = await open();
    await stream.change({ take: true, private: false, epoch: 1 });
    await stream.change({ take: false, epoch: 2, request: "asked" });
    expect(controls()[1]).not.toHaveProperty("request");
    expect(stream.passesOn()).toBe(false);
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
  });
});
