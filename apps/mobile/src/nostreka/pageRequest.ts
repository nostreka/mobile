// SPDX-License-Identifier: MPL-2.0
// An agent needs a person on a page. The view that shows the tab takes control once, in the mode
// asked for, finds the field and hands the page back. Adapted from
// nostreka/nostreka@b4cb0070d05a90e349abe001d159aa476ddc3c33 (client/view/page-request.js).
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

/** A request that the person followed to its page. */
export interface PageHelp {
  readonly id: string;
  readonly page: PageRequest;
  readonly instruction: string;
  /** Browser keeps it with the page that goes back, and the host answers it for the person. */
  readonly request: AskedRequest;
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

// The host's answer takes a moment. If none comes, the page is offered again.
const ANSWER_MS = 60_000;
let returned: ReadonlyMap<string, ReturnedPage> = new Map();
const returnedListeners = new Set<() => void>();
export const returnedPages = {
  subscribe(listener: () => void) {
    returnedListeners.add(listener);
    return () => void returnedListeners.delete(listener);
  },
  get: ({ key }: AskedRequest) => returned.get(key),
};
function setReturned(key: string, state: ReturnedPage | null) {
  const next = new Map(returned);
  if (state) next.set(key, state);
  else next.delete(key);
  returned = next;
  for (const listener of returnedListeners) listener();
}
function handedBack({ key }: AskedRequest, passedOn: boolean) {
  setReturned(key, passedOn ? "answered" : "confirm");
  if (passedOn) setTimeout(() => setReturned(key, null), ANSWER_MS);
}

const IDENTITY = ["browser", "worker", "peer", "thread", "tab"] as const;
export const isSameTab = (
  left: RemoteBrowserDescriptor | undefined,
  right: RemoteBrowserDescriptor | undefined,
) => !!left?.tab && !!right && IDENTITY.every((key) => left[key] === right[key]);

/**
 * The request that waits for a tab, if any. Handing the tab back answers it, also when the person
 * came from the list of tabs. A helper's own thread and its card on Tet name the same request.
 */
export function waitingPageRequest(
  remote: RemoteBrowserDescriptor | undefined,
  inThread: ReadonlyArray<{ readonly id: string; readonly page?: PageRequest | undefined }>,
  onCards: ReadonlyArray<{
    readonly id: string;
    readonly requestId?: string;
    readonly page?: PageRequest | undefined;
  }>,
): AskedRequest | undefined {
  return [
    ...inThread.map(({ id, page }) => ({ page, request: askedInThread(id) })),
    ...onCards.map((card) => ({ page: card.page, request: askedOnCard(card) })),
  ].find(
    ({ page, request }) => isSameTab(page?.remoteBrowser, remote) && !returnedPages.get(request),
  )?.request;
}

// A view unmounts whenever the app leaves the screen. What a request did must outlive that, or
// coming back would take control from an agent that has it again.
type Step = "control" | "field" | "back";
interface HelpState {
  readonly steps: Set<Step>;
  private?: boolean;
  left?: boolean;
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

/** The page went back for this request, so nothing about it is left to do. */
export const isHandedBack = (help: PageHelp) => did(help, "back");

/** Whether the person works on the page in private: as asked, until they choose otherwise. */
export const isPrivateHelp = (help: PageHelp) => stateOf(help).private ?? help.page.private;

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
  /** The request that the last hand-back answered. */
  readonly answered: AskedRequest | null;
}

export const NO_PAGE_CONTROL: PageControlState = {
  holder: null,
  pending: null,
  mine: false,
  exposed: false,
  missing: false,
  answered: null,
};

/** What a person has to know about a page that did not change hands as they asked. */
export type PageControlProblem =
  /** Their last input did not arrive, so the page was not handed back. */
  | "unsent"
  /** The page changed or changed hands first, so it was not handed back. */
  | "not-released"
  /** Nobody could tell whether the page went back. */
  | "unknown";

interface PageControlOptions {
  readonly help?: PageHelp | undefined;
  /** Resolves with what Browser says. Rejects when nobody can tell. */
  readonly change: (change: PageChange) => Promise<PageChangeResult>;
  /** Whether everything the person did in the page has arrived. */
  readonly settle: () => Promise<boolean>;
  readonly reveal: (field: string) => void;
  /** The request that waits for this page, also if the person did not come here through it. */
  readonly waitingRequest: () => AskedRequest | undefined;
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
  #state = NO_PAGE_CONTROL;
  // The period that a pending change is bound to, and one that was over before its change arrived.
  #since: number | undefined;
  #missed: number | undefined;
  // Ends the wait for a hand-back that the page itself shows.
  #released: (() => void) | undefined;

  constructor(options: PageControlOptions) {
    this.#options = options;
  }

  /** Once the page is back, the view treats it like any other tab. */
  get #help() {
    const { help } = this.#options;
    return help && !isHandedBack(help) ? help : undefined;
  }

  #update(next: Partial<PageControlState>) {
    this.#state = { ...this.#state, ...next };
    this.#options.onState(this.#state);
  }

  /** What the page shows about its holder, or null while it is not connected. */
  show(holder: PageHolder | null) {
    const help = this.#help;
    const yours = holder?.controller === "you" && holder.canOperate;
    // Private is the stricter mode, so it does for any request.
    const exposed = !!help && yours && holder.private === false && isPrivateHelp(help);
    const mine = yours && !exposed;
    let { pending } = this.#state;
    // Only this device could hand back the period it held, so the next one says that it did.
    if (holder?.controller === "agent" && holder.generation === (this.#since ?? NaN) + 1)
      this.#released?.();
    if (holder && holder.generation !== this.#since) pending = null;
    this.#update({ holder, mine, exposed, pending });
    if (!holder || pending || !help) return;
    if (mine && help.page.field && !did(help, "field")) this.#options.reveal(help.page.field);
    if (holder.generation !== this.#missed && this.#takesControl(help, holder, mine))
      // Following a request asked for the page, not for the period that was on screen.
      void this.#take(isPrivateHelp(help), () => {
        if (!stateOf(help).left) stateOf(help).steps.delete("control");
      });
  }

  // Following a request asks for the page once. Whatever happens to it later is the person's own
  // choice, as is taking it from another device.
  #takesControl(help: PageHelp, holder: PageHolder, mine: boolean) {
    const theirs = holder.controller === "another-viewer";
    if (!theirs && !mine && !holder.canOperate) return false;
    return once(help, "control") && !theirs && !mine;
  }

  take(hidden: boolean) {
    const help = this.#help;
    if (help) stateOf(help).private = hidden;
    return this.#take(hidden);
  }

  async #take(hidden: boolean, late?: () => void) {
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
    if (changed === false) {
      // Somebody else changed who has the page first.
      this.#missed = epoch;
      late?.();
    }
    this.#end(epoch, changed === true);
  }

  // The view hears of a change a moment after Browser confirmed it. Until then it stays pending.
  #end(epoch: number, changed: boolean) {
    if (this.#since !== epoch || (changed && this.#state.holder?.generation === epoch)) return;
    this.#since = undefined;
    this.show(this.#state.holder);
  }

  async release() {
    const { holder, pending } = this.#state;
    if (!holder || pending) return;
    const help = this.#help;
    const { change, settle, passesOn, waitingRequest, onHandedBack, onProblem } = this.#options;
    const request = help?.request ?? waitingRequest();
    const requestId = request?.requestId;
    const epoch = holder.generation;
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
        const { changed, unsent } = await Promise.race([
          change({ take: false, epoch, ...(requestId && { request: requestId }) }),
          shown,
        ]);
        if (!changed) problem = unsent ? "unsent" : "not-released";
      } catch {
        problem = "unknown";
      }
      this.#released = undefined;
    }
    if (problem) onProblem(problem);
    else if (request) {
      if (help) once(help, "back");
      handedBack(request, !!requestId && passesOn());
      this.#update({ answered: request });
      onHandedBack();
    }
    this.#end(epoch, !problem);
  }

  /** The page opens anew, so its field has to be found again. */
  reopening() {
    const help = this.#help;
    if (help) stateOf(help).steps.delete("field");
  }

  revealed(field: string, found: boolean) {
    const help = this.#help;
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
        ask(++attempt);
      });
    },
    answer(id: number, ok: boolean) {
      if (id === attempt) finish(ok);
    },
    stop() {
      stopped = true;
      finish(false);
    },
  };
}
