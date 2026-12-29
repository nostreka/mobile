import type { ConnectRouteRecord } from "./transport.d.mts";

export type DirectAddressKind = "lan" | "tailnet";

export interface DirectAddress {
  readonly host: string;
  readonly port: number;
  readonly kind: DirectAddressKind;
  readonly custom?: boolean;
}

export interface DirectTcpTransport {
  readonly kind: DirectAddressKind;
  readonly open: boolean;
  onpacket: ((packet: Uint8Array) => void) | null;
  onclose: (() => void) | null;
  send(packet: Uint8Array): boolean;
  close(): void;
}

export interface DirectTcpSocketLike {
  readonly destroyed: boolean;
  on(event: "open" | "data" | "error" | "close", fn: (...args: Array<unknown>) => void): void;
  off(event: "open" | "data" | "error" | "close", fn: (...args: Array<unknown>) => void): void;
  write(bytes: Uint8Array): void;
  destroy(): void;
}

export interface DirectDialOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly connectSocket?: (host: string, port: number, timeoutMs: number) => DirectTcpSocketLike;
}

export class LocalNetworkDeniedError extends Error {
  readonly localNetworkDenied: true;
  constructor(message?: string);
}

export function isLocalNetworkDeniedError(error: unknown): boolean;
export function isDirectTcpAvailable(): boolean;
export function classifyPrivateIp(ip: string): DirectAddressKind | null;
export function parseCustomAddress(raw: string): DirectAddress | null;
export function formatAddress(addr: Pick<DirectAddress, "host" | "port">): string;

export interface DirectOpenResult {
  readonly encrypt: CryptoKey;
  readonly decrypt: CryptoKey;
  readonly attachToken: string;
  readonly peerHello: Record<string, unknown>;
  readonly addresses: ReadonlyArray<DirectAddress>;
  readonly transport: DirectTcpTransport;
}

export interface DirectAttachResult {
  readonly addresses: ReadonlyArray<DirectAddress>;
  readonly transport: DirectTcpTransport;
}

export function dialDirectOpen(
  addr: DirectAddress,
  route: ConnectRouteRecord,
  clientHello: Record<string, unknown>,
  options?: DirectDialOptions,
): Promise<DirectOpenResult>;

export function dialDirectAttach(
  addr: DirectAddress,
  route: ConnectRouteRecord,
  token: string,
  options?: DirectDialOptions,
): Promise<DirectAttachResult>;
