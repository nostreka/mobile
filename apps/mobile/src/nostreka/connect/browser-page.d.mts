import type { RemoteBrowserDescriptor } from "@t3tools/contracts";

import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectRouteRecord,
} from "./transport.d.mts";

export interface BrowserMessage {
  readonly type: "control" | "gecko" | "frame" | "opened" | "closed";
  readonly [field: string]: unknown;
}

/** What a Browser keeps. An older one has no `sites`, and is `available` only to stop sharing. */
export interface KeptSignIns {
  readonly available: boolean;
  readonly kept: boolean;
  readonly sites?: ReadonlyArray<string>;
}

/** What a Browser may use from 1Password. It never says the key or a user name. */
export type OnePassword =
  /** An older Browser. */
  | { readonly available: false }
  | {
      readonly available: true;
      readonly connected: boolean;
      readonly vaults: ReadonlyArray<string>;
      readonly sites: ReadonlyArray<{ readonly site: string; readonly title: string }>;
      readonly readAt: string | null;
      readonly requests: { readonly used: number; readonly limit: number };
      readonly pausedUntil: string | null;
      readonly problem: "key" | "limit" | "offline" | "empty" | null;
    };

/** Only `connect` and `refresh` make Browser ask 1Password. */
export type OnePasswordRequest =
  | { readonly action: "status" | "refresh" | "disconnect" }
  | { readonly action: "connect"; readonly key: string };

/** A tab as Browser keeps it. Every change of control raises `generation` by one. */
export interface BrowserTabRecord {
  readonly tab: string;
  readonly worker: string;
  readonly peer: string;
  readonly thread: string;
  readonly controller: "owner" | "executor";
  readonly generation: number;
  /** The request that the last hand-back answered. */
  readonly returned?: string;
}

/** Bound to the control period that the person had on screen. */
export type PageChange = { readonly epoch: number } & (
  | { readonly take: true; readonly private: boolean }
  | {
      readonly take: false;
      /** The question that this hand-back answers. The host answers it for the person. */
      readonly request?: string;
    }
);

export interface PageChangeResult {
  readonly changed: boolean;
  /** The person's last input did not arrive, so the page was not handed back. */
  readonly unsent?: true;
  /** Browser left the page where it was, for example during an update. */
  readonly kept?: true;
}

export type KeptSignInsAction = "signIns" | "signOut" | "signOutAll" | "keepSignIns";

export interface BrowserCatalogTab {
  readonly remote: RemoteBrowserDescriptor;
  readonly environmentId: string;
  /** The person's own page, also while a thread is invited to it. */
  readonly personal: boolean;
  readonly generation: number;
  readonly title: string;
  readonly origin: string;
  readonly private: boolean;
  readonly controller: "you" | "agent" | "another-viewer";
  readonly edited: boolean;
  readonly idle: number;
  /** An agent's tab that nobody uses any more. An older Browser never says so. */
  readonly canCloseUnused: boolean;
}

/** The one thread that sees a personal page. */
export interface InvitedThread {
  readonly peer: string;
  readonly environment: string;
  readonly thread: string;
}

export interface BrowserTabConnections {
  catalog(
    route: ConnectRouteRecord,
    options?: { readonly background?: boolean },
  ): Promise<ReadonlyArray<BrowserCatalogTab>>;
  capabilities(
    route: ConnectRouteRecord,
    options?: { readonly background?: boolean },
  ): Promise<{ readonly personalTabs: boolean }>;
  /** The same `ref` returns the same page. */
  personal(route: ConnectRouteRecord, url: string, ref: string): Promise<BrowserCatalogTab>;
  /** Without a target nobody is invited any more. */
  invite(
    route: ConnectRouteRecord,
    page: Pick<BrowserCatalogTab, "remote" | "generation">,
    target: InvitedThread | null,
    ref: string,
  ): Promise<BrowserCatalogTab>;
  /** Whether the open channel of this route works without Connect. */
  independent(id: string): boolean;
  sync(routes: ReadonlyArray<ConnectRouteRecord>): void;
  close(): void;
  open(
    route: ConnectRouteRecord,
    remote: RemoteBrowserDescriptor,
    options: { readonly view: object; readonly environmentId: string },
  ): Promise<{ readonly id: string }>;
  end(
    route: ConnectRouteRecord,
    remote: RemoteBrowserDescriptor,
    environmentId: string,
  ): Promise<void>;
  /** Whether Browser closed it. It keeps a tab that somebody uses again. */
  closeUnused(route: ConnectRouteRecord, page: BrowserCatalogTab): Promise<boolean>;
  record(
    route: ConnectRouteRecord,
    remote: RemoteBrowserDescriptor,
    environmentId: string,
  ): Promise<BrowserTabRecord>;
  reopen(route: ConnectRouteRecord, remote: RemoteBrowserDescriptor): Promise<BrowserTabRecord>;
  signIns(
    route: ConnectRouteRecord,
    action: KeptSignInsAction,
    target?: { readonly site?: string; readonly keep?: boolean },
  ): Promise<KeptSignIns>;
  signIns(
    route: ConnectRouteRecord,
    action: "onePassword",
    target: OnePasswordRequest,
  ): Promise<OnePassword>;
  call(method: "threadMediaClose", params: { readonly id: string }): Promise<void>;
  call(
    method: "threadMediaSend",
    params: { readonly id: string; readonly data: unknown },
  ): Promise<void>;
  call(
    method: "threadMediaControl",
    params: { readonly id: string; readonly change: PageChange },
  ): Promise<PageChangeResult>;
  call(
    method: "threadMediaRead",
    params: { readonly id: string },
  ): Promise<{ readonly message: BrowserMessage | null }>;
}

export function browserTabs(
  dial: (
    route: ConnectRouteRecord,
    options: ConnectChannelOpenOptions,
    extra?: { readonly background?: boolean },
  ) => ConnectChannelLike,
): BrowserTabConnections;
