import type { PreviewStreamControl } from "@t3tools/client-runtime/preview/server-browser-stream";
import type { EnvironmentId, PageRequest, RemoteBrowserDescriptor } from "@t3tools/contracts";

import type { PageChange, PageChangeResult } from "./connect/browser-page.d.mts";

/** A page request as its thread or one of Tet's cards names it. */
export interface Asked {
  /** Seszat's request ID. */
  readonly id: string;
  /** When Seszat made it, in epoch milliseconds. A newer one for the same tab replaces it. */
  readonly at: number;
  readonly page: PageRequest;
  readonly instruction: string;
}

interface Request extends Asked {
  /** The thread itself has named it, which knows best on which tab it waits. */
  readonly own: boolean;
  /** Nobody is on the way to the page: the person did not follow the request, or left since. */
  readonly left: boolean;
  /** Control was taken for it once. Another time is the person's own choice. */
  readonly taken: boolean;
}

/** Who has the page, in the control period that `generation` names. */
export interface PageHolder {
  readonly canOperate: boolean;
  readonly controller: "agent" | "you" | "another-viewer" | "unclaimed";
  readonly generation: number;
  readonly private?: boolean | undefined;
  readonly personal?: PreviewStreamControl["personal"];
  /** The request that the last hand-back answered, or null. Missing from an older Browser. */
  readonly returned?: string | null | undefined;
}

export interface TabRef {
  readonly environmentId: EnvironmentId;
  readonly remote: RemoteBrowserDescriptor;
}

/** The one thing under way on a tab. Only Browser's reply or its record ends it. */
type Operation = { readonly id: number; readonly request: string | null } & (
  | {
      readonly kind: "take";
      readonly epoch: number;
      readonly private: boolean;
      /** It followed from the state, so a refusal is a reason to ask again. */
      readonly auto: boolean;
    }
  | {
      readonly kind: "release";
      readonly epoch: number;
      readonly sent: boolean;
      /** The view went away before the reply. */
      readonly closed?: boolean;
    }
  /** Rules out a hand-back whose reply got lost. */
  | { readonly kind: "fence"; readonly epoch: number; readonly private: boolean }
  | { readonly kind: "reopen" }
);

interface Tab extends TabRef {
  readonly holder: PageHolder | null;
  /** False while no view hears from Browser. `holder` is then the last thing known. */
  readonly live: boolean;
  /** The request whose instruction is on screen. The next hand-back answers this one. */
  readonly request: string | null;
  /** Counts the choices to come here, so that an earlier view cannot end a later one. */
  readonly visit: number;
  /** The person chose private sign-in although the request does not ask for it. */
  readonly hidden: boolean;
  /** A period that was over before the request could take it. */
  readonly missed: number | null;
  /** Whether the field is on the page, once Browser has looked. */
  readonly found: boolean | null;
  /** The period in which it was asked for the field. */
  readonly sought: number | null;
  /** The period that the open view itself has reported. A reply can be ahead of it. */
  readonly granted: number | null;
  readonly operation: Operation | null;
  /** A hand-back whose reply got lost, in the period in which it can still arrive. */
  readonly lost: {
    readonly epoch: number;
    /** This view has already tried to rule it out, so only the next one tries again. */
    readonly tried: boolean;
    readonly told: boolean;
  } | null;
  /** This app's own confirmed hand-back for a request, and the period it began. */
  readonly back: { readonly request: string; readonly generation: number } | null;
  /** Opening it again did not work. */
  readonly failed: boolean;
}

export interface PagesState {
  readonly tabs: ReadonlyMap<string, Tab>;
  /** What is known about each request that is not over. `requestOf` says whether it waits. */
  readonly requests: ReadonlyMap<string, Request>;
  /** Ended by their thread, handed back or replaced. That is final, whenever it is heard. */
  readonly over: ReadonlySet<string>;
  /** The newest request of each tab ever seen. Everything older is over by definition. */
  readonly newest: ReadonlyMap<string, { readonly at: number; readonly id: string }>;
  /** The tab that Browser opened in place of a lost one. */
  readonly moved: ReadonlyMap<string, RemoteBrowserDescriptor>;
  /** What each of Tet's lists names now. */
  readonly listed: ReadonlyMap<string, ReadonlySet<string>>;
  readonly operations: number;
}

export const NO_PAGES: PagesState;

/** What was on screen when the person decided. If it has changed since, nothing happens. */
export interface Shown {
  readonly request: string | null;
  readonly epoch: number | null;
}

export type PagesEvent =
  /** The person chose to go to the page of a request. */
  | {
      readonly type: "follow";
      readonly environmentId: EnvironmentId;
      readonly asked: Asked;
      /** Another document already had control for it, or chose private sign-in. */
      readonly taken?: boolean;
      readonly private?: boolean;
    }
  /** A view of the tab opened, which has not heard from Browser yet. */
  | { readonly type: "viewed"; readonly tab: TabRef }
  /** The person left the tab they came to with this visit. */
  | { readonly type: "leave"; readonly tab: string; readonly visit: number }
  /** What Browser says about the tab, or null while no view is connected. */
  | { readonly type: "holder"; readonly tab: string; readonly holder: PageHolder | null }
  /** What Browser says about the tab to somebody who shows no view of it. */
  | { readonly type: "record"; readonly tab: TabRef; readonly holder: PageHolder }
  /** What a synchronized thread asks, with the time of each request. */
  | { readonly type: "thread"; readonly asked: ReadonlyArray<Asked> }
  /**
   * Requests that a thread itself says do not wait any more, which is final. One that it does not
   * name at all can be too new for it, so that is no reason.
   */
  | { readonly type: "ended"; readonly requests: ReadonlyArray<string> }
  /**
   * The whole of one of Tet's lists. It can be behind the thread, and it can leave out a request
   * that still waits, for example one of a hidden Space.
   */
  | { readonly type: "listed"; readonly source: string; readonly asked: ReadonlyArray<Asked> }
  | {
      readonly type: "take";
      readonly tab: string;
      readonly shown: Shown;
      readonly private: boolean;
    }
  | { readonly type: "release"; readonly tab: string; readonly shown: Shown }
  | { readonly type: "reopen"; readonly tab: TabRef; readonly shown: Pick<Shown, "request"> }
  /** The page opens anew in the same tab, so its field has to be found again. */
  | { readonly type: "reload"; readonly tab: string }
  | {
      readonly type: "revealed";
      readonly tab: string;
      readonly field: string;
      readonly found: boolean;
    }
  /** Whether everything the person did in the page had arrived before the hand-back. */
  | {
      readonly type: "settled";
      readonly tab: string;
      readonly operation: number;
      readonly ok: boolean;
    }
  /** Browser's reply to one change of control, or null when nobody can tell. */
  | {
      readonly type: "replied";
      readonly tab: string;
      readonly operation: number;
      readonly result: PageChangeResult | null;
    }
  | {
      readonly type: "reopened";
      readonly tab: string;
      readonly operation: number;
      readonly remote: RemoteBrowserDescriptor | null;
    };

/** What a person has to know about a page that did not go back as they asked. */
export type PageProblem =
  /** Their last input did not arrive. */
  | "unsent"
  /** Its control changed first. */
  | "not-released"
  /** Browser left the page with the person, for example during an update. */
  | "kept"
  /** Nobody could tell whether the page went back. */
  | "unknown";

export type PagesEffect =
  | { readonly type: "settle"; readonly tab: string; readonly operation: number }
  | {
      readonly type: "change";
      readonly tab: string;
      readonly operation: number;
      readonly change: PageChange;
      /** Rules out an earlier hand-back, so it is not the person who takes the page. */
      readonly fence?: true;
    }
  | { readonly type: "reopen"; readonly tab: string; readonly operation: number }
  | { readonly type: "reveal"; readonly tab: string; readonly field: string }
  | { readonly type: "problem"; readonly tab: string; readonly problem: PageProblem }
  /** The host looks at Browser at once instead of within seconds. */
  | { readonly type: "check"; readonly tab: string };

/** The name of a tab, or null for one that an incomplete message does not identify. */
export function tabKey(remote: RemoteBrowserDescriptor | undefined): string | null;

/** The tab that took the place of this one, or this one. */
export function placeOf(
  state: Pick<PagesState, "moved">,
  remote: RemoteBrowserDescriptor,
): RemoteBrowserDescriptor;

/** Whether the request was handed back, replaced or withdrawn, whatever still names it. */
export function isOver(state: PagesState, asked: Asked): boolean;

/** The request with this ID while it waits, on the tab where it waits now. */
export function requestOf(
  state: Pick<PagesState, "requests" | "listed">,
  id: string,
): Asked | undefined;

export function step(
  state: PagesState,
  event: PagesEvent,
): { readonly state: PagesState; readonly effects: ReadonlyArray<PagesEffect> };

/** What a view shows about its tab. */
export interface PageView {
  readonly holder: PageHolder | null;
  readonly live: boolean;
  readonly pending: "take" | "private" | "release" | null;
  /** The person can work on the page in the mode they asked for. */
  readonly mine: boolean;
  /** This device has the page, but agents see it although it was meant to be private. */
  readonly exposed: boolean;
  /** The field that the agent asked about is not on the page any more. */
  readonly missing: boolean;
  readonly request: Asked | null;
  /** The mode in which the request wants the page. */
  readonly private: boolean;
  /** The request that this app handed the page back for, until the page changes hands again. */
  readonly answered: string | null;
  readonly visit: number;
  /** The tab that took the place of this one, or how opening it again goes. */
  readonly again: RemoteBrowserDescriptor | "opening" | "failed" | null;
  /** Goes back with every action, see `Shown`. */
  readonly shown: Shown;
}

export function viewOf(state: PagesState, key: string | null): PageView;

/** What is left of a request whose page went back. */
export type ReturnedPage =
  /** Browser keeps a note of it, so the host answers as soon as it can. */
  | "answered"
  /** An older Browser does not, so the person can. The page is still where it went. */
  | "confirm"
  /** Somebody has had the page since, so nothing can be said about it. */
  | "changed";

export function returnedPage(
  state: PagesState,
  request: string | null | undefined,
): ReturnedPage | null;

/** A request as its own thread names it. */
export function askedInThread(
  id: string,
  createdAt: string,
  page: PageRequest,
  instruction: string,
): Asked;

/** The same from one of Tet's cards, or null from an older home, which leads nobody to a page. */
export function askedOnCard(
  card: {
    readonly requestId?: string | undefined;
    /** When Seszat made the request, in ISO form. */
    readonly requestedAt?: string | undefined;
  },
  page: PageRequest,
  instruction: string,
): Asked | null;

/**
 * A page request whose page an older host left out. Nothing was handed back, so the ready answer
 * that says so must not be offered.
 */
export function lostItsPage(request: {
  readonly id: string;
  readonly page?: unknown;
  readonly questions: ReadonlyArray<unknown>;
}): boolean;

/** What the agent asks, in its own words. */
export function instructionOf(questions: ReadonlyArray<unknown>): string;
