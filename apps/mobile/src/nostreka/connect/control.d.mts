import type { ConnectControlLike } from "./transport.d.mts";

export interface ControlWebSocketLike {
  readyState: number;
  binaryType: string;
  readonly bufferedAmount?: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export type ControlWebSocketConstructor = new (
  url: string,
  protocols?: string | Array<string>,
) => ControlWebSocketLike;

export interface ConnectAttachInfo {
  readonly wire: number;
  readonly ticket: string;
  readonly relay: string;
}

export interface AttachControlOptions {
  readonly services?: ReadonlyArray<string>;
  readonly web?: boolean;
  readonly sessionManage?: 1;
  readonly signal?: AbortSignal;
  readonly onchange?: (control: ConnectControlLike) => void;
  readonly onoffer?: (
    id: string,
    channel: number,
    control: ConnectControlLike,
  ) => void | Promise<void>;
  readonly onlost?: (code: number | undefined, control: ConnectControlLike) => void;
  readonly onhint?: (id: string, control: ConnectControlLike) => void;
  /** Connect counts this session as used now. */
  readonly onuse?: () => void;
  readonly onwatch?: (services: ReadonlyArray<string>, control: ConnectControlLike) => void;
  /** The connection was lost while its channels wait for the next one, or is back. */
  readonly onwaiting?: (waiting: boolean, control: ConnectControlLike) => void;
  readonly canOpen?: () => boolean;
  readonly WebSocket?: ControlWebSocketConstructor;
}

export function attachControl(
  origin: string,
  info: ConnectAttachInfo,
  options?: AttachControlOptions,
): Promise<ConnectControlLike>;
