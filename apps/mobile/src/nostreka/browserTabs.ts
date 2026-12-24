import type { EnvironmentId, RemoteBrowserDescriptor } from "@t3tools/contracts";

import {
  browserTabs,
  type BrowserMessage,
  type KeptSignInsAction,
} from "./connect/browser-page.mjs";
import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectRouteRecord,
} from "./connect/transport.d.mts";
import type { MediaEvents, MediaStream } from "./mediaChannel";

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

const statusOf = (error: unknown) => (error as { readonly status?: unknown } | null)?.status;

/**
 * Tabs in the owner's Browser. The phone reaches Browser over its own Connect channel; the work
 * host only names the tab. A stream speaks the format of a host's media stream, so the WebView
 * shows both alike.
 */
export class BrowserTabs {
  readonly #listeners = new Set<() => void>();
  readonly #connections = browserTabs((route, options) => this.#connect(route, options));
  #routes = new Map<string, ConnectRouteRecord>();
  #browsers: ReadonlyArray<string> | null = null;
  #outdated: ReadonlySet<string> = new Set();
  #supported = false;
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
    if (!route || route.mode === "offline" || !this.#dial) throw new Error("Browser is offline.");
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

  closeTab(remote: RemoteBrowserDescriptor, environmentId: EnvironmentId) {
    return this.#use(remote.browser, (route) =>
      this.#connections.end(route, remote, environmentId),
    );
  }

  /** Loads the address of a lost tab in a new one and returns its id. */
  reopenTab(remote: RemoteBrowserDescriptor) {
    return this.#use(remote.browser, (route) => this.#connections.reopen(route, remote));
  }

  /** Reads or changes the sites that Browser stays signed in to. */
  signIns(
    browser: string,
    action: KeptSignInsAction = "signIns",
    target?: { readonly site?: string; readonly keep?: boolean },
  ) {
    return this.#use(browser, (route) => this.#connections.signIns(route, action, target));
  }

  open(
    remote: RemoteBrowserDescriptor,
    environmentId: EnvironmentId,
    events: MediaEvents,
    /** Receives the tab to show next: a window this page opened, or the page behind this one. */
    follow?: (tabId: string) => void,
  ): MediaStream {
    const connections = this.#connections;
    let id: string | null = null;
    let ended = false;
    let unconfirmed = 0;
    let confirmed: (() => void) | null = null;
    let sending = Promise.resolve();

    const stop = () => {
      ended = true;
      confirmed?.();
      if (id !== null) void connections.call("threadMediaClose", { id });
      id = null;
    };
    const end = (code: number) => {
      if (ended) return;
      stop();
      events.close(code, "");
    };

    const deliver = async (message: BrowserMessage) => {
      switch (message.type) {
        case "control":
          // The phone may always take over. Browser itself decides who controls the tab.
          return events.message(
            JSON.stringify({ ...message, canOperate: true, interactive: true, dialog: null }),
          );
        case "gecko":
          return events.message(JSON.stringify(message));
        case "frame": {
          const { gecko, total, start, bytes } = message;
          if (start) events.message(JSON.stringify({ type: "gecko", id: gecko, bytes: total }));
          unconfirmed++;
          events.message(bytes as Uint8Array<ArrayBuffer>);
          while (!ended && unconfirmed >= MAX_UNCONFIRMED) {
            await new Promise<void>((resolve) => (confirmed = resolve));
          }
          return;
        }
        case "opened":
          if (message.front) follow?.(String(message.tabId));
          return;
        case "closed":
          if (message.code === CLOSE_FINISHED) {
            follow?.(String(message.opener));
            return end(CLOSE_GONE);
          }
          return end(message.code === CLOSE_GONE ? CLOSE_GONE : CLOSE_RETRY);
      }
    };

    const run = async () => {
      const opened = await this.#use(remote.browser, (route) =>
        connections.open(route, remote, { view: this, environmentId }),
      );
      if (ended) return void connections.call("threadMediaClose", opened);
      ({ id } = opened);
      events.open();
      while (id !== null) {
        const { message } = await connections.call("threadMediaRead", { id });
        if (!ended && message) await deliver(message);
      }
    };
    void run().catch((error: unknown) => end(statusOf(error) === 410 ? CLOSE_GONE : CLOSE_RETRY));

    return {
      send: (data) => {
        if (id === null || typeof data !== "string") return;
        const input = JSON.parse(data) as { readonly type?: unknown };
        if (input.type === "ack") {
          unconfirmed = Math.max(0, unconfirmed - 1);
          return confirmed?.();
        }
        if (!["gecko", "takeControl", "releaseControl", "stay"].includes(String(input.type)))
          return;
        sending = sending
          .then(async () => {
            if (id !== null) await connections.call("threadMediaSend", { id, data: input });
          })
          // Browser refused the input. The next control message shows the current state.
          .catch(() => {});
      },
      close: stop,
    };
  }
}

export const nostrekaBrowserTabs = new BrowserTabs();
