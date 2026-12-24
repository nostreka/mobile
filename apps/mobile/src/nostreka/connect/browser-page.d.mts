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

export type KeptSignInsAction = "signIns" | "signOut" | "signOutAll" | "keepSignIns";

export interface BrowserTabConnections {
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
  reopen(route: ConnectRouteRecord, remote: RemoteBrowserDescriptor): Promise<string>;
  signIns(
    route: ConnectRouteRecord,
    action: KeptSignInsAction,
    target?: { readonly site?: string; readonly keep?: boolean },
  ): Promise<KeptSignIns>;
  call(method: "threadMediaClose", params: { readonly id: string }): Promise<void>;
  call(
    method: "threadMediaSend",
    params: { readonly id: string; readonly data: unknown },
  ): Promise<void>;
  call(
    method: "threadMediaRead",
    params: { readonly id: string },
  ): Promise<{ readonly message: BrowserMessage | null }>;
}

export function browserTabs(
  dial: (route: ConnectRouteRecord, options: ConnectChannelOpenOptions) => ConnectChannelLike,
): BrowserTabConnections;
