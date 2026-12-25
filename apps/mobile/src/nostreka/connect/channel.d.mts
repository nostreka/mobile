import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectRouteRecord,
} from "./transport.d.mts";

export interface EncryptedChannelLink {
  id?: number;
  readonly nonce: string;
  readonly route: string;
  readonly operator?: boolean;
  alive(): boolean;
  stop(code?: number, reason?: string, retryAt?: number): void;
  signal(data: string): void;
  forward(packet: Uint8Array): void;
  useRelay(want: boolean): void;
  /** Both ends keep the channel while the recipient has no connection. */
  resumes?: boolean;
  live?: () => boolean;
  opened?: () => boolean;
  unanswered?: () => boolean;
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
