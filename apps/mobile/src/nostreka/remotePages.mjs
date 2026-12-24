// SPDX-License-Identifier: MPL-2.0
// What one app knows and does about the tabs of the owner's Browser and the requests that lead a
// person to them. It has no imports, so every client can use this same file with its table of
// cases, remotePages.cases.mjs. The types are in remotePages.d.mts.
//
// Seszat says which requests wait and when they were made. Browser's record says who has a tab and
// for which request it went back. `step` combines the two. Of its own it only remembers, for each
// request, whether the person left and whether control was taken once.

export const NO_PAGES = {
  tabs: new Map(),
  requests: new Map(),
  over: new Set(),
  newest: new Map(),
  listed: new Map(),
  operations: 0,
};

const CARD = "card:";
const MAX_OVER = 500;
const MAX_TABS = 50;

export function tabKey(remote) {
  if (!remote) return null;
  const parts = [remote.browser, remote.worker, remote.peer, remote.thread, remote.tab];
  return parts.every(Boolean) ? JSON.stringify(parts) : null;
}

const isYours = ({ holder }) => holder?.controller === "you" && holder.canOperate;
/** Whether the person works on the page in private: as asked, or because they chose to. */
const isPrivate = (tab, request) => request.page.private || tab.hidden;
// Private is the stricter mode, so it does for any request.
const isExposed = (tab, request) =>
  isYours(tab) && tab.holder.private === false && isPrivate(tab, request);
/** Only Seszat's own ID can go with a page. */
const isKnown = (request) => request !== null && !request.startsWith(CARD);

const fits = (tab, shown) =>
  !!tab?.live &&
  !tab.operation &&
  tab.holder !== null &&
  tab.holder.generation === shown.epoch &&
  tab.request === shown.request;

class Draft {
  effects = [];
  changed = false;
  #from;

  constructor(from) {
    this.#from = from;
    this.tabs = new Map(from.tabs);
    this.requests = new Map(from.requests);
    this.over = new Set(from.over);
    this.newest = new Map(from.newest);
    this.listed = new Map(from.listed);
    this.operations = from.operations;
  }

  state() {
    if (!this.changed) return this.#from;
    const { tabs, requests, over, newest, listed, operations } = this;
    for (const id of over) {
      if (over.size <= MAX_OVER) break;
      over.delete(id);
    }
    for (const key of newest.keys()) {
      if (newest.size <= MAX_OVER) break;
      newest.delete(key);
    }
    for (const [key, tab] of tabs) {
      if (tabs.size <= MAX_TABS) break;
      if (!tab.live && !tab.operation && !tab.request) tabs.delete(key);
    }
    return { tabs, requests, over, newest, listed, operations };
  }

  /** The tab's state, new if nobody has looked at it yet. */
  ensure({ environmentId, remote }) {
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
        visit: 0,
        hidden: false,
        missed: null,
        found: null,
        sought: null,
        operation: null,
        back: null,
        again: null,
      });
    }
    return key;
  }

  patch(key, next) {
    const tab = this.tabs.get(key);
    if (!tab || Object.entries(next).every(([name, value]) => tab[name] === value)) return;
    this.changed = true;
    this.tabs.set(key, { ...tab, ...next });
  }

  /** Remembers for a request that the person left, or that control was taken. */
  mark(id, next) {
    const request = this.requests.get(id);
    if (!request || Object.entries(next).every(([name, value]) => request[name] === value)) return;
    this.changed = true;
    this.requests.set(id, { ...request, ...next });
  }

  /** Another request, or none, comes on screen. The person chose nothing about it yet. */
  show(key, request) {
    this.patch(key, { request, hidden: false, missed: null, found: null, sought: null });
  }

  /** Whatever an older snapshot says, the request never comes back. */
  end(id) {
    if (this.over.has(id) && !this.requests.has(id)) return;
    this.changed = true;
    this.over.add(id);
    this.requests.delete(id);
  }

  /** Seszat does not name the request any more, so nothing is left to confirm either. */
  gone(id) {
    this.end(id);
    for (const [key, { back, holder }] of this.tabs)
      if (back?.request === id && holder.returned !== id) this.patch(key, { back: null });
  }

  learn(asked) {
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
    const page = back ? old.page : asked.page;
    const was = before && !back && before !== key ? [...old.was, before] : (old?.was ?? []);
    const { left = true, taken = false } = old ?? {};
    const next = { ...asked, page, was, left, taken };
    if (old && JSON.stringify(old) === JSON.stringify(next)) return;
    this.changed = true;
    this.requests.set(asked.id, next);
    if (asked.at === undefined) return;
    const on = tabKey(page.remoteBrowser);
    const newest = Math.max(asked.at, this.newest.get(on) ?? 0);
    this.newest.set(on, newest);
    for (const { id, at } of this.on(on)) if (at !== undefined && at < newest) this.end(id);
  }

  on(key) {
    return [...this.requests.values()].filter(({ page }) => tabKey(page.remoteBrowser) === key);
  }

  /** The request that waits on the tab. Where the thread has spoken, a card does not count. */
  waiting(key) {
    const spoken = this.newest.has(key);
    return this.on(key).findLast(({ known, at }) => known && (!spoken || at !== undefined));
  }

  take(key, hidden, auto) {
    const { holder, request } = this.tabs.get(key);
    const id = ++this.operations;
    const epoch = holder.generation;
    this.mark(request, { taken: true });
    this.patch(key, {
      operation: { id, kind: "take", epoch, private: hidden, auto, request },
    });
    this.effects.push({
      type: "change",
      tab: key,
      operation: id,
      change: { take: true, private: hidden, epoch },
    });
  }

  /** This app's own hand-back worked. */
  handedBack(key, { epoch, request }) {
    this.patch(key, { operation: null });
    if (request === null) return;
    this.effects.push({ type: "check", tab: key });
    const { holder } = this.tabs.get(key);
    // Without Browser's note the person still confirms it, unless somebody has answered meanwhile.
    const counts = holder.returned === request || this.requests.has(request);
    this.patch(key, { back: counts ? { request, generation: epoch + 1 } : null });
    this.end(request);
  }

  /** A request that Browser names is over, whichever device handed the page back. */
  hear(key) {
    const { holder, operation } = this.tabs.get(key);
    if (!holder?.returned) return;
    if (operation?.kind === "release" && operation.sent && operation.request === holder.returned)
      this.handedBack(key, operation);
    this.end(holder.returned);
  }

  /** What follows from the state itself, after every event. */
  advance(key) {
    let tab = this.tabs.get(key);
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
    tab = this.tabs.get(key);
    const request = tab.request ? this.requests.get(tab.request) : undefined;
    const { holder, operation, live } = tab;
    if (!request || !holder || !live) return;
    if (yours && !isExposed(tab, request)) {
      this.mark(request.id, { taken: true });
      // A refusal that comes only now is no reason to ask again.
      if (operation?.kind === "take" && operation.auto)
        this.patch(key, { operation: { ...operation, auto: false } });
      const { field } = request.page;
      if (field && !operation && tab.found === null && tab.sought !== holder.generation) {
        this.patch(key, { sought: holder.generation });
        this.effects.push({ type: "reveal", tab: key, field });
      }
      return;
    }
    if (request.left || request.taken || operation) return;
    // Taking it from another device is a choice of its own.
    if (holder.controller === "another-viewer") return this.mark(request.id, { left: true });
    if (holder.canOperate && holder.generation !== tab.missed)
      this.take(key, isPrivate(tab, request), true);
  }
}

function apply(draft, event) {
  switch (event.type) {
    case "follow": {
      const { asked, environmentId } = event;
      draft.learn(asked);
      const remote = draft.requests.get(asked.id)?.page.remoteBrowser;
      const key = remote ? draft.ensure({ environmentId, remote }) : null;
      if (key === null) return;
      const { request, visit } = draft.tabs.get(key);
      if (request !== asked.id) draft.show(key, asked.id);
      draft.mark(asked.id, { left: false, taken: false });
      return draft.patch(key, { missed: null, visit: visit + 1 });
    }
    case "viewed": {
      const key = draft.ensure(event.tab);
      if (key !== null) draft.patch(key, { live: false, sought: null });
      return;
    }
    case "leave": {
      const tab = draft.tabs.get(event.tab);
      if (tab?.visit === event.visit) draft.mark(tab.request, { left: true });
      return;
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
      for (const { back, remote } of draft.tabs.values())
        if (back && remote.thread === event.thread && !pending.has(back.request))
          draft.gone(back.request);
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
      const { request: id } = draft.tabs.get(event.tab);
      const request = id ? draft.requests.get(id) : undefined;
      if (request && event.private) draft.patch(event.tab, { hidden: true });
      const tab = draft.tabs.get(event.tab);
      return draft.take(event.tab, request ? isPrivate(tab, request) : event.private, false);
    }
    case "release": {
      const tab = draft.tabs.get(event.tab);
      if (!fits(tab, event.shown) || !isYours(tab)) return;
      const id = ++draft.operations;
      const { generation: epoch } = tab.holder;
      const { request } = event.shown;
      draft.patch(event.tab, { operation: { id, kind: "release", epoch, sent: false, request } });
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
        draft.effects.push({ type: "problem", tab: event.tab, problem: "unsent" });
        return;
      }
      const { id, epoch, request } = operation;
      draft.patch(event.tab, { operation: { ...operation, sent: true } });
      draft.effects.push({
        type: "change",
        tab: event.tab,
        operation: id,
        change: { take: false, epoch, ...(isKnown(request) && { request }) },
      });
      return;
    }
    case "replied":
      return replied(draft, event);
    case "reopen": {
      const key = draft.ensure(event.tab);
      if (key === null) return;
      const tab = draft.tabs.get(key);
      if (tab.operation || tab.request !== event.shown.request) return;
      const id = ++draft.operations;
      draft.patch(key, { again: null, operation: { id, kind: "reopen", request: tab.request } });
      draft.effects.push({ type: "reopen", tab: key, operation: id });
      return;
    }
    case "reopened": {
      const tab = draft.tabs.get(event.tab);
      const operation = tab?.operation;
      if (operation?.id !== event.operation || operation.kind !== "reopen") return;
      const { remote } = event;
      draft.patch(event.tab, { operation: null, again: remote ?? "failed" });
      const key = remote && draft.ensure({ environmentId: tab.environmentId, remote });
      if (!key || key === event.tab) return;
      const request = operation.request ? draft.requests.get(operation.request) : undefined;
      if (!request) return;
      // It takes along whether the person left and whether control was taken once.
      const from = tabKey(request.page.remoteBrowser);
      if (from !== key)
        draft.mark(request.id, {
          page: { ...request.page, tabId: remote.tab, remoteBrowser: remote },
          was: from ? [...request.was, from] : request.was,
        });
      draft.show(event.tab, null);
      draft.show(key, request.id);
      const { visit } = draft.tabs.get(key);
      return draft.patch(key, { hidden: tab.hidden, visit: visit + 1 });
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
    }
  }
}

function replied(draft, { tab: key, operation: id, result }) {
  const tab = draft.tabs.get(key);
  const operation = tab?.operation;
  if (operation?.id !== id || operation.kind === "reopen") return;
  const { epoch, request, kind } = operation;
  const { holder } = tab;
  const next = epoch + 1;
  if (result?.changed && holder.generation < next)
    draft.patch(key, {
      holder: {
        canOperate: true,
        controller: kind === "take" ? "you" : "agent",
        generation: next,
        private: kind === "take" && (operation.private || holder.private === true),
        // Browser confirmed this very release, so its record names the request too.
        ...(holder.returned !== undefined && {
          returned: kind === "release" && isKnown(request) ? request : holder.returned,
        }),
      },
    });
  if (kind === "take") {
    draft.patch(key, { operation: null });
    // Somebody else changed who has the page first. That is a reason to ask again only while the
    // person is still on their way.
    if (result?.changed === false) {
      draft.patch(key, { missed: epoch });
      if (operation.auto) draft.mark(request, { taken: false });
    }
    return;
  }
  if (result?.changed) return draft.handedBack(key, operation);
  draft.patch(key, { operation: null });
  const problem = !result
    ? "unknown"
    : result.unsent
      ? "unsent"
      : result.kept
        ? "kept"
        : "not-released";
  draft.effects.push({ type: "problem", tab: key, problem });
}

export function step(state, event) {
  const draft = new Draft(state);
  apply(draft, event);
  for (const key of draft.tabs.keys()) draft.hear(key);
  for (const key of draft.tabs.keys()) draft.advance(key);
  return { state: draft.state(), effects: draft.effects };
}

const NOTHING_KNOWN = {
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

export function viewOf(state, key) {
  const tab = key === null ? undefined : state.tabs.get(key);
  if (!tab) return NOTHING_KNOWN;
  const request = (tab.request && state.requests.get(tab.request)) || null;
  const { operation, holder, live, back, visit } = tab;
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
    answered: back?.generation === holder?.generation ? (back?.request ?? null) : null,
    visit,
    again: operation?.kind === "reopen" ? "opening" : tab.again,
    shown: { request: tab.request, epoch: holder?.generation ?? null },
  };
}

export function returnedPage(state, request) {
  for (const { holder, back } of state.tabs.values()) {
    if (holder?.returned === request)
      return ["you", "another-viewer"].includes(holder.controller) ? "changed" : "answered";
    if (back?.request === request)
      return holder.generation === back.generation ? "confirm" : "changed";
  }
  return null;
}

export const askedInThread = (id, createdAt, page, instruction) => ({
  id,
  known: true,
  ...(createdAt !== undefined && { at: Date.parse(createdAt) }),
  page,
  instruction,
});

export const cardRequestId = (card) => card.requestId ?? CARD + card.id;

export const askedOnCard = (card, page, instruction) => ({
  id: cardRequestId(card),
  known: !!card.requestId,
  page,
  instruction,
});

export const lostItsPage = (request) =>
  !request.page &&
  (request.id.startsWith("page:") || request.questions.some(({ id }) => id === "takeover"));

export const instructionOf = (questions) => questions[0]?.question ?? "";
