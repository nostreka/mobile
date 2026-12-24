// SPDX-License-Identifier: MPL-2.0
// The table of cases for remotePages.mjs. Every client that uses that file can run it: `play` a row
// and compare the result with the row's `does`, `shows` and `answers`.
import {
  askedInThread,
  askedOnCard,
  instructionOf,
  NO_PAGES,
  returnedPage,
  step,
  tabKey,
  viewOf,
} from "./remotePages.mjs";

const environmentId = "work";
const remote = { browser: "browser", worker: "w", peer: "peer", thread: "thread", tab: "tab" };
const reopened = { ...remote, tab: "again" };
const TAB = tabKey(remote);
const AGAIN = tabKey(reopened);
const pageOf = (hidden, on = remote) => ({
  tabId: on.tab,
  remoteBrowser: on,
  origin: "https://example.org",
  step: "code",
  field: "field",
  private: hidden,
});

// Two requests of a thread for one tab, the second one newer.
const at = (minute) => new Date(Date.UTC(2026, 11, 24, 1, minute)).toISOString();
const A = askedInThread("A", at(1), pageOf(false), "Fill in the name");
const B = askedInThread("B", at(2), pageOf(true), "Enter the code");
// What Tet's home sends for a helper: the card has its own ID, and Seszat only knows `requestId`.
const card = (id, requestId, hidden = false) => ({
  id,
  ...(requestId && { requestId }),
  page: pageOf(hidden),
  questions: [{ id: "takeover", question: "Go on here" }],
});
const onCard = (question) =>
  askedOnCard(question, question.page, instructionOf(question.questions));

const follow = (asked) => ({ type: "follow", environmentId, asked });
const thread = (...asked) => ({ type: "thread", asked });
const cards = (...asked) => ({ type: "listed", source: "helpers", asked });
const resolved = (...pending) => ({ type: "resolved", thread: remote.thread, pending });
const viewed = { type: "viewed", tab: { environmentId, remote } };
/** What Browser's record says. `returned` names the request that the last hand-back answered. */
const holder = (controller, generation, hidden = false, { tab = TAB, returned = null } = {}) => ({
  type: "holder",
  tab,
  holder: { canOperate: true, controller, generation, private: hidden, returned },
});
const agent = (generation, record) => holder("agent", generation, false, record);
const you = (generation, hidden, record) => holder("you", generation, hidden, record);
/** The same from a Browser that does not note any request. */
const older = (controller, generation, hidden = false) => ({
  type: "holder",
  tab: TAB,
  holder: { canOperate: true, controller, generation, private: hidden },
});
const closed = { type: "holder", tab: TAB, holder: null };
const leave = (visit) => ({ type: "leave", tab: TAB, visit });
const take = (request, epoch, hidden = false) => ({
  type: "take",
  tab: TAB,
  shown: { request, epoch },
  private: hidden,
});
const release = (request, epoch) => ({ type: "release", tab: TAB, shown: { request, epoch } });
const settled = (operation, ok = true) => ({ type: "settled", tab: TAB, operation, ok });
const replied = (operation, changed, more) => ({
  type: "replied",
  tab: TAB,
  operation,
  result: changed === null ? null : { changed, ...more },
});
const reopen = (request) => ({
  type: "reopen",
  tab: { environmentId, remote },
  shown: { request },
});
const opened = (operation) => ({ type: "reopened", tab: TAB, operation, remote: reopened });
/** The whole of an undisturbed hand-back. */
const handBack = (request, epoch, operation) => [
  release(request, epoch),
  settled(operation),
  replied(operation, true),
];

const taking = [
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
    events: [follow(B), viewed, agent(4), you(5, true), agent(6), replied(1, false), agent(7)],
    does: ["take private 4"],
  },
  {
    name: "following it again is a new choice",
    events: [follow(B), viewed, agent(4), replied(1, true), agent(6), follow(B)],
    does: ["take private 4", "take private 6"],
  },
  {
    name: "a take whose reply got lost is not repeated",
    events: [follow(B), viewed, agent(4), replied(1, null), agent(5)],
    does: ["take private 4"],
  },
  {
    name: "a card's request stays followed when the thread itself names it",
    events: [follow(onCard(card("c1", "B", true))), thread(B), viewed, agent(4)],
    does: ["take private 4"],
    shows: { request: "B", pending: "private" },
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
    events: [follow({ ...B, page: pageOf(true, { ...remote, tab: "" }) }), viewed, you(4)],
    does: [],
    shows: { request: null, mine: true },
  },
];

const replacing = [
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
      agent(6, { returned: "B" }),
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
      agent(6, { returned: "A" }),
      you(7, false, { returned: "A" }),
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

const handing = [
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
      agent(6, { returned: "A" }),
      take(null, 6),
      replied(2, true),
      ...handBack(null, 7, 3),
    ],
    does: ["settle", "release 5 for A", "take 6", "settle", "release 7"],
    shows: { request: null },
  },
  {
    name: "a lost reply counts as worked once Browser names the request",
    events: [
      follow(B),
      viewed,
      you(5, true),
      release("B", 5),
      settled(1),
      agent(6, { returned: "B" }),
      replied(1, null),
    ],
    does: ["settle", "release 5 for B"],
    shows: { request: null, answered: "B", pending: null },
    answers: { B: "answered" },
  },
  {
    name: "also when the person has already read that nobody could tell",
    events: [
      follow(B),
      viewed,
      you(5, true),
      release("B", 5),
      settled(1),
      replied(1, null),
      agent(6, { returned: "B" }),
      thread(B),
    ],
    does: ["settle", "release 5 for B", "unknown"],
    shows: { request: null, answered: null },
    answers: { B: "answered" },
  },
  {
    name: "a request that another device handed back is over here too",
    events: [
      follow(B),
      viewed,
      holder("another-viewer", 5, true),
      agent(6, { returned: "B" }),
      thread(B),
      follow(B),
    ],
    does: [],
    shows: { request: null, answered: null },
    answers: { B: "answered" },
  },
  {
    name: "Browser's note about an earlier request says nothing about the next one",
    events: [viewed, agent(6, { returned: "A" }), follow(B)],
    does: ["take private 6"],
    shows: { request: "B" },
    answers: { A: "answered", B: null },
  },
  {
    name: "a new request for the same page shows at once",
    events: [follow(A), viewed, you(5), ...handBack("A", 5, 1), thread(B), take(null, 6)],
    does: ["settle", "release 5 for A", "take private 6"],
    shows: { request: "B" },
  },
  {
    name: "a silent host leaves nothing to confirm, because Browser keeps the note",
    events: [
      follow(A),
      viewed,
      you(5),
      ...handBack("A", 5, 1),
      agent(6, { returned: "A" }),
      closed,
      viewed,
      agent(6, { returned: "A" }),
    ],
    does: ["settle", "release 5 for A"],
    answers: { A: "answered" },
  },
  {
    name: "nothing says that the page is back while the phone has it again",
    events: [
      follow(A),
      viewed,
      you(5),
      ...handBack("A", 5, 1),
      take(null, 6, true),
      replied(2, true),
    ],
    does: ["settle", "release 5 for A", "take private 6"],
    shows: { mine: true, answered: null },
    answers: { A: "changed" },
  },
  {
    name: "an older Browser leaves the ready answer to the person",
    events: [follow(B), viewed, older("you", 5, true), ...handBack("B", 5, 1), older("agent", 6)],
    does: ["settle", "release 5 for B"],
    shows: { answered: "B" },
    answers: { B: "confirm" },
  },
  {
    name: "but not once another device had the page",
    events: [
      follow(B),
      viewed,
      older("you", 5, true),
      ...handBack("B", 5, 1),
      older("another-viewer", 7),
      older("agent", 8),
    ],
    does: ["settle", "release 5 for B"],
    answers: { B: "changed" },
  },
  {
    name: "nor after somebody has answered",
    events: [follow(B), viewed, older("you", 5, true), ...handBack("B", 5, 1), resolved()],
    does: ["settle", "release 5 for B"],
    shows: { answered: null },
    answers: { B: null },
  },
  {
    name: "a card of an older Tet home leaves it to the person too",
    events: [
      follow(onCard(card("c1", undefined))),
      viewed,
      you(5),
      ...handBack("card:c1", 5, 1),
      agent(6),
    ],
    does: ["settle", "release 5"],
    answers: { "card:c1": "confirm" },
  },
];

const reopening = [
  {
    name: "a page opened again goes on with its request",
    events: [follow(B), leave(0), reopen("B"), opened(1), agent(1, { tab: AGAIN })],
    does: ["reopen", "take private 1 again"],
    tab: AGAIN,
    shows: { request: "B" },
  },
  {
    name: "after the person left, it takes nothing",
    events: [follow(B), reopen("B"), leave(1), opened(1), agent(1, { tab: AGAIN })],
    does: ["reopen"],
    tab: AGAIN,
    shows: { request: "B", mine: false },
  },
  {
    name: "after control was taken once, another time is the person's own choice",
    events: [
      follow(B),
      viewed,
      agent(4),
      replied(1, true),
      closed,
      reopen("B"),
      opened(2),
      agent(1, { tab: AGAIN }),
    ],
    does: ["take private 4", "reopen"],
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
      agent(1, { tab: AGAIN }),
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

export const CASES = { taking, replacing, handing, reopening };

/** Effects as short words. The outline and the look at Browser follow from these. */
const words = (effect) => {
  switch (effect.type) {
    case "settle":
    case "reopen":
      return [effect.type];
    case "problem":
      return [effect.problem];
    case "change": {
      const { take: takes, private: hidden, epoch, request } = effect.change;
      const where = effect.tab === AGAIN ? " again" : "";
      return takes
        ? [`take${hidden ? " private" : ""} ${epoch}${where}`]
        : [`release ${epoch}${request ? ` for ${request}` : ""}`];
    }
    default:
      return [];
  }
};

export function play({ events, tab = TAB, answers = {} }) {
  let state = NO_PAGES;
  const does = [];
  for (const event of events) {
    const next = step(state, event);
    state = next.state;
    does.push(...next.effects.flatMap(words));
  }
  const view = viewOf(state, tab);
  return {
    does,
    shows: { ...view, request: view.request?.id ?? null },
    answers: Object.fromEntries(Object.keys(answers).map((id) => [id, returnedPage(state, id)])),
  };
}
