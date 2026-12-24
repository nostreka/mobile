import { EnvironmentId, type PageRequest, PreviewTabId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { BrowserTabs } from "./browserTabs";
import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectRouteRecord,
} from "./connect/transport.d.mts";
import { createSettler } from "./pageSettler";
import {
  type Asked,
  askedInThread,
  askedOnCard,
  instructionOf,
  lostItsPage,
  NO_PAGES,
  type PageHolder,
  type PagesEffect,
  type PagesEvent,
  type PageView,
  type ReturnedPage,
  returnedPage,
  step,
  tabKey,
  viewOf,
} from "./remotePages";
import type { TetHelperQuestion } from "./tetClient";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const flush = () => vi.advanceTimersByTimeAsync(0);

const environmentId = EnvironmentId.make("work");
const remote = {
  browser: "browser",
  worker: "w",
  peer: "peer",
  thread: ThreadId.make("thread"),
  tab: PreviewTabId.make("tab"),
};
const reopened = { ...remote, tab: PreviewTabId.make("again") };
const TAB = tabKey(remote)!;
const AGAIN = tabKey(reopened)!;
const pageOf = (hidden: boolean, on = remote): PageRequest => ({
  tabId: on.tab,
  remoteBrowser: on,
  origin: "https://example.org",
  step: "code",
  field: "field",
  private: hidden,
});

// Two requests of a thread for one tab, the second one newer.
const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 1, minute)).toISOString();
const A = askedInThread("A", at(1), pageOf(false), "Fill in the name");
const B = askedInThread("B", at(2), pageOf(true), "Enter the code");
// What Tet's home sends for a helper: the card has its own ID, and Seszat only knows `requestId`.
const card = (id: string, requestId: string | undefined, hidden = false): TetHelperQuestion => ({
  id,
  ...(requestId && { requestId }),
  kind: "question",
  prompt: "Question",
  dismissible: true,
  page: pageOf(hidden),
  questions: [
    {
      id: "takeover",
      header: "Takeover",
      question: "Go on here",
      options: [{ label: "The page is yours again" }],
    },
  ],
});
const onCard = (question: TetHelperQuestion): Asked =>
  askedOnCard(question, question.page!, instructionOf(question.questions));

const follow = (asked: Asked): PagesEvent => ({ type: "follow", environmentId, asked });
const thread = (...asked: Asked[]): PagesEvent => ({ type: "thread", asked });
const cards = (...asked: Asked[]): PagesEvent => ({ type: "listed", source: "helpers", asked });
const resolved = (...pending: string[]): PagesEvent => ({
  type: "resolved",
  thread: remote.thread,
  pending,
});
const viewed: PagesEvent = { type: "viewed", tab: { environmentId, remote } };
const holder = (
  controller: PageHolder["controller"],
  generation: number,
  hidden = false,
  tab = TAB,
): PagesEvent => ({
  type: "holder",
  tab,
  holder: { canOperate: true, controller, generation, private: hidden },
});
const agent = (generation: number, tab = TAB) => holder("agent", generation, false, tab);
const you = (generation: number, hidden = false) => holder("you", generation, hidden);
const closed: PagesEvent = { type: "holder", tab: TAB, holder: null };
const leave = (visit: number): PagesEvent => ({ type: "leave", tab: TAB, visit });
const take = (request: string | null, epoch: number, hidden = false): PagesEvent => ({
  type: "take",
  tab: TAB,
  shown: { request, epoch },
  private: hidden,
});
const release = (request: string | null, epoch: number): PagesEvent => ({
  type: "release",
  tab: TAB,
  shown: { request, epoch },
});
const settled = (operation: number, ok = true): PagesEvent => ({
  type: "settled",
  tab: TAB,
  operation,
  ok,
});
const replied = (
  operation: number,
  changed: boolean | null,
  { passedOn = true, ...more }: { passedOn?: boolean; kept?: true; unsent?: true } = {},
): PagesEvent => ({
  type: "replied",
  tab: TAB,
  operation,
  result: changed === null ? null : { changed, ...more },
  passedOn,
});
const reopen = (request: string | null): PagesEvent => ({
  type: "reopen",
  tab: { environmentId, remote },
  shown: { request },
});
const opened = (operation: number): PagesEvent => ({
  type: "reopened",
  tab: TAB,
  operation,
  remote: reopened,
});
const late = (request: string): PagesEvent => ({ type: "late", request });
/** The whole of an undisturbed hand-back. */
const handBack = (request: string | null, epoch: number, operation: number): PagesEvent[] => [
  release(request, epoch),
  settled(operation),
  replied(operation, true),
];

/** Effects as short words, in the order in which they left. */
const words = (effects: ReadonlyArray<PagesEffect>) =>
  effects.flatMap((effect) => {
    switch (effect.type) {
      case "settle":
        return ["settle"];
      case "reopen":
        return ["reopen"];
      case "problem":
        return [effect.problem];
      case "change": {
        const { change } = effect;
        const where = effect.tab === AGAIN ? " again" : "";
        return change.take
          ? [`take${change.private ? " private" : ""} ${change.epoch}${where}`]
          : [`release ${change.epoch}${change.request ? ` for ${change.request}` : ""}`];
      }
      default:
        // The outline, the look at Browser and the timer follow from these.
        return [];
    }
  });

interface Row {
  readonly name: string;
  readonly events: ReadonlyArray<PagesEvent>;
  /** Everything that was asked of Browser, the viewer and the person. */
  readonly does: ReadonlyArray<string>;
  /** What the tab shows in the end. `request` is only its ID. */
  readonly shows?: Partial<Omit<PageView, "request">> & { readonly request?: string | null };
  readonly answers?: Readonly<Record<string, ReturnedPage | null>>;
  readonly tab?: string;
}

const taking: Row[] = [
  {
    name: "a followed page is taken once, in its mode and for the period on screen",
    events: [
      follow(B),
      viewed,
      agent(4),
      replied(1, true),
      you(5, true),
      agent(6),
      viewed,
      agent(6),
    ],
    does: ["take private 4"],
    shows: { request: "B", mine: false, pending: null },
  },
  {
    name: "a refusal is a reason to ask again, but not for the same period",
    events: [follow(B), viewed, agent(4), replied(1, false), viewed, agent(4), agent(5)],
    does: ["take private 4", "take private 5"],
  },
  {
    name: "a refusal after the person left takes nothing",
    events: [follow(B), viewed, agent(4), leave(1), replied(1, false), agent(5)],
    does: ["take private 4"],
  },
  {
    name: "a refusal after this phone had the page takes nothing",
    events: [follow(B), viewed, agent(4), you(5, true), replied(1, false), agent(6)],
    does: ["take private 4"],
  },
  {
    name: "leaving before Browser answers ends the way to the page",
    events: [follow(B), leave(1), viewed, agent(4)],
    does: [],
  },
  {
    name: "an earlier view that closes does not end a later choice",
    events: [follow(B), leave(1), follow(B), leave(1), viewed, agent(4)],
    does: ["take private 4"],
  },
  {
    name: "another device keeps the page until the person decides",
    events: [follow(B), viewed, holder("another-viewer", 4), agent(5)],
    does: [],
  },
  {
    name: "a route that comes back after a restart knows no request",
    events: [viewed, agent(4)],
    does: [],
    shows: { request: null },
  },
  {
    name: "a tab from the list stays passive, and taking it follows what waits there in its mode",
    events: [viewed, agent(4), thread(B), take(null, 4)],
    does: ["take private 4"],
    shows: { request: "B", pending: "private" },
  },
  {
    name: "a listed tab stays passive as long as nobody takes it",
    events: [viewed, agent(4), thread(B), agent(5)],
    does: [],
    shows: { request: null },
  },
  {
    name: "a private request covers a page that is in shared control",
    events: [viewed, you(4), thread(B)],
    does: [],
    shows: { request: "B", mine: false, exposed: true },
  },
  {
    name: "a shared request does in private control",
    events: [follow(A), viewed, you(4, true)],
    does: [],
    shows: { request: "A", mine: true, exposed: false },
  },
  {
    name: "a take for an earlier period or another request does nothing",
    events: [follow(B), viewed, holder("another-viewer", 4), take("B", 3), take("A", 4)],
    does: [],
  },
  {
    name: "a tab without an ID is no tab",
    events: [follow({ ...B, page: pageOf(true, { ...remote, tab: "" as never }) }), viewed, you(4)],
    does: [],
    shows: { request: null, mine: true },
  },
];

const replacing: Row[] = [
  {
    name: "a newer request takes the place of the one on screen, and never the page by itself",
    events: [follow(A), viewed, you(5), thread(B)],
    does: [],
    shows: { request: "B", exposed: true, shown: { request: "B", epoch: 5 } },
  },
  {
    name: "a press meant for the earlier request does nothing",
    events: [follow(A), viewed, you(5), thread(B), release("A", 5)],
    does: [],
  },
  {
    name: "the creation time decides, not the order of arrival",
    events: [follow(B), viewed, you(5, true), thread(A), follow(A)],
    does: [],
    shows: { request: "B", mine: true },
  },
  {
    name: "Tet's older snapshot does not bring back a shared request over a private one",
    events: [
      cards(onCard(card("c1", "A"))),
      follow(B),
      viewed,
      you(5),
      cards(onCard(card("c1", "A"))),
    ],
    does: ["take private 5"],
    shows: { request: "B", exposed: true },
  },
  {
    name: "nor once the private one is over",
    events: [
      follow(B),
      viewed,
      you(5, true),
      ...handBack("B", 5, 1),
      cards(onCard(card("c1", "A"))),
      take(null, 6),
      replied(2, true),
      ...handBack(null, 7, 3),
    ],
    does: ["settle", "release 5 for B", "take 6", "settle", "release 7"],
    shows: { request: null },
  },
  {
    name: "a request that is over stays over",
    events: [
      follow(A),
      viewed,
      you(5),
      ...handBack("A", 5, 1),
      thread(A),
      cards(onCard(card("c1", "A"))),
      follow(A),
      agent(6),
      you(7),
    ],
    does: ["settle", "release 5 for A"],
    shows: { request: null },
  },
  {
    name: "a withdrawn request uncovers the page",
    events: [viewed, you(4), thread(B), take("B", 4, true), replied(1, false), resolved()],
    does: ["take private 4"],
    shows: { request: null, mine: true, exposed: false },
  },
  {
    name: "a card of an older Tet home is never followed by itself",
    events: [viewed, you(4), cards(onCard(card("c1", undefined, true)))],
    does: [],
    shows: { request: null, mine: true },
  },
  {
    name: "two such cards with the same words are two requests",
    events: [
      cards(onCard(card("c1", undefined)), onCard(card("c2", undefined, true))),
      follow(onCard(card("c1", undefined))),
      viewed,
      you(4),
      follow(onCard(card("c2", undefined, true))),
    ],
    does: ["take private 4"],
    shows: { request: "card:c2", exposed: true },
  },
  {
    name: "a card's request makes room when its own list names the next one",
    events: [
      cards(onCard(card("c1", "A"))),
      follow(onCard(card("c1", "A"))),
      viewed,
      you(4),
      cards(onCard(card("c2", "B", true))),
    ],
    does: [],
    shows: { request: "B", exposed: true },
  },
];

const handing: Row[] = [
  {
    name: "the request goes with the page, only after everything typed has arrived",
    events: [follow(B), viewed, you(5, true), ...handBack("B", 5, 1)],
    does: ["settle", "release 5 for B"],
    shows: { request: null, answered: "B", pending: null },
    answers: { B: "answered" },
  },
  {
    name: "lost input releases nothing, and a second attempt goes through",
    events: [
      follow(B),
      viewed,
      you(5, true),
      release("B", 5),
      settled(1, false),
      settled(1),
      release("B", 5),
      settled(1),
      settled(2),
    ],
    does: ["settle", "unsent", "settle", "release 5 for B"],
    shows: { pending: "release" },
  },
  {
    name: "a question about sharing cannot release a later period",
    events: [follow(B), viewed, you(4, true), you(6, true), release("B", 4)],
    does: [],
  },
  {
    name: "Browser can leave the page with the person",
    events: [
      follow(B),
      viewed,
      you(5, true),
      release("B", 5),
      settled(1),
      replied(1, false, { kept: true }),
    ],
    does: ["settle", "release 5 for B", "kept"],
    shows: { request: "B", mine: true },
    answers: { B: null },
  },
  {
    name: "a lost reply claims nothing",
    events: [follow(B), viewed, you(5, true), release("B", 5), settled(1), replied(1, null)],
    does: ["settle", "release 5 for B", "unknown"],
    answers: { B: null },
  },
  {
    name: "another device's hand-back is not this phone's",
    events: [
      follow(A),
      viewed,
      you(5),
      release("A", 5),
      settled(1),
      holder("another-viewer", 6),
      take("A", 6),
      agent(7),
      replied(1, false),
      late("A"),
    ],
    does: ["settle", "release 5 for A", "not-released"],
    shows: { request: "A" },
    answers: { A: null },
  },
  {
    name: "a new view of a page that is going back does not hand it back again",
    events: [
      follow(A),
      viewed,
      you(5),
      release("A", 5),
      settled(1),
      closed,
      viewed,
      you(5),
      release("A", 5),
      replied(1, true),
      agent(6),
      take(null, 6),
      replied(2, true),
      ...handBack(null, 7, 3),
    ],
    does: ["settle", "release 5 for A", "take 6", "settle", "release 7"],
    shows: { request: null },
  },
  {
    name: "an older Browser or Tet home leaves the answer to the person",
    events: [
      follow(B),
      viewed,
      you(5, true),
      release("B", 5),
      settled(1),
      replied(1, true, { passedOn: false }),
      follow(onCard(card("c1", undefined))),
      replied(2, true),
      ...handBack("card:c1", 7, 3),
    ],
    does: ["settle", "release 5 for B", "take 6", "settle", "release 7"],
    answers: { B: "confirm", "card:c1": "confirm" },
  },
  {
    name: "a new request for the same page shows at once",
    events: [follow(A), viewed, you(5), ...handBack("A", 5, 1), thread(B), take(null, 6)],
    does: ["settle", "release 5 for A", "take private 6"],
    shows: { request: "B" },
  },
  {
    name: "the ready answer comes when the host stays silent and the page is where it went",
    events: [follow(A), viewed, you(5), ...handBack("A", 5, 1), late("A")],
    does: ["settle", "release 5 for A"],
    answers: { A: "confirm" },
  },
  {
    name: "but not while the phone has the page again",
    events: [
      follow(A),
      viewed,
      you(5),
      ...handBack("A", 5, 1),
      take(null, 6, true),
      replied(2, true),
      late("A"),
    ],
    does: ["settle", "release 5 for A", "take private 6"],
    shows: { mine: true },
    answers: { A: "changed" },
  },
  {
    name: "and not once another device had it",
    events: [
      follow(A),
      viewed,
      you(5),
      ...handBack("A", 5, 1),
      late("A"),
      holder("another-viewer", 7),
      agent(8),
    ],
    does: ["settle", "release 5 for A"],
    answers: { A: "changed" },
  },
  {
    name: "nor after the host has answered",
    events: [follow(A), viewed, you(5), ...handBack("A", 5, 1), resolved(), late("A")],
    does: ["settle", "release 5 for A"],
    answers: { A: null },
  },
];

const reopening: Row[] = [
  {
    name: "a page opened again goes on with its request",
    events: [follow(B), leave(0), reopen("B"), opened(1), agent(1, AGAIN)],
    does: ["reopen", "take private 1 again"],
    tab: AGAIN,
    shows: { request: "B" },
  },
  {
    name: "after the person left, it takes nothing",
    events: [follow(B), reopen("B"), leave(1), opened(1), agent(1, AGAIN)],
    does: ["reopen"],
    tab: AGAIN,
    shows: { request: "B", mine: false },
  },
  {
    name: "it goes on with the request that is on screen, not with the one the person came for",
    events: [follow(A), viewed, you(5), thread(B), closed, reopen("A"), reopen("B"), opened(1)],
    does: ["reopen"],
    tab: AGAIN,
    shows: { request: "B", private: true },
  },
  {
    name: "a request that is over does not come along",
    events: [
      follow(A),
      viewed,
      you(5),
      ...handBack("A", 5, 1),
      reopen(null),
      opened(2),
      agent(1, AGAIN),
    ],
    does: ["settle", "release 5 for A", "reopen"],
    tab: AGAIN,
    shows: { request: null },
  },
  {
    name: "an older snapshot does not move it back to the lost tab",
    events: [follow(B), reopen("B"), opened(1), thread(B), viewed, you(9)],
    does: ["reopen"],
    shows: { request: null },
  },
];

const TABLE = { taking, replacing, handing, reopening };
describe.each(Object.entries(TABLE))("%s a page", (_, rows) => {
  it.each(rows)("$name", ({ events, does, shows, answers, tab = TAB }) => {
    let state = NO_PAGES;
    const effects: PagesEffect[] = [];
    for (const event of events) {
      const next = step(state, event);
      ({ state } = next);
      effects.push(...next.effects);
    }
    expect(words(effects)).toEqual(does);
    const view = viewOf(state, tab);
    if (shows) expect({ ...view, request: view.request?.id ?? null }).toMatchObject(shows);
    for (const [request, answer] of Object.entries(answers ?? {}))
      expect(returnedPage(state, request)).toBe(answer);
  });
});

it("looks for the field once per period and view, and again after the page opened anew", () => {
  const events = [
    follow(B),
    viewed,
    you(5, true),
    you(5, true),
    viewed,
    you(5, true),
    { type: "revealed", tab: TAB, field: "field", found: false } as const,
    viewed,
    you(5, true),
    { type: "reload", tab: TAB } as const,
    you(6, true),
  ];
  let state = NO_PAGES;
  const looks = events.map((event) => {
    const next = step(state, event);
    ({ state } = next);
    return next.effects.filter(({ type }) => type === "reveal").length;
  });
  expect(looks).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1]);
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
  expect(lostItsPage({ ...request, page: pageOf(true) })).toBe(false);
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
