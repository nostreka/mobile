// SPDX-License-Identifier: MPL-2.0
// The client half of the media channel, adapted from nostreka/nostreka@be7588b (shared/remote.mjs).
// The host mints the media ticket and holds the socket; this side only names a tab or a device.
import type { DevicePlatform } from "@t3tools/contracts";

export interface MediaDevice {
  readonly hostId?: string;
  readonly deviceId: string;
  readonly platform: DevicePlatform;
}

export type MediaInput =
  | {
      readonly threadId: string;
      readonly tabId: string;
      readonly interactive: boolean;
      readonly maxWidth: number;
      readonly maxHeight: number;
      /** Lets a host whose browser is Firefox answer; a Chromium host ignores it. */
      readonly render: "gecko-v1";
    }
  | MediaDevice;

export interface MediaEvents {
  readonly open: () => void;
  readonly message: (data: string | Uint8Array<ArrayBuffer>) => void;
  /** The host or the connection ended the stream; 1006 when it gave no reason. */
  readonly close: (code: number, reason: string) => void;
}

export interface MediaStream {
  readonly send: (data: string | Uint8Array) => void;
  /** Ends the host's stream. No event follows. */
  readonly close: () => void;
}

interface MediaReply {
  readonly error?: boolean;
  readonly open?: boolean;
  readonly mediaControl?: string;
  readonly size?: number;
  readonly close?: { readonly code?: number; readonly reason?: string };
}

export interface MediaHandler {
  (reply: MediaReply | null): void;
  write?: (bytes: Uint8Array) => void;
}

/** One exchange on the host's channel. */
export interface MediaLink {
  readonly id: number;
  /** False on a closed channel and on a host that never answers media requests. */
  readonly available: boolean;
  readonly handlers: Map<number, MediaHandler>;
  readonly send: (message: Record<string, unknown>) => Promise<void>;
  readonly encode: (bytes: Uint8Array) => string;
}

const MAX_MEDIA_BYTES = 8 * 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 32 * 1024 * 1024;
// The host allows the device this long too. Each piece starts the wait again.
const SCREENSHOT_IDLE_MS = 30_000;
const HEADER_BYTES = 5;
const utf8 = new TextDecoder("utf-8", { fatal: true });

export function openMediaStream(
  { id, available, handlers, send, encode }: MediaLink,
  input: MediaInput,
  events: MediaEvents,
): MediaStream {
  if (!available) {
    events.close(1006, "");
    return { send: () => {}, close: () => {} };
  }
  let opened = false;
  let text = false;
  let message: Uint8Array<ArrayBuffer> | null = null;
  let filled = 0;
  let pending = 0;

  const tellHost = () => void send({ id, close: true }).catch(() => {});
  const end = (code: number, reason = "") => {
    if (handlers.delete(id)) events.close(code, reason);
  };
  const fault = () => {
    tellHost();
    end(1006);
  };

  const handle: MediaHandler = (reply) => {
    if (reply?.open === true && !opened) {
      opened = true;
      events.open();
    } else if (opened && typeof reply?.mediaControl === "string") {
      events.message(reply.mediaControl);
    } else {
      const { code, reason } = reply?.close ?? {};
      end(typeof code === "number" ? code : 1006, typeof reason === "string" ? reason : "");
    }
  };
  // A message's first piece starts with its kind (1 for text) and its length.
  handle.write = (bytes) => {
    if (!opened) return fault();
    let piece = bytes;
    if (message === null) {
      if (piece.byteLength < HEADER_BYTES || piece[0]! > 1) return fault();
      const length = new DataView(piece.buffer, piece.byteOffset).getUint32(1);
      if (length > MAX_MEDIA_BYTES) return fault();
      text = piece[0] === 1;
      message = new Uint8Array(length);
      filled = 0;
      piece = piece.subarray(HEADER_BYTES);
    }
    if (filled + piece.byteLength > message.byteLength) return fault();
    message.set(piece, filled);
    filled += piece.byteLength;
    if (filled < message.byteLength) return;
    const complete = message;
    message = null;
    if (!text) return events.message(complete);
    let decoded: string;
    try {
      decoded = utf8.decode(complete);
    } catch {
      return fault();
    }
    events.message(decoded);
  };
  handlers.set(id, handle);
  void send({ id, media: input }).catch(() => end(1006));

  return {
    send: (data) => {
      if (!opened || !handlers.has(id)) return;
      const size = data.length;
      pending += size;
      if (pending > MAX_MEDIA_BYTES) return fault();
      void send(
        typeof data === "string" ? { id, send: data } : { id, sendBytes: encode(data) },
      ).then(() => {
        pending -= size;
      }, fault);
    },
    close: () => {
      if (!handlers.delete(id)) return;
      tellHost();
    },
  };
}

export function requestScreenshot(
  { id, available, handlers, send }: MediaLink,
  device: MediaDevice,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    if (!available) return reject(new Error("Screenshots are unavailable on this host."));
    const parts: Array<Uint8Array> = [];
    let size = 0;
    const finish = (settle: () => void) => {
      if (!handlers.delete(id)) return;
      clearTimeout(idle);
      signal.removeEventListener("abort", stop);
      settle();
    };
    const stop = () => {
      void send({ id, abort: true }).catch(() => {});
      finish(() => reject(signal.aborted ? signal.reason : new Error("Screenshot failed.")));
    };
    let idle = setTimeout(stop, SCREENSHOT_IDLE_MS);
    const handle: MediaHandler = (reply) =>
      finish(() => {
        if (!reply || reply.error || reply.size !== size) {
          return reject(new Error("The screenshot is unavailable."));
        }
        const image = new Uint8Array(size);
        let offset = 0;
        for (const part of parts) {
          image.set(part, offset);
          offset += part.byteLength;
        }
        resolve(image);
      });
    handle.write = (bytes) => {
      size += bytes.byteLength;
      if (size > MAX_SCREENSHOT_BYTES) return stop();
      parts.push(bytes.slice());
      clearTimeout(idle);
      idle = setTimeout(stop, SCREENSHOT_IDLE_MS);
    };
    handlers.set(id, handle);
    signal.addEventListener("abort", stop, { once: true });
    void send({ id, screenshot: device }).catch(stop);
  });
}
