import type { DirectAddress, DirectAddressKind, DirectTcpTransport } from "./direct-tcp.d.mts";

export type ConnectChannelPath = "lan" | "tailnet" | "direct" | "relay";

export function encode(bytes: ArrayBuffer | Uint8Array): string;
export function decode(value: string): Uint8Array<ArrayBuffer>;

/** Bytes by service since the last take. */
export function takeTraffic(): Record<string, { readonly direct: number; readonly relay: number }>;

/** The owner's signed order to cut a device off. It holds no secret. */
export interface OwnerBlock {
  readonly instance: string;
  readonly owner: string;
  readonly target: string;
  readonly publicKey: string;
  readonly signature: string;
}

export interface ConnectChannelLike {
  readonly binary: boolean;
  readonly path: ConnectChannelPath | undefined;
  readonly attachToken?: string | null;
  readonly active: boolean;
  /** Whether this channel continues without Connect. */
  readonly independent?: boolean;
  expires: number;
  onmessage: ((message: unknown) => void) | null;
  onbinary: ((id: number | string, bytes: Uint8Array) => void | Promise<void>) | null;
  onDirectAddresses?: ((addresses: ReadonlyArray<DirectAddress>) => void) | null;
  readonly limitedUntil?: number;
  recordUse?(): void;
  attachTcp?(transport: DirectTcpTransport, kind?: DirectAddressKind): boolean;
  onclose: ((code?: number) => void) | null;
  close(): void;
  relayOnly(value: boolean): void;
  /** Whether the host saved the block. False when it can't, or when this channel needs Connect. */
  blockDevice?(block: OwnerBlock): Promise<boolean>;
  send(value: unknown): Promise<void>;
  sendBinary(id: number | string, bytes: Uint8Array): Promise<void>;
}

export interface ConnectRouteRecord {
  readonly id: string;
  readonly host: string;
  readonly device: string;
  readonly service: "host" | "tet" | "tools" | "guidance" | "manage" | "storage" | "browser";
  readonly side: "host" | "device";
  readonly mode: "control" | "offline";
  readonly origin: string;
  readonly stun?: string;
  readonly secret: string;
  readonly token: string;
  readonly expires?: number;
  readonly web?: boolean;
  readonly desktop?: boolean;
  readonly session?: boolean;
  readonly sessionManage?: 1;
  readonly backupWriter?: boolean;
  readonly fleetUnlocked?: boolean;
  /** The sealed assignment of a Browser route. */
  readonly browser?: {
    readonly scope: "owner" | "executor";
    readonly session?: "web" | "mobile";
    readonly generation: number;
  };
}

export interface ConnectControlLike {
  readonly active: boolean;
  readonly version: string | number | undefined;
  open(
    route: ConnectRouteRecord,
    options?: ConnectChannelOpenOptions,
    offer?: number,
  ): ConnectChannelLike;
  /** When the connection was lost, while its channels wait for the next one. */
  readonly waiting?: number | null;
  /** Looks for a new connection unless Connect answers within `ms`, or at once while waiting. */
  probe(ms?: number): void;
  close(): void;
  /** Gives up the connection, but not the channels that work without it. */
  release?(): void;
  hint(service: string): void;
  subscribe(ids: ReadonlyArray<string>): void;
}

export interface ConnectChannelOpenOptions {
  readonly control?: ConnectControlLike;
  readonly offer?: number;
  readonly Peer?: null | (new (...args: ReadonlyArray<unknown>) => unknown);
  readonly onopen?: (channel: ConnectChannelLike) => void | Promise<void>;
  readonly onclose?: (code?: number, reason?: string, retryAt?: number) => void;
  readonly onpath?: (path: ConnectChannelPath) => void;
  readonly onDirectAddresses?: (addresses: ReadonlyArray<DirectAddress>) => void;
  readonly brief?: boolean;
  readonly background?: boolean;
}

export function connectRoute(
  route: ConnectRouteRecord,
  options?: ConnectChannelOpenOptions,
): ConnectChannelLike;

/** Fills in the lists that the sender left out or shortened, from the ones named in the request. */
export function joinParts<T extends object>(base: T | null | undefined, answer: T): T;
