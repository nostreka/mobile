import {
  onThreadRequestsResolved,
  type PendingThreadRequests,
} from "@t3tools/client-runtime/state/thread-requests";
import { useFocusEffect } from "@react-navigation/native";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { isAppForeground, subscribeAppState } from "../lib/appState";
import { appAtomRegistry } from "../state/atom-registry";
import { checkThreadBrowserTabs, previewEnvironment } from "../state/preview";
import { environmentThreadDetails } from "../state/threads";
import { isUninvited, nostrekaBrowserTabs } from "./browserTabs";
import type { PageChange, PageChangeResult } from "./connect/browser-page.d.mts";
import { reportPageProblem } from "./pageProblem";
import {
  type Asked,
  askedInThread,
  askedOnCard,
  instructionOf,
  isOver,
  NO_PAGES,
  type PagesEffect,
  type PagesEvent,
  placeOf,
  requestOf,
  returnedPage,
  step,
  tabKey,
  type TabRef,
  viewOf,
} from "./remotePages.mjs";
import { canOpenWorkThread, nostrekaTetClient as tet } from "./tetClient";

const LAUNCH = Date.now().toString(36);

/** What an open WebView can do for its tab. */
export interface PageViewer {
  /** Whether everything the person did in the page has arrived. */
  readonly settle: () => Promise<boolean>;
  /** Resolves with what Browser says, also once the view is closed. Rejects when nobody can tell. */
  readonly change: (change: PageChange) => Promise<PageChangeResult>;
  readonly reveal: (field: string) => void;
  /** Goes on where the person was typing before a hand-back that failed. */
  readonly refocus: () => void;
}

let state = NO_PAGES;
const listeners = new Set<() => void>();
const viewers = new Map<string, PageViewer>();

/** Whether everything the person did in the page has arrived, so that it can change hands. */
export async function settlePage(tab: string) {
  const { remote, holder } = state.tabs.get(tab)!;
  const settled = (await viewers.get(tab)?.settle()) ?? false;
  return !nostrekaBrowserTabs.lostInput(remote, holder?.generation ?? null) && settled;
}

function run(effect: PagesEffect) {
  switch (effect.type) {
    case "settle": {
      const { tab, operation } = effect;
      return void settlePage(tab).then((ok) =>
        dispatchPages({ type: "settled", tab, operation, ok }),
      );
    }
    case "change": {
      const { tab, operation, change } = effect;
      const viewer = viewers.get(tab);
      const replied = (result: PageChangeResult | null) =>
        dispatchPages({ type: "replied", tab, operation, result });
      return void (viewer?.change(change) ?? Promise.reject(new Error("No view."))).then(
        replied,
        () => replied(null),
      );
    }
    case "reopen": {
      const { tab, operation } = effect;
      const { environmentId, remote } = state.tabs.get(tab)!;
      return void nostrekaBrowserTabs.reopenTab(remote).then(
        (next) => {
          dispatchPages({ type: "reopened", tab, operation, remote: next });
          if (isUninvited(remote)) return;
          // Closing the lost tab makes its host look for the thread's current ones.
          return runAtomCommand(
            appAtomRegistry,
            previewEnvironment.close,
            { environmentId, input: { threadId: remote.thread, tabId: remote.tab } },
            { label: "browser tab close" },
          );
        },
        () => dispatchPages({ type: "reopened", tab, operation, remote: null }),
      );
    }
    case "reveal":
      return viewers.get(effect.tab)?.reveal(effect.field);
    case "problem": {
      const { tab, problem } = effect;
      const viewer = viewers.get(tab);
      // The dialog has the focus until the person closes it, and another view can be there by then.
      return void reportPageProblem(problem, () => {
        if (problem === "unsent" && viewers.get(tab) === viewer) viewer?.refocus();
      });
    }
    case "check": {
      const { environmentId, remote } = state.tabs.get(effect.tab)!;
      return checkThreadBrowserTabs(environmentId, remote.thread);
    }
  }
}

export function dispatchPages(event: PagesEvent) {
  const next = step(state, event);
  if (next.state !== state) {
    state = next.state;
    for (const listener of listeners) listener();
  }
  for (const effect of next.effects) run(effect);
}

export const pagesState = () => state;

/** The person chooses to go to the page of a request. The route only names it, and a route that
 * comes back after a restart shows the page without taking control. */
export function followPage(environmentId: EnvironmentId, threadId: string, asked: Asked) {
  dispatchPages({ type: "follow", environmentId, asked });
  // The page can have got another tab since the card was made, and another request can wait there.
  const remote = placeOf(
    state,
    requestOf(state, asked.id)?.page.remoteBrowser ?? asked.page.remoteBrowser,
  );
  const { request, visit } = viewOf(state, tabKey(remote));
  return {
    environmentId: String(environmentId),
    threadId,
    tabId: remote.tab,
    request: request?.id ?? asked.id,
    visit: `${LAUNCH}-${visit}`,
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Lends a WebView to its tab. Closing it changes nothing about the tab itself. */
export function openPageViewer(tab: TabRef, viewer: PageViewer) {
  const key = tabKey(tab.remote);
  if (key === null) return () => {};
  viewers.set(key, viewer);
  dispatchPages({ type: "viewed", tab });
  return () => {
    if (viewers.get(key) !== viewer) return;
    viewers.delete(key);
    dispatchPages({ type: "holder", tab: key, holder: null });
  };
}

onThreadRequestsResolved(({ endedRequestIds }) =>
  dispatchPages({ type: "ended", requests: endedRequestIds }),
);

/** Keeps up with what a thread itself asks, once it is synchronized. */
export function watchThreadPages(environmentId: EnvironmentId, threadId: ThreadId) {
  const ref = { environmentId, threadId };
  const tell = (pending: PendingThreadRequests | null) => {
    if (!pending || appAtomRegistry.get(environmentThreadDetails.statusAtom(ref)) !== "live")
      return;
    const asked = pending.userInputs.flatMap(({ requestId, createdAt, page, questions }) =>
      page ? [askedInThread(requestId, createdAt, page, instructionOf(questions))] : [],
    );
    if (asked.length) dispatchPages({ type: "thread", asked });
  };
  const pending = environmentThreadDetails.pendingRequestsAtom(ref);
  const stops = [
    appAtomRegistry.subscribe(pending, tell, { immediate: true }),
    appAtomRegistry.subscribe(environmentThreadDetails.statusAtom(ref), () =>
      tell(appAtomRegistry.get(pending)),
    ),
  ];
  return () => stops.forEach((stop) => stop());
}

/** Keeps up with what Tet's home says, which can be behind the threads. */
export function watchTetPages() {
  const told = new Map<string, string>();
  const tell = () => {
    const { status, page, matters, workReady } = tet.getSnapshot().contact;
    if (status !== "live") return;
    const lists = [
      page && { source: "contact", requests: page.requests },
      workReady && {
        source: "helpers",
        requests: matters.flatMap(({ request }) => (request?.kind === "question" ? [request] : [])),
      },
    ];
    for (const list of lists) {
      if (!list) continue;
      const { source, requests } = list;
      const asked = requests.flatMap(({ page, questions, ...request }) => {
        // Tet's own questions carry Seszat's ID, only a helper's card has one of its own.
        const card = source === "contact" ? { ...request, requestId: request.id } : request;
        return (page && askedOnCard(card, page, instructionOf(questions))) || [];
      });
      const text = JSON.stringify(asked);
      if (told.get(source) === text) continue;
      told.set(source, text);
      dispatchPages({ type: "listed", source, asked });
    }
  };
  tell();
  return tet.subscribe(tell);
}

/** Keeps up with every request about a remote tab of this thread while one is on screen. */
export function useWatchedPages(environmentId: EnvironmentId, threadId: ThreadId, remote: boolean) {
  const readable = useSyncExternalStore(tet.subscribe, () =>
    canOpenWorkThread(tet.getSnapshot(), environmentId, threadId),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the store to the thread
  useEffect(
    () => (remote && readable ? watchThreadPages(environmentId, threadId) : undefined),
    [remote, readable, environmentId, threadId],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the store to Tet
  useEffect(() => (remote ? watchTetPages() : undefined), [remote]);
}

const ABSENCE_MS = 10_000;

/**
 * Tells the store when the person leaves a tab: for another tab or screen, or for longer than a
 * glance at another app. Coming back must not take the page from an agent.
 */
export function usePageVisit(tab: string | null) {
  useFocusEffect(
    useCallback(() => {
      if (tab === null) return;
      const { visit } = viewOf(state, tab);
      const leave = () => dispatchPages({ type: "leave", tab, visit });
      let away = isAppForeground() ? null : Date.now();
      const stop = subscribeAppState(() => {
        if (isAppForeground()) {
          if (away !== null && Date.now() - away > ABSENCE_MS) leave();
          away = null;
        } else if (away === null) away = Date.now();
      });
      return () => {
        stop();
        leave();
      };
    }, [tab]),
  );
}

let shownFor = state;
const shown = new Map<string | null, ReturnType<typeof viewOf>>();
/** What the screen shows about a tab. */
export const useRemotePage = (key: string | null) =>
  useSyncExternalStore(subscribe, () => {
    if (shownFor !== state) {
      shownFor = state;
      shown.clear();
    }
    const view = shown.get(key) ?? viewOf(state, key);
    shown.set(key, view);
    return view;
  });

let waitingFor = state;
let waiting: ReadonlySet<string> = new Set();
/** The pages on which an agent waits for the person. */
export const useWaitingPages = () =>
  useSyncExternalStore(subscribe, () => {
    if (waitingFor !== state) {
      waitingFor = state;
      const next = [...state.newest].flatMap(([key, { id }]) =>
        requestOf(state, id) ? [key] : [],
      );
      if (next.length !== waiting.size || next.some((key) => !waiting.has(key)))
        waiting = new Set(next);
    }
    return waiting;
  });

/** What is left of a request whose page has gone back. */
export const useReturnedPage = (request: string | null) =>
  useSyncExternalStore(subscribe, () => (request === null ? null : returnedPage(state, request)));

/** Whether a request is over, so nobody is led to its page any more. */
export const useIsOver = (asked: Asked) =>
  useSyncExternalStore(subscribe, () => isOver(state, asked));
