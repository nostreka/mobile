import {
  type EnvironmentId,
  PreviewTabId,
  type RemoteBrowserDescriptor,
  ThreadId,
} from "@t3tools/contracts";

import { normalizePreviewUrl } from "@t3tools/shared/preview";

import {
  browserTabs,
  type BrowserCatalogTab,
  type BrowserMessage,
  type InvitedThread,
  type KeptSignInsAction,
  type OnePasswordRequest,
  type PageChange,
  type PageChangeResult,
} from "./connect/browser-page.mjs";
import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectRouteRecord,
} from "./connect/transport.d.mts";
import type { MediaEvents, MediaStream } from "./mediaChannel";
import { tabKey } from "./remotePages.mjs";

/** A tab in the owner's Browser, whose control a view takes and hands back. */
export interface BrowserTabStream extends MediaStream {
  /**
   * Takes the page or hands it back after everything sent before. Browser itself says whether that
   * happened, also when this stream is closed meanwhile. Rejects only when nobody can tell.
   */
  readonly change: (change: PageChange) => Promise<PageChangeResult>;
}

/** What this phone may do with the tabs of one Browser. */
export type BrowserAccess =
  | "ready"
  /** The owner switched this phone off in Fleet, or it has not received access yet. */
  | "denied"
  /** Connect or Browser is too old to give a phone access. */
  | "unsupported";

type Dial = (route: ConnectRouteRecord, options: ConnectChannelOpenOptions) => ConnectChannelLike;

// The stream client tries again after any other code.
const CLOSE_GONE = 4404;
// The page closed itself, and the page that opened it is still there.
const CLOSE_FINISHED = 4405;
const CLOSE_RETRY = 1013;
// The WebView confirms each piece, so a slow one never piles up pictures.
const MAX_UNCONFIRMED = 4;
// A phone often loses its connection for a moment. Browser still knows how a hand-back ended.
const RELEASE_CHECKS_MS = [1_000, 2_000, 5_000, 10_000, 10_000, 10_000, 10_000, 10_000];

// Losing one of these loses something that the person did in the page, as in the viewer's settle.js.
const INPUTS = new Set(["edit", "insert", "paste", "key", "select", "dialog", "point", "grab"]);

/** Stands in for the computer of a page that no thread sees. */
const PERSONAL = "@personal";
export const isUninvited = (remote: RemoteBrowserDescriptor) => remote.peer === PERSONAL;
// Such a page can also be reached from the thread that was invited to it before.
const environmentOf = (remote: RemoteBrowserDescriptor, environmentId: string) =>
  isUninvited(remote) ? "personal" : environmentId;

/** The address as the owner's Browser takes it, which is public HTTPS only, or null. */
export function remotePageUrl(value: string): string | null {
  try {
    const url = new URL(normalizePreviewUrl(value));
    const name = url.hostname.replace(/\.$/, "");
    const open =
      url.protocol === "https:" &&
      name.includes(".") &&
      !name.includes("[") &&
      !/\.(localhost|local|internal)$/.test(name) &&
      !/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.[\d.]+$/.test(
        name,
      ) &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.href.length <= 4096;
    return open ? url.href : null;
  } catch {
    return null;
  }
}

const waitFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const statusOf = (error: unknown) => (error as { readonly status?: unknown } | null)?.status;

/**
 * Tabs in the owner's Browser. The phone reaches Browser over its own Connect channel; the work
 * host only names the tab. A stream speaks the format of a host's media stream, so the WebView
 * shows both alike.
 */
export class BrowserTabs {
  readonly #listeners = new Set<() => void>();
  readonly #connections = browserTabs((route, options, extra) =>
    this.#connect(route, extra?.background ? { ...options, background: true } : options),
  );
  #routes = new Map<string, ConnectRouteRecord>();
  #browsers: ReadonlyArray<string> | null = null;
  #outdated: ReadonlySet<string> = new Set();
  #supported = false;
  /** The control period of each tab in which a view ended before Browser had answered its input. */
  readonly #lostInputs = new Map<string, number>();
  #dial: Dial | null = null;

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly access = (browser: string): BrowserAccess =>
    !this.#supported || this.#outdated.has(browser)
      ? "unsupported"
      : this.#routes.has(browser)
        ? "ready"
        : "denied";

  /** The Browsers this phone has access to. Null while Connect is too old to give any. */
  readonly browsers = () => this.#browsers;

  sync(routes: ReadonlyArray<ConnectRouteRecord>, supported: boolean, dial: Dial) {
    const browsers = routes.filter((route) => route.service === "browser");
    this.#routes = new Map(browsers.map((route) => [route.host, route]));
    this.#supported = supported;
    const ids = supported ? browsers.map((route) => route.host).sort() : null;
    // The same list stays the same object, so a screen that reads it does not start over.
    if (JSON.stringify(ids) !== JSON.stringify(this.#browsers)) this.#browsers = ids;
    this.#dial = dial;
    // Each update of the directory is a reason to ask an outdated Browser again.
    this.#outdated = new Set();
    this.#connections.sync(browsers);
    this.#notify();
  }

  clear() {
    this.#routes = new Map();
    this.#browsers = null;
    this.#supported = false;
    this.#dial = null;
    this.#connections.close();
    this.#notify();
  }

  #notify() {
    for (const listener of this.#listeners) listener();
  }

  #connect(route: ConnectRouteRecord, options: ConnectChannelOpenOptions): ConnectChannelLike {
    if (!this.#dial) throw new Error("Connect is offline.");
    return this.#dial(route, options);
  }

  #route(browser: string) {
    const route = this.#routes.get(browser);
    const reached = route && (route.mode !== "offline" || this.#connections.independent(route.id));
    if (!reached || !this.#dial) throw new Error("Browser is offline.");
    return route;
  }

  async #use<T>(browser: string, run: (route: ConnectRouteRecord) => Promise<T>) {
    try {
      return await run(this.#route(browser));
    } catch (error) {
      if (statusOf(error) === 426) {
        this.#outdated = new Set([...this.#outdated, browser]);
        this.#notify();
      }
      throw error;
    }
  }

  /**
   * Whether input got lost with an earlier view of this control period. A new view cannot know
   * about it, and a WebView does not outlive a reconnect. Says so only once.
   */
  lostInput(remote: RemoteBrowserDescriptor, epoch: number | null) {
    const key = tabKey(remote);
    if (key === null) return false;
    const lost = this.#lostInputs.get(key) === epoch;
    this.#lostInputs.delete(key);
    return lost;
  }

  /** Every page of one Browser, whichever thread it belongs to. Opens and changes none of them. */
  catalog(browser: string) {
    return this.#use(browser, (route) => this.#connections.catalog(route));
  }

  /** Whether the person can open pages of their own there. */
  personalTabs(browser: string) {
    return this.#use(browser, (route) => this.#connections.capabilities(route)).then(
      ({ personalTabs }) => personalTabs,
    );
  }

  /** Opens a page that no agent sees. A retry with the same `ref` returns the same page. */
  openPersonal(browser: string, url: string, ref: string) {
    return this.#use(browser, (route) => this.#connections.personal(route, url, ref));
  }

  /** Lets one thread see a personal page, or no thread any more. Starts nothing there. */
  invite(
    page: Pick<BrowserCatalogTab, "remote" | "generation">,
    target: InvitedThread | null,
    ref: string,
  ) {
    return this.#use(page.remote.browser, (route) =>
      this.#connections.invite(route, page, target, ref),
    );
  }

  /** The page as Browser lists it now. An invitation changes its thread, never its tab. */
  async locate({ browser, worker }: RemoteBrowserDescriptor, tab: string) {
    const tabs = await this.catalog(browser);
    return tabs.find(({ remote }) => remote.worker === worker && remote.tab === tab);
  }

  closeTab(remote: RemoteBrowserDescriptor, environmentId: EnvironmentId) {
    return this.#use(remote.browser, (route) =>
      this.#connections.end(route, remote, environmentOf(remote, environmentId)),
    );
  }

  /** Closes agents' tabs that are still unused and says how many. Stops when Browser is out of reach. */
  async closeUnused(browser: string, pages: ReadonlyArray<BrowserCatalogTab>) {
    let closed = 0;
    try {
      // One at a time, because a channel takes only a few requests at once.
      for (const page of pages)
        if (await this.#use(browser, (route) => this.#connections.closeUnused(route, page)))
          closed++;
    } catch {
      // The caller reads the list again and sees what is left.
    }
    return closed;
  }

  /** Loads the address of a lost tab in a new one, in the same thread. A personal one is uninvited. */
  async reopenTab(remote: RemoteBrowserDescriptor): Promise<RemoteBrowserDescriptor> {
    const { tab, worker, peer, thread } = await this.#use(remote.browser, (route) =>
      this.#connections.reopen(route, remote),
    );
    return {
      browser: remote.browser,
      worker,
      peer,
      thread: ThreadId.make(thread),
      tab: PreviewTabId.make(tab),
    };
  }

  /** How a hand-back ended whose answer got lost. Only this device could make that very change. */
  async #released(
    remote: RemoteBrowserDescriptor,
    environmentId: EnvironmentId,
    { epoch, request }: PageChange & { readonly take: false },
  ) {
    for (const wait of RELEASE_CHECKS_MS) {
      await waitFor(wait);
      try {
        const { controller, generation, returned } = await this.#use(remote.browser, (route) =>
          this.#connections.record(route, remote, environmentOf(remote, environmentId)),
        );
        // It can still arrive as long as this period lasts, so nobody can tell yet.
        if (generation === epoch) break;
        // Browser remembers the request also after somebody else has taken the page again.
        const named = request !== undefined && returned === request;
        return { changed: named || (controller === "executor" && generation === epoch + 1) };
      } catch (error) {
        if (statusOf(error) === 410) return { changed: false };
      }
    }
    throw new Error("Browser did not say who has the page.");
  }

  /** Reads or changes the sites that Browser stays signed in to. */
  signIns(
    browser: string,
    action: KeptSignInsAction = "signIns",
    target?: { readonly site?: string; readonly keep?: boolean },
  ) {
    return this.#use(browser, (route) => this.#connections.signIns(route, action, target));
  }

  /** Reads or changes which logins Browser may take from 1Password. */
  onePassword(browser: string, request: OnePasswordRequest) {
    return this.#use(browser, (route) => this.#connections.signIns(route, "onePassword", request));
  }

  open(
    remote: RemoteBrowserDescriptor,
    environmentId: EnvironmentId,
    events: MediaEvents,
    /**
     * Receives the page to show next: a window this page opened, the page behind this one, or this
     * one after its invitation changed.
     */
    follow?: (page: BrowserCatalogTab) => void,
  ): BrowserTabStream {
    const connections = this.#connections;
    let id: string | null = null;
    let ended = false;
    let unconfirmed = 0;
    let confirmed: (() => void) | null = null;
    let sending = Promise.resolve();
    let changing: Promise<unknown> = Promise.resolve();
    const key = tabKey(remote);
    // Input without an answer, by the number of its command, with its control period.
    const inputs = new Map<unknown, number>();
    const lose = () => {
      for (const epoch of inputs.values()) if (key !== null) this.#lostInputs.set(key, epoch);
      inputs.clear();
    };

    const stop = () => {
      ended = true;
      lose();
      confirmed?.();
      const closing = id;
      id = null;
      // A page that changes hands in this moment does that first.
      if (closing !== null)
        void changing.then(() => connections.call("threadMediaClose", { id: closing }));
    };
    const end = (code: number) => {
      if (ended) return;
      stop();
      events.close(code, "");
    };

    const lead = async (tab: string) => {
      const page = await this.locate(remote, tab).catch(() => undefined);
      if (!ended && page && tabKey(page.remote) !== key) follow?.(page);
    };
    const gone = async (tab: string = remote.tab) => {
      await lead(tab);
      end(CLOSE_GONE);
    };

    const deliver = async (message: BrowserMessage) => {
      switch (message.type) {
        case "control":
          // The phone may always take over. Browser itself decides who controls the tab.
          return events.message(
            JSON.stringify({ ...message, canOperate: true, interactive: true, dialog: null }),
          );
        case "gecko":
          inputs.delete(message.id);
          return events.message(JSON.stringify(message));
        case "frame": {
          const { gecko, total, start, bytes } = message;
          inputs.delete(gecko);
          if (start) events.message(JSON.stringify({ type: "gecko", id: gecko, bytes: total }));
          unconfirmed++;
          events.message(bytes as Uint8Array<ArrayBuffer>);
          while (!ended && unconfirmed >= MAX_UNCONFIRMED) {
            await new Promise<void>((resolve) => (confirmed = resolve));
          }
          return;
        }
        case "opened":
          if (message.front) void lead(String(message.tabId));
          return;
        case "closed":
          if (message.code === CLOSE_FINISHED) return gone(String(message.opener));
          return message.code === CLOSE_GONE ? gone() : end(CLOSE_RETRY);
      }
    };

    const run = async () => {
      const opened = await this.#use(remote.browser, (route) =>
        connections.open(route, remote, {
          view: this,
          environmentId: environmentOf(remote, environmentId),
        }),
      );
      if (ended) return void connections.call("threadMediaClose", opened);
      ({ id } = opened);
      events.open();
      while (id !== null) {
        const { message } = await connections.call("threadMediaRead", { id });
        if (!ended && message) await deliver(message);
      }
    };
    void run().catch((error: unknown) => (statusOf(error) === 410 ? gone() : end(CLOSE_RETRY)));

    return {
      send: (data) => {
        if (typeof data !== "string") return;
        const input = JSON.parse(data) as {
          readonly type?: unknown;
          readonly id?: unknown;
          readonly epoch?: number;
          readonly command?: { readonly op?: string };
        };
        if (input.type === "gecko" && INPUTS.has(input.command?.op ?? "") && input.epoch)
          inputs.set(input.id, input.epoch);
        // The WebView hears a moment later that its stream has ended.
        if (ended) lose();
        if (id === null) return;
        if (input.type === "ack") {
          unconfirmed = Math.max(0, unconfirmed - 1);
          return confirmed?.();
        }
        if (input.type !== "gecko" && input.type !== "stay") return;
        sending = sending
          .then(async () => {
            if (id !== null) await connections.call("threadMediaSend", { id, data: input });
          })
          // Browser refused the input. The next control message shows the current state.
          .catch(() => {});
      },
      change: (change) => {
        const stream = id;
        if (stream === null) return Promise.resolve({ changed: false });
        const changed = sending.then(() =>
          connections.call("threadMediaControl", { id: stream, change }),
        );
        changing = changed.catch(() => {});
        return change.take
          ? changed
          : changed.catch(() => this.#released(remote, environmentId, change));
      },
      close: stop,
    };
  }
}

export const nostrekaBrowserTabs = new BrowserTabs();
