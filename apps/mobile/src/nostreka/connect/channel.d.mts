import type { DirectAddress, DirectAddressKind, DirectTcpTransport } from "./direct-tcp.d.mts";
import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectChannelPath,
  ConnectRouteRecord,
} from "./transport.d.mts";

export interface EncryptedChannelLink {
  id?: number;
  readonly nonce: string;
  readonly route: string;
  readonly operator?: boolean;
  readonly tcpOnly?: boolean;
  alive(): boolean;
  /** Whether this channel works without Connect. */
  independent?(): boolean;
  stop(code?: number, reason?: string, retryAt?: number): void;
  signal(data: string): void;
  forward(packet: Uint8Array): void;
  useRelay(want: boolean): void;
  /** Both ends keep the channel while the recipient has no connection. */
  resumes?: boolean;
  live?: () => boolean;
  opened?: () => boolean;
  unanswered?: () => boolean;
  /** Whether confirmed keys and a direct path carry this channel. */
  direct?: () => boolean;
  receive?: (packet: Uint8Array) => void;
  connected?: (nonce: string) => void;
  signaled?: (data: string) => void;
  relayed?: (value: boolean) => void;
  limited?: (retryAt: number) => void;
  finish?: (code?: number, reason?: string, retryAt?: number) => void;
}

export function encryptedChannel(
  route: ConnectRouteRecord,
  link: EncryptedChannelLink,
  options: ConnectChannelOpenOptions,
): ConnectChannelLike;

export interface DirectTcpChannelOptions {
  readonly encrypt: CryptoKey;
  readonly decrypt: CryptoKey;
  readonly attachToken: string;
  readonly peerHello?: Record<string, unknown>;
  readonly transport: DirectTcpTransport;
  readonly kind?: DirectAddressKind;
  readonly onopen?: (channel: ConnectChannelLike) => void | Promise<void>;
  readonly onclose?: (code?: number, reason?: string, retryAt?: number) => void;
  readonly onpath?: (path: ConnectChannelPath) => void;
  readonly onDirectAddresses?: (addresses: ReadonlyArray<DirectAddress>) => void;
}

export function directTcpChannel(
  route: ConnectRouteRecord,
  options: DirectTcpChannelOptions,
): ConnectChannelLike;
