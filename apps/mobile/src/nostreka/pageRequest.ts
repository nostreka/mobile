// SPDX-License-Identifier: MPL-2.0
// An agent needs a person on a page. The view that shows the tab takes control once, in the mode
// asked for, finds the field and hands the page back. Adapted from
// nostreka/nostreka@95b653da1a00125714fac945e5242f211304ae7f (client/view/page-request.js).
import type { PageRequest, RemoteBrowserDescriptor } from "@t3tools/contracts";

import type { PageChange, PageChangeResult } from "./connect/browser-page.d.mts";

/** The request that a page belongs to. */
export interface AskedRequest {
  /** Remembers that its page went back. */
  readonly key: string;
  /** Seszat's own ID, which Browser passes on. The card of an older Tet home does not have it. */
  readonly requestId?: string;
}

/** A request as its own thread names it. */
export const askedInThread = (requestId: string): AskedRequest => ({ key: requestId, requestId });

/** A request as Tet's card for a helper names it. The `id` there is the card's, unknown to Seszat. */
export const askedOnCard = (card: {
  readonly id: string;
  readonly requestId?: string;
}): AskedRequest => (card.requestId ? askedInThread(card.requestId) : { key: card.id });

/** A request with the page that an agent needs the person on. */
export interface WaitingPage {
  readonly page: PageRequest;
  readonly instruction: string;
  /** Browser keeps it with the page that goes back, and the host answers it for the person. */
  readonly request: AskedRequest;
}

/** A request that the person followed to its page. */
export interface PageHelp extends WaitingPage {
  readonly id: string;
}

/**
 * A page request whose page an older host left out. Nothing was handed back, so the ready answer
 * that says so must not be offered.
 */
export const lostItsPage = (request: {
  readonly id: string;
  readonly page?: unknown;
  readonly questions: ReadonlyArray<unknown>;
}) =>
  !request.page &&
  (request.id.startsWith("page:") ||
    request.questions.some(
      (question) => (question as { readonly id?: unknown }).id === "takeover",
    ));

// Only this process knows what the person followed. A route that comes back after a restart finds
// nothing here, so it shows the page without taking control.
const launch = Date.now().toString(36);
let follows = 0;
const followed = new Map<string, PageHelp>();
const MAX_FOLLOWED = 8;

/** The person chose to go to the page. The screen finds the request by its ID in the route. */
export function follow(page: PageRequest, instruction: string, request: AskedRequest) {
  const help: PageHelp = { id: `${launch}-${++follows}`, page, instruction, request };
  followed.set(help.id, help);
  for (const id of followed.keys()) {
    if (followed.size <= MAX_FOLLOWED) break;
    followed.delete(id);
  }
  return help;
}

export const followedHelp = (id: string | undefined) => (id ? followed.get(id) : undefined);

/** Browser gives the fields of an expired tab to the new one, under the same IDs. */
export const reopenedHelp = (help: PageHelp, remoteBrowser: RemoteBrowserDescriptor) =>
  follow({ ...help.page, tabId: remoteBrowser.tab, remoteBrowser }, help.instruction, help.request);

/** What is left of a request whose page this phone handed back. */
export type ReturnedPage =
  /** The host answers it within seconds. */
  | "answered"
  /** The host cannot hear of it from an older Browser or Tet home, so the person confirms it. */
  | "confirm";

// The host's answer takes a moment. If none comes, the person can give it. The page is back already,
// so nobody is led there for the same request again.
const ANSWER_MS = 60_000;
let returned: ReadonlyMap<string, ReturnedPage> = new Map();
const returnedListeners = new Set<() => void>();
export const returnedPages = {
  subscribe(listener: () => void) {
    returnedListeners.add(listener);
    return () => void returnedListeners.delete(listener);
  },
  get: ({ key }: AskedRequest) => returned.get(key),
  all: () => returned,
};
function setReturned(key: string, state: ReturnedPage) {
  returned = new Map(returned).set(key, state);
  for (const listener of returnedListeners) listener();
}
function handedBack({ key }: AskedRequest, passedOn: boolean) {
  setReturned(key, passedOn ? "answered" : "confirm");
  if (passedOn) setTimeout(() => setReturned(key, "confirm"), ANSWER_MS);
}

const IDENTITY = ["browser", "worker", "peer", "thread", "tab"] as const;
export const isSameTab = (
  left: RemoteBrowserDescriptor | undefined,
  right: RemoteBrowserDescriptor | undefined,
) => !!left?.tab && !!right && IDENTITY.every((key) => left[key] === right[key]);

interface AskedQuestion {
  readonly id: string;
  readonly page?: PageRequest | undefined;
  readonly questions: ReadonlyArray<unknown>;
}
const waitingOn = ({ page, questions }: AskedQuestion, request: AskedRequest) => {
  const [first] = questions as ReadonlyArray<{ readonly question?: string } | undefined>;
  return page && { page, instruction: first?.question ?? "", request };
};

/** The request that waits for a tab, however the person came there. */
export function waitingPage(
  remote: RemoteBrowserDescriptor | undefined,
  /** What the tab's thread asks, or null while the thread itself is not known here. */
  inThread: ReadonlyArray<AskedQuestion> | null,
  /** What Tet's cards say. They can be behind the thread. */
  onCards: ReadonlyArray<AskedQuestion & { readonly requestId?: string }>,
): WaitingPage | undefined {
  const asked = inThread
    ? inThread.map((question) => waitingOn(question, askedInThread(question.id)))
    : onCards.map((card) => waitingOn(card, askedOnCard(card)));
  return asked.find(
    (item) => item && isSameTab(item.page.remoteBrowser, remote) && !returned.has(item.request.key),
  );
}

// An older Tet home does not say Seszat's ID, so the same request can come under two names.
const isSameRequest = (left: WaitingPage, right: WaitingPage) =>
  left.request.key === right.request.key ||
  (!(left.request.requestId && right.request.requestId) && left.instruction === right.instruction);

// A view unmounts whenever the app leaves the screen. What a request did must outlive that, or
// coming back would take control from an agent that has it again.
type Step = "control" | "arrived" | "field" | "over";
interface HelpState {
  readonly steps: Set<Step>;
  private?: boolean;
  left?: boolean;
  /** A control period that was over before the request could take it. */
  missed?: number;
}
const states = new WeakMap<PageHelp, HelpState>();
function stateOf(help: PageHelp) {
  let state = states.get(help);
  if (!state) states.set(help, (state = { steps: new Set() }));
  return state;
}
const did = (help: PageHelp, step: Step) => stateOf(help).steps.has(step);
function once(help: PageHelp, step: Step) {
  if (did(help, step)) return false;
  stateOf(help).steps.add(step);
  return true;
}

/** The page went back for this request, or a newer one took its place. It is never followed again. */
export const isOver = (help: PageHelp) => did(help, "over") || returned.has(help.request.key);

/** Whether the person works on the page in private: as asked, or because they chose to. */
export const isPrivateHelp = (help: PageHelp) => help.page.private || !!stateOf(help).private;

/** Closing the page ends the way to it, so a late event must not take control any more. */
export function leaveHelp(help: PageHelp) {
  stateOf(help).left = true;
  once(help, "control");
}

const ABSENCE_MS = 10_000;
/** So does a longer absence, but not a glance at another app. */
export function returnToHelp(help: PageHelp, awayMs: number) {
  if (awayMs > ABSENCE_MS) leaveHelp(help);
}

/** Who has the page, in the control period that `generation` names. */
export interface PageHolder {
  readonly canOperate: boolean;
  readonly controller: "agent" | "you" | "another-viewer" | "unclaimed";
  readonly generation: number;
  readonly private?: boolean;
}

export interface PageControlState {
  readonly holder: PageHolder | null;
  readonly pending: "take" | "private" | "release" | null;
  /** The person can work on the page in the mode they asked for. */
  readonly mine: boolean;
  /** This device has the page, but agents see it although it was meant to be private. */
  readonly exposed: boolean;
  /** The field that the agent asked about is not on the page any more. */
  readonly missing: boolean;
  /** The request whose instruction is on screen. The next hand-back answers this one. */
  readonly help: PageHelp | null;
  /** The request that the last hand-back answered. */
  readonly answered: AskedRequest | null;
}

export const NO_PAGE_CONTROL: PageControlState = {
  holder: null,
  pending: null,
  mine: false,
  exposed: false,
  missing: false,
  help: null,
  answered: null,
};

/** What a person has to know about a page that did not change hands as they asked. */
export type PageControlProblem =
  /** Their last input did not arrive, so the page was not handed back. */
  | "unsent"
  /** The page changed or changed hands first, so it was not handed back. */
  | "not-released"
  /** Browser left the page with the person, for example during an update. */
  | "kept"
  /** Nobody could tell whether the page went back. */
  | "unknown";

interface PageControlOptions {
  readonly help?: PageHelp | undefined;
  /** Resolves with what Browser says. Rejects when nobody can tell. */
  readonly change: (change: PageChange) => Promise<PageChangeResult>;
  /** Whether everything the person did in the page has arrived. */
  readonly settle: () => Promise<boolean>;
  readonly reveal: (field: string) => void;
  /** The page of a request is back. The view can be gone by now. */
  readonly onHandedBack: () => void;
  /** Whether this Browser tells the host which request a page that goes back answers. */
  readonly passesOn: () => boolean;
  readonly onState: (state: PageControlState) => void;
  readonly onProblem: (problem: PageControlProblem) => void;
}

/**
 * Decides when a view takes a page of the owner's Browser and hands it back. Each change is bound
 * to the control period on screen when the person asked, and a hand-back finishes without the view.
 */
export class PageControl {
  readonly #options: PageControlOptions;
  #state: PageControlState;
  #waiting: WaitingPage | undefined;
  // The period that a pending change is bound to.
  #since: number | undefined;
  // Ends the wait for a hand-back that the page itself shows.
  #released: (() => void) | undefined;

  constructor(options: PageControlOptions) {
    this.#options = options;
    const { help } = options;
    const over = !!help && isOver(help);
    this.#state = {
      ...NO_PAGE_CONTROL,
      help: help && !over ? help : null,
      answered: help && over ? help.request : null,
    };
  }

  get state() {
    return this.#state;
  }

  #update(next: Partial<PageControlState>) {
    this.#state = { ...this.#state, ...next };
    this.#options.onState(this.#state);
  }

  /** The request that waits for this tab by now, if any. */
  waiting(next: WaitingPage | undefined) {
    this.#waiting = next;
    this.show(this.#state.holder);
  }

  // A tab that nobody holds here stays passive. The person who has it, or takes it, helps with what
  // waits there, and a newer request takes the place of the one on screen before they can answer it.
  #follow(taking: boolean) {
    const { help, holder, pending } = this.#state;
    const next = this.#waiting;
    if (!next || pending === "release" || returned.has(next.request.key)) return;
    if (help ? isSameRequest(help, next) : !taking && holder?.controller !== "you") return;
    if (help) once(help, "over");
    const { page, instruction, request } = next;
    const newer = follow(page, instruction, request);
    // The person did not choose to take the page for this one yet.
    once(newer, "control");
    this.#update({ help: newer, missing: false, answered: null });
  }

  /** What the page shows about its holder, or null while it is not connected. */
  show(holder: PageHolder | null) {
    this.#state = { ...this.#state, holder };
    this.#follow(false);
    const { help } = this.#state;
    const yours = holder?.controller === "you" && holder.canOperate;
    // Private is the stricter mode, so it does for any request.
    const exposed = !!help && yours && holder.private === false && isPrivateHelp(help);
    const mine = yours && !exposed;
    let { pending } = this.#state;
    // Only this device could hand back the period it held, so the next one says that it did.
    if (holder?.controller === "agent" && holder.generation === (this.#since ?? NaN) + 1)
      this.#released?.();
    if (holder && holder.generation !== this.#since) pending = null;
    this.#update({ mine, exposed, pending });
    if (help && mine) once(help, "arrived");
    if (!holder || pending || !help) return;
    if (mine && help.page.field && !did(help, "field")) this.#options.reveal(help.page.field);
    if (holder.generation !== stateOf(help).missed && this.#takesControl(help, holder, mine))
      // Following a request asked for the page, not for the period that was on screen.
      void this.#take(isPrivateHelp(help), (epoch) => {
        const state = stateOf(help);
        state.missed = epoch;
        // Another view of the same request can have had the page since.
        if (!state.left && !did(help, "arrived")) state.steps.delete("control");
      });
  }

  // Following a request asks for the page once. Whatever happens to it later is the person's own
  // choice, as is taking it from another device.
  #takesControl(help: PageHelp, holder: PageHolder, mine: boolean) {
    const theirs = holder.controller === "another-viewer";
    if (!theirs && !mine && !holder.canOperate) return false;
    return once(help, "control") && !theirs && !mine;
  }

  /** Taking a page that has a waiting request follows it, in private if it asks for that. */
  take(hidden: boolean) {
    this.#follow(true);
    const { help } = this.#state;
    if (help && hidden) stateOf(help).private = true;
    return this.#take(help ? isPrivateHelp(help) : hidden);
  }

  async #take(hidden: boolean, refused?: (epoch: number) => void) {
    const { holder, pending } = this.#state;
    if (!holder || pending) return;
    const epoch = holder.generation;
    this.#since = epoch;
    this.#update({ pending: hidden ? "private" : "take" });
    const changed = await this.#options.change({ take: true, private: hidden, epoch }).then(
      (result) => result.changed,
      // The connection is gone. The next one shows who has the page.
      () => null,
    );
    // Somebody else changed who has the page first.
    if (changed === false) refused?.(epoch);
    this.#end(epoch, changed === true);
  }

  // The view hears of a change a moment after Browser confirmed it. Until then it stays pending.
  #end(epoch: number, changed: boolean) {
    if (this.#since !== epoch || (changed && this.#state.holder?.generation === epoch)) return;
    this.#since = undefined;
    this.show(this.#state.holder);
  }

  /** Hands back the period that was on screen when the person decided to. */
  async release(epoch: number) {
    const { holder, pending, help } = this.#state;
    if (holder?.generation !== epoch || pending) return;
    const { change, settle, passesOn, onHandedBack, onProblem } = this.#options;
    const requestId = help?.request.requestId;
    this.#since = epoch;
    this.#update({ pending: "release" });
    // Browser drops what still waits when a page changes hands, and an agent must find in it what
    // the person typed. Without a yes nothing is released, now or later.
    let problem: PageControlProblem | null = (await settle()) ? null : "unsent";
    if (!problem) {
      try {
        const shown = new Promise<PageChangeResult>((resolve) => {
          this.#released = () => resolve({ changed: true });
        });
        const { changed, unsent, kept } = await Promise.race([
          change({ take: false, epoch, ...(requestId && { request: requestId }) }),
          shown,
        ]);
        if (!changed) problem = unsent ? "unsent" : kept ? "kept" : "not-released";
      } catch {
        problem = "unknown";
      }
      this.#released = undefined;
    }
    if (problem) onProblem(problem);
    else if (help) {
      once(help, "over");
      handedBack(help.request, !!requestId && passesOn());
      this.#update({ help: null, missing: false, answered: help.request });
      onHandedBack();
    }
    this.#end(epoch, !problem);
  }

  /** The page opens anew, so its field has to be found again. */
  reopening() {
    const { help } = this.#state;
    if (help) stateOf(help).steps.delete("field");
  }

  revealed(field: string, found: boolean) {
    const { help } = this.#state;
    if (help?.page.field !== field) return;
    once(help, "field");
    this.#update({ missing: !found });
  }
}

/** The viewer answers within 20 seconds, so a longer silence means that it is gone. */
const SETTLE_MS = 21_000;

/**
 * Asks the viewer whether everything the person did has arrived. Only its answer to the last
 * question counts, and a viewer that goes away first has not confirmed anything.
 */
export function createSettler(ask: (attempt: number) => void) {
  let attempt = 0;
  let stopped = false;
  let until = 0;
  let waiting: ((ok: boolean) => void) | null = null;
  const finish = (ok: boolean) => {
    const done = waiting;
    waiting = null;
    done?.(ok);
  };
  return {
    wait(): Promise<boolean> {
      finish(false);
      if (stopped) return Promise.resolve(false);
      return new Promise((resolve) => {
        const timer = setTimeout(() => finish(false), SETTLE_MS);
        waiting = (ok) => {
          clearTimeout(timer);
          resolve(ok);
        };
        until = Date.now() + SETTLE_MS;
        ask(++attempt);
      });
    },
    answer(id: number, ok: boolean) {
      // Timers stand still while the app is suspended, so an answer can come long after the end.
      if (id === attempt) finish(ok && Date.now() <= until);
    },
    stop() {
      stopped = true;
      finish(false);
    },
  };
}
