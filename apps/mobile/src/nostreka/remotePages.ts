import type { EnvironmentId, PageRequest, RemoteBrowserDescriptor } from "@t3tools/contracts";

import type { PageChange, PageChangeResult } from "./connect/browser-page.d.mts";

// What this phone knows and does about the tabs of the owner's Browser and the requests that lead
// a person to them. One state for the whole app: screens, WebViews and cards show it and send
// events, so none of them can bring back what is over. `step` is pure, remotePagesStore.ts acts.

/** A request as Seszat's thread, Tet's card or the person's own choice names it. */
export interface Asked {
  /** Seszat's request ID, or the ID of a card whose older Tet home does not say it. */
  readonly id: string;
  /** Whether `id` is Seszat's. Only then can a hand-back answer it. */
  readonly known: boolean;
  /** When it was made, in epoch milliseconds. Only the thread itself says that. */
  readonly at?: number | undefined;
  readonly page: PageRequest;
  readonly instruction: string;
}

interface Request extends Asked {
  /** Tabs that it has left. Nobody moves it back there. */
  readonly was: ReadonlyArray<string>;
}

/** Who has the page, in the control period that `generation` names. */
export interface PageHolder {
  readonly canOperate: boolean;
  readonly controller: "agent" | "you" | "another-viewer" | "unclaimed";
  readonly generation: number;
  readonly private?: boolean | undefined;
}

export interface TabRef {
  readonly environmentId: EnvironmentId;
  readonly remote: RemoteBrowserDescriptor;
}

/** The one thing under way on a tab. Only the reply to this very operation ends it. */
type Operation = {
  readonly id: number;
  readonly request: string | null;
  /** The person has left since, so its end takes and opens nothing any more. */
  readonly left: boolean;
} & (
  | {
      readonly kind: "take";
      readonly epoch: number;
      readonly private: boolean;
      readonly auto: boolean;
    }
  | { readonly kind: "release"; readonly epoch: number; readonly sent: boolean }
  | { readonly kind: "reopen" }
);

interface Tab extends TabRef {
  readonly holder: PageHolder | null;
  /** False while no view hears from Browser. `holder` is then the last thing known. */
  readonly live: boolean;
  /** The request whose instruction is on screen. The next hand-back answers this one. */
  readonly request: string | null;
  /** The person followed the request here and does not have the page yet. */
  readonly way: boolean;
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
  readonly operation: Operation | null;
  /** The period that this phone's own confirmed hand-back began. */
  readonly back: number | null;
  /** The request that the last hand-back answered. */
  readonly answered: string | null;
  /** The tab that took the place of this one, or how opening it again went. */
  readonly again: RemoteBrowserDescriptor | "failed" | null;
}

interface Returned {
  readonly tab: string;
  readonly thread: string;
  /** Browser tells the host, which answers within seconds. */
  readonly passedOn: boolean;
  readonly late: boolean;
  readonly done: boolean;
}

export interface PagesState {
  readonly tabs: ReadonlyMap<string, Tab>;
  /** Requests that still wait, as far as anybody knows. */
  readonly requests: ReadonlyMap<string, Request>;
  /** Handed back, replaced or gone. Whatever an older snapshot says, they stay over. */
  readonly over: ReadonlySet<string>;
  readonly returned: ReadonlyMap<string, Returned>;
  /** When the newest request of each tab was made. Seszat withdraws the one before it. */
  readonly newest: ReadonlyMap<string, number>;
  /** What each of Tet's lists named last. */
  readonly listed: ReadonlyMap<string, ReadonlySet<string>>;
  readonly operations: number;
}

export const NO_PAGES: PagesState = {
  tabs: new Map(),
  requests: new Map(),
  over: new Set(),
  returned: new Map(),
  newest: new Map(),
  listed: new Map(),
  operations: 0,
};

/** What was on screen when the person decided. If it has changed since, nothing happens. */
export interface Shown {
  readonly request: string | null;
  readonly epoch: number | null;
}

export type PagesEvent =
  /** The person chose to go to the page of a request. */
  | { readonly type: "follow"; readonly environmentId: EnvironmentId; readonly asked: Asked }
  /** A view of the tab opened, which has not heard from Browser yet. */
  | { readonly type: "viewed"; readonly tab: TabRef }
  /** The person left the tab they came to with this visit. */
  | { readonly type: "leave"; readonly tab: string; readonly visit: number }
  /** What Browser says about the tab, or null while no view is connected. */
  | { readonly type: "holder"; readonly tab: string; readonly holder: PageHolder | null }
  /** What a synchronized thread asks, with the time of each request. */
  | { readonly type: "thread"; readonly asked: ReadonlyArray<Asked> }
  /** A thread's requests that still wait, after some of them ended. */
  | { readonly type: "resolved"; readonly thread: string; readonly pending: ReadonlyArray<string> }
  /** The whole of one of Tet's lists. It can be behind the thread. */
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
      readonly passedOn: boolean;
    }
  | {
      readonly type: "reopened";
      readonly tab: string;
      readonly operation: number;
      readonly remote: RemoteBrowserDescriptor | null;
    }
  /** The host had time to answer the request. */
  | { readonly type: "late"; readonly request: string };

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
    }
  | { readonly type: "reopen"; readonly tab: string; readonly operation: number }
  | { readonly type: "reveal"; readonly tab: string; readonly field: string }
  | { readonly type: "problem"; readonly problem: PageProblem }
  /** The host looks at Browser at once instead of within seconds. */
  | { readonly type: "check"; readonly tab: string }
  | { readonly type: "wait"; readonly request: string };

/** The name of a tab, or null for one that an incomplete message does not identify. */
export function tabKey(remote: RemoteBrowserDescriptor | undefined): string | null {
  if (!remote) return null;
  const parts = [remote.browser, remote.worker, remote.peer, remote.thread, remote.tab];
  return parts.every(Boolean) ? JSON.stringify(parts) : null;
}

const MAX_OVER = 500;
const MAX_TABS = 50;

class Draft {
  readonly tabs: Map<string, Tab>;
  readonly requests: Map<string, Request>;
  readonly over: Set<string>;
  readonly returned: Map<string, Returned>;
  readonly newest: Map<string, number>;
  readonly listed: Map<string, ReadonlySet<string>>;
  readonly effects: PagesEffect[] = [];
  operations: number;
  changed = false;
  readonly #from: PagesState;

  constructor(from: PagesState) {
    this.#from = from;
    this.tabs = new Map(from.tabs);
    this.requests = new Map(from.requests);
    this.over = new Set(from.over);
    this.returned = new Map(from.returned);
    this.newest = new Map(from.newest);
    this.listed = new Map(from.listed);
    this.operations = from.operations;
  }

  state(): PagesState {
    if (!this.changed) return this.#from;
    const { tabs, requests, over, returned, newest, listed, operations } = this;
    for (const id of over) {
      if (over.size <= MAX_OVER) break;
      over.delete(id);
    }
    for (const key of newest.keys()) {
      if (newest.size <= MAX_OVER) break;
      newest.delete(key);
    }
    const needed = new Set([...returned.values()].map(({ tab }) => tab));
    for (const [key, tab] of tabs) {
      if (tabs.size <= MAX_TABS) break;
      if (!tab.live && !tab.operation && !tab.request && !needed.has(key)) tabs.delete(key);
    }
    return { tabs, requests, over, returned, newest, listed, operations };
  }

  /** The tab's state, new if nobody has looked at it yet. */
  ensure({ environmentId, remote }: TabRef) {
    const key = tabKey(remote);
    if (key === null) return null;
    if (!this.tabs.has(key)) {
      this.changed = true;
      this.tabs.set(key, {
        environmentId,
        remote,
        holder: null,
        live: false,
        request: null,
        way: false,
        visit: 0,
        hidden: false,
        missed: null,
        found: null,
        sought: null,
        operation: null,
        back: null,
        answered: null,
        again: null,
      });
    }
    return key;
  }

  patch(key: string, next: Partial<Tab>) {
    const tab = this.tabs.get(key);
    if (!tab) return;
    if (Object.entries(next).every(([name, value]) => tab[name as keyof Tab] === value)) return;
    this.changed = true;
    this.tabs.set(key, { ...tab, ...next });
  }

  /** Another request, or none, comes on screen. The person chose nothing about it yet. */
  show(key: string, request: string | null) {
    this.patch(key, {
      request,
      way: false,
      hidden: false,
      missed: null,
      found: null,
      sought: null,
    });
  }

  end(id: string) {
    this.changed = true;
    this.over.add(id);
    this.requests.delete(id);
  }

  /** The request does not wait any more, whoever answered or withdrew it. */
  gone(id: string) {
    this.end(id);
    const returned = this.returned.get(id);
    if (!returned) return;
    if (returned.late || !returned.passedOn) this.returned.delete(id);
    else this.returned.set(id, { ...returned, done: true });
  }

  learn(asked: Asked) {
    const key = tabKey(asked.page.remoteBrowser);
    const old = this.requests.get(asked.id);
    // A card is never better informed than the thread.
    if (
      key === null ||
      this.over.has(asked.id) ||
      (old?.at !== undefined && asked.at === undefined)
    )
      return;
    const before = old && tabKey(old.page.remoteBrowser);
    const back = old?.was.includes(key);
    const page = back ? old!.page : asked.page;
    const was = before && !back && before !== key ? [...old!.was, before] : (old?.was ?? []);
    const next = { ...asked, page, was };
    if (old && JSON.stringify(old) === JSON.stringify(next)) return;
    this.changed = true;
    this.requests.set(asked.id, next);
    if (asked.at === undefined) return;
    const on = tabKey(page.remoteBrowser)!;
    const newest = Math.max(asked.at, this.newest.get(on) ?? 0);
    this.newest.set(on, newest);
    for (const { id, at } of this.on(on)) if (at !== undefined && at < newest) this.end(id);
  }

  on(key: string) {
    return [...this.requests.values()].filter(({ page }) => tabKey(page.remoteBrowser) === key);
  }

  /** The request that waits on the tab. Where the thread has spoken, a card does not count. */
  waiting(key: string) {
    const spoken = this.newest.has(key);
    return this.on(key).findLast(({ known, at }) => known && (!spoken || at !== undefined));
  }

  take(key: string, hidden: boolean, auto: boolean) {
    const { holder, request } = this.tabs.get(key)!;
    const id = ++this.operations;
    const epoch = holder!.generation;
    this.patch(key, {
      way: false,
      operation: { id, kind: "take", epoch, private: hidden, auto, request, left: false },
    });
    this.effects.push({
      type: "change",
      tab: key,
      operation: id,
      change: { take: true, private: hidden, epoch },
    });
  }

  /** What follows from the state itself, after every event. */
  advance(key: string) {
    let tab = this.tabs.get(key)!;
    const current = tab.request ? this.requests.get(tab.request) : undefined;
    const waiting = this.waiting(key);
    const yours = isYours(tab);
    // A tab from the list stays passive until the person has it. A newer request, or the one that
    // the thread itself names, takes the place of what is on screen before anybody can answer it.
    const replaced =
      current?.at === undefined && !!tab.request && (waiting?.at !== undefined || !current?.known);
    if (waiting && waiting.id !== current?.id && (replaced || (!current && yours)))
      this.show(key, waiting.id);
    else if (tab.request && !current) this.show(key, null);
    tab = this.tabs.get(key)!;
    const request = tab.request ? this.requests.get(tab.request) : undefined;
    const { holder, operation, live } = tab;
    if (!request || !holder || !live) return;
    const exposed = isExposed(tab, request);
    if (yours && !exposed) {
      const taken =
        operation?.kind === "take" && operation.auto ? { ...operation, left: true } : null;
      this.patch(key, { way: false, ...(taken && { operation: taken }) });
      const { field } = request.page;
      if (field && !operation && tab.found === null && tab.sought !== holder.generation) {
        this.patch(key, { sought: holder.generation });
        this.effects.push({ type: "reveal", tab: key, field });
      }
      return;
    }
    if (!tab.way || operation) return;
    // Taking it from another device is a choice of its own.
    if (holder.controller === "another-viewer") return this.patch(key, { way: false });
    if (holder.canOperate && holder.generation !== tab.missed)
      this.take(key, isPrivate(tab, request), true);
  }
}

const isYours = ({ holder }: Tab) => holder?.controller === "you" && holder.canOperate;
/** Whether the person works on the page in private: as asked, or because they chose to. */
const isPrivate = (tab: Tab, request: Asked) => request.page.private || tab.hidden;
// Private is the stricter mode, so it does for any request.
const isExposed = (tab: Tab, request: Asked) =>
  isYours(tab) && tab.holder?.private === false && isPrivate(tab, request);

const fits = (tab: Tab | undefined, shown: Shown) =>
  !!tab?.live &&
  !tab.operation &&
  tab.holder !== null &&
  tab.holder.generation === shown.epoch &&
  tab.request === shown.request;

function apply(draft: Draft, event: PagesEvent) {
  switch (event.type) {
    case "follow": {
      const { asked, environmentId } = event;
      draft.learn(asked);
      const remote = draft.requests.get(asked.id)?.page.remoteBrowser;
      const key = remote ? draft.ensure({ environmentId, remote }) : null;
      if (key === null) return;
      const { request, visit } = draft.tabs.get(key)!;
      if (request !== asked.id) draft.show(key, asked.id);
      return draft.patch(key, { way: true, missed: null, visit: visit + 1 });
    }
    case "viewed": {
      const key = draft.ensure(event.tab);
      if (key !== null) draft.patch(key, { live: false, sought: null });
      return;
    }
    case "leave": {
      const tab = draft.tabs.get(event.tab);
      if (!tab || tab.visit !== event.visit) return;
      const { operation } = tab;
      return draft.patch(event.tab, {
        way: false,
        ...(operation && !operation.left && { operation: { ...operation, left: true } }),
      });
    }
    case "holder": {
      const known = draft.tabs.get(event.tab)?.holder;
      if (!event.holder) return draft.patch(event.tab, { live: false, sought: null });
      // A view can still tell about a period that a reply has already ended.
      const newer = !known || event.holder.generation >= known.generation;
      return draft.patch(event.tab, { live: true, ...(newer && { holder: event.holder }) });
    }
    case "thread":
      for (const asked of event.asked) draft.learn(asked);
      return;
    case "resolved": {
      const pending = new Set(event.pending);
      for (const { id, at, page } of draft.requests.values())
        if (at !== undefined && page.remoteBrowser.thread === event.thread && !pending.has(id))
          draft.gone(id);
      for (const [id, { thread }] of draft.returned)
        if (thread === event.thread && !pending.has(id)) draft.gone(id);
      return;
    }
    case "listed": {
      const ids = new Set(event.asked.map(({ id }) => id));
      const before = draft.listed.get(event.source) ?? new Set();
      if (ids.size !== before.size || [...ids].some((id) => !before.has(id))) {
        draft.changed = true;
        draft.listed.set(event.source, ids);
      }
      // Only what this very list named before is gone from it. Of the rest it may not know yet.
      for (const id of before)
        if (!ids.has(id) && draft.requests.get(id)?.at === undefined) draft.gone(id);
      for (const asked of event.asked) draft.learn(asked);
      return;
    }
    case "take": {
      if (!fits(draft.tabs.get(event.tab), event.shown)) return;
      // Taking over a page that has a waiting request means following that request.
      const waiting = draft.waiting(event.tab);
      if (!event.shown.request && waiting) draft.show(event.tab, waiting.id);
      const { request: id } = draft.tabs.get(event.tab)!;
      const request = id ? draft.requests.get(id) : undefined;
      if (request && event.private) draft.patch(event.tab, { hidden: true });
      const tab = draft.tabs.get(event.tab)!;
      return draft.take(event.tab, request ? isPrivate(tab, request) : event.private, false);
    }
    case "release": {
      const tab = draft.tabs.get(event.tab);
      if (!fits(tab, event.shown) || !isYours(tab!)) return;
      const id = ++draft.operations;
      const { generation: epoch } = tab!.holder!;
      const { request } = event.shown;
      draft.patch(event.tab, {
        operation: { id, kind: "release", epoch, sent: false, request, left: false },
      });
      // Browser drops what still waits when a page changes hands, and an agent must find in it
      // what the person typed. Without a yes nothing is released, now or later.
      draft.effects.push({ type: "settle", tab: event.tab, operation: id });
      return;
    }
    case "settled": {
      const operation = draft.tabs.get(event.tab)?.operation;
      if (operation?.id !== event.operation || operation.kind !== "release" || operation.sent)
        return;
      if (!event.ok) {
        draft.patch(event.tab, { operation: null });
        draft.effects.push({ type: "problem", problem: "unsent" });
        return;
      }
      const { id, epoch, request } = operation;
      draft.patch(event.tab, { operation: { ...operation, sent: true } });
      const known = request !== null && !request.startsWith(CARD);
      draft.effects.push({
        type: "change",
        tab: event.tab,
        operation: id,
        change: { take: false, epoch, ...(known && { request }) },
      });
      return;
    }
    case "replied":
      return replied(draft, event);
    case "reopen": {
      const key = draft.ensure(event.tab);
      if (key === null) return;
      const tab = draft.tabs.get(key)!;
      if (tab.operation || tab.request !== event.shown.request) return;
      const id = ++draft.operations;
      draft.patch(key, {
        again: null,
        operation: { id, kind: "reopen", request: tab.request, left: false },
      });
      draft.effects.push({ type: "reopen", tab: key, operation: id });
      return;
    }
    case "reopened": {
      const tab = draft.tabs.get(event.tab);
      const operation = tab?.operation;
      if (!tab || operation?.id !== event.operation || operation.kind !== "reopen") return;
      const { remote } = event;
      draft.patch(event.tab, { operation: null, again: remote ?? "failed" });
      const key = remote && draft.ensure({ environmentId: tab.environmentId, remote });
      if (!remote || !key || key === event.tab) return;
      const request = operation.request ? draft.requests.get(operation.request) : undefined;
      if (!request) return;
      const from = tabKey(request.page.remoteBrowser);
      if (from !== key) {
        draft.requests.set(request.id, {
          ...request,
          page: { ...request.page, tabId: remote.tab, remoteBrowser: remote },
          was: from ? [...request.was, from] : request.was,
        });
      }
      draft.show(event.tab, null);
      draft.show(key, request.id);
      const { visit } = draft.tabs.get(key)!;
      return draft.patch(key, { way: !operation.left, hidden: tab.hidden, visit: visit + 1 });
    }
    case "reload": {
      // The next look has to wait for the period that begins with the new page.
      const sought = draft.tabs.get(event.tab)?.holder?.generation ?? null;
      return draft.patch(event.tab, { found: null, sought });
    }
    case "revealed": {
      const id = draft.tabs.get(event.tab)?.request;
      if (id && draft.requests.get(id)?.page.field === event.field)
        draft.patch(event.tab, { found: event.found });
      return;
    }
    case "late": {
      const returned = draft.returned.get(event.request);
      if (!returned) return;
      draft.changed = true;
      if (returned.done) draft.returned.delete(event.request);
      else draft.returned.set(event.request, { ...returned, late: true });
    }
  }
}

function replied(
  draft: Draft,
  { tab: key, operation: id, result, passedOn }: PagesEvent & { type: "replied" },
) {
  const tab = draft.tabs.get(key);
  const operation = tab?.operation;
  if (!tab || operation?.id !== id || operation.kind === "reopen") return;
  const { epoch, request } = operation;
  draft.patch(key, { operation: null });
  const next = epoch + 1;
  if (result?.changed && (tab.holder?.generation ?? 0) < next)
    draft.patch(key, {
      holder: {
        canOperate: true,
        controller: operation.kind === "take" ? "you" : "agent",
        generation: next,
        private: operation.kind === "take" && (operation.private || tab.holder?.private === true),
      },
    });
  if (operation.kind === "take") {
    // Somebody else changed who has the page first. That is a reason to ask again only while the
    // person is still on their way.
    if (result?.changed === false && operation.auto && !operation.left && tab.request === request)
      draft.patch(key, { way: true, missed: epoch });
    return;
  }
  if (!result?.changed) {
    const problem = !result
      ? "unknown"
      : result.unsent
        ? "unsent"
        : result.kept
          ? "kept"
          : "not-released";
    draft.effects.push({ type: "problem", problem });
    return;
  }
  draft.patch(key, { back: next, answered: request });
  if (!request) return;
  draft.effects.push({ type: "check", tab: key });
  // Answered or withdrawn meanwhile, so nothing is left for the person to confirm.
  const done = !draft.requests.has(request);
  const told = done || (passedOn && !request.startsWith(CARD));
  draft.end(request);
  if (tab.request === request) draft.show(key, null);
  draft.returned.set(request, {
    tab: key,
    thread: tab.remote.thread,
    passedOn: told,
    late: false,
    done,
  });
  if (told) draft.effects.push({ type: "wait", request });
}

export function step(
  state: PagesState,
  event: PagesEvent,
): { readonly state: PagesState; readonly effects: ReadonlyArray<PagesEffect> } {
  const draft = new Draft(state);
  apply(draft, event);
  for (const key of draft.tabs.keys()) draft.advance(key);
  return { state: draft.state(), effects: draft.effects };
}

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
  readonly answered: string | null;
  readonly visit: number;
  readonly again: Tab["again"] | "opening";
  /** Goes back with every action, see `Shown`. */
  readonly shown: Shown;
}

const NOTHING_KNOWN: PageView = {
  holder: null,
  live: false,
  pending: null,
  mine: false,
  exposed: false,
  missing: false,
  request: null,
  private: false,
  answered: null,
  visit: 0,
  again: null,
  shown: { request: null, epoch: null },
};

export function viewOf(state: PagesState, key: string | null): PageView {
  const tab = key === null ? undefined : state.tabs.get(key);
  if (!tab) return NOTHING_KNOWN;
  const request = (tab.request && state.requests.get(tab.request)) || null;
  const { operation, holder, live, answered, visit } = tab;
  const exposed = !!request && isExposed(tab, request);
  const pending =
    operation?.kind === "take" ? (operation.private ? "private" : "take") : operation?.kind;
  return {
    holder,
    live,
    pending: pending === "reopen" || !pending ? null : pending,
    mine: isYours(tab) && !exposed,
    exposed,
    missing: tab.found === false,
    request,
    private: !!request && isPrivate(tab, request),
    answered,
    visit,
    again: operation?.kind === "reopen" ? "opening" : tab.again,
    shown: { request: tab.request, epoch: holder?.generation ?? null },
  };
}

/** What is left of a request whose page this phone handed back. */
export type ReturnedPage =
  /** The host answers it within seconds. */
  | "answered"
  /** The host did not, so the person can. The page is still where the hand-back left it. */
  | "confirm"
  /** Somebody has had the page since, so nothing can be said about it. */
  | "changed";

export function returnedPage(state: PagesState, request: string): ReturnedPage | null {
  const returned = state.returned.get(request);
  if (!returned) return null;
  const tab = state.tabs.get(returned.tab);
  if (!tab || tab.back === null || tab.holder?.generation !== tab.back) return "changed";
  return returned.passedOn && !returned.late ? "answered" : "confirm";
}

const CARD = "card:";

/** A request as its own thread names it. */
export const askedInThread = (
  id: string,
  createdAt: string | undefined,
  page: PageRequest,
  instruction: string,
): Asked => ({
  id,
  known: true,
  ...(createdAt !== undefined && { at: Date.parse(createdAt) }),
  page,
  instruction,
});

/** The name of a request on one of Tet's cards, whose own `id` Seszat does not know. */
export const cardRequestId = (card: { readonly id: string; readonly requestId?: string }) =>
  card.requestId ?? CARD + card.id;

export const askedOnCard = (
  card: { readonly id: string; readonly requestId?: string },
  page: PageRequest,
  instruction: string,
): Asked => ({ id: cardRequestId(card), known: !!card.requestId, page, instruction });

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

/** What the agent asks, in its own words. */
export const instructionOf = (questions: ReadonlyArray<unknown>) =>
  (questions[0] as { readonly question?: string } | undefined)?.question ?? "";
