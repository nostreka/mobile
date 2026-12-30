import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import type * as Socket from "effect/socket/Socket";
import { Gunzip } from "fflate";

import type { ConnectChannelLike } from "./connect/transport.d.mts";
import {
  openMediaStream,
  requestScreenshot,
  type MediaDevice,
  type MediaEvents,
  type MediaInput,
  type MediaStream,
} from "./mediaChannel";

const DEFAULT_ORIGIN = "https://remote.invalid";
const PIECE_BYTES = 192 * 1024;
const BINARY_PIECE_BYTES = 48 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = PROVIDER_SEND_TURN_MAX_FILE_BYTES;

const T3_DESCRIPTOR_PATH = "/.well-known/t3/environment";
const SESZAT_DESCRIPTOR_PATH = "/.well-known/seszat/environment";
export const T3_ORCHESTRATION_HEADER = "x-t3-orchestration-protocol";
export const SESZAT_ORCHESTRATION_HEADER = "x-seszat-orchestration-protocol";

const FORWARDED_HEADERS = [
  "accept",
  SESZAT_ORCHESTRATION_HEADER,
  "range",
  "if-none-match",
  "if-range",
  "content-type",
] as const;

const JSON_POST_PATH = /^\/api\/(projects\/mutate|pull-requests\/diff)$/;
const UPLOAD_PATH = /^\/api\/attachments\/upload\/([\w-]+)\.[\w-]+$/;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

export function base64ToBytes(encoded: string): Uint8Array<ArrayBuffer> {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function estimateBase64Bytes(base64: string): number {
  const trimmed = base64.trim();
  const padding = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0;
  return Math.floor((trimmed.length * 3) / 4) - padding;
}

function concatUint8Arrays(
  parts: ReadonlyArray<Uint8Array>,
  totalSize: number,
): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(totalSize);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

const GUNZIP_SLICE_BYTES = 16 * 1024;

export function decompressGzipBase64ToText(
  encoded: string,
  maxOutputBytes: number = MAX_FILE_BYTES,
): string {
  const compressed = base64ToBytes(encoded);
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  const gunzip = new Gunzip((chunk) => {
    total += chunk.byteLength;
    if (total > maxOutputBytes) {
      throw new Error("Decompressed response exceeds maximum size.");
    }
    if (chunk.byteLength > 0) {
      chunks.push(chunk.slice());
    }
  });
  if (compressed.byteLength === 0) {
    gunzip.push(compressed, true);
  } else {
    for (let offset = 0; offset < compressed.byteLength; offset += GUNZIP_SLICE_BYTES) {
      const end = Math.min(offset + GUNZIP_SLICE_BYTES, compressed.byteLength);
      gunzip.push(compressed.subarray(offset, end), end >= compressed.byteLength);
    }
  }
  return utf8Decoder.decode(concatUint8Arrays(chunks, total));
}

async function sendBytesOverChannel(
  channel: ConnectChannelLike,
  id: number,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<void> {
  for (let i = 0; i < bytes.byteLength; i += BINARY_PIECE_BYTES) {
    if (signal?.aborted) throw signal.reason ?? new Error("Aborted.");
    await channel.sendBinary(id, bytes.subarray(i, i + BINARY_PIECE_BYTES));
  }
}

async function sendBase64FileOverChannel(
  channel: ConnectChannelLike,
  id: number,
  base64: string,
  signal?: AbortSignal,
): Promise<void> {
  const size = estimateBase64Bytes(base64);
  if (size > MAX_FILE_BYTES) throw new Error("Attachment too large.");
  const charsPerChunk = (BINARY_PIECE_BYTES / 3) * 4;
  for (let i = 0; i < base64.length; i += charsPerChunk) {
    const piece = base64ToBytes(base64.slice(i, i + charsPerChunk));
    await sendBytesOverChannel(channel, id, piece, signal);
  }
}

export function rewriteOutgoingPath(pathname: string): string {
  return pathname === T3_DESCRIPTOR_PATH ? SESZAT_DESCRIPTOR_PATH : pathname;
}

export function extractAndRewriteHeaders(
  rawHeaders: HeadersInit | Headers | undefined,
): Record<string, string> {
  const normalized = new Map<string, string>();
  if (rawHeaders !== undefined) {
    const entries: Array<[string, string]> = [];
    if (rawHeaders instanceof Headers) {
      rawHeaders.forEach((value, key) => entries.push([key, value]));
    } else if (Array.isArray(rawHeaders)) {
      for (const [key, value] of rawHeaders) entries.push([key, value]);
    } else {
      for (const [key, value] of Object.entries(rawHeaders)) {
        if (typeof value === "string") entries.push([key, value]);
      }
    }
    for (const [key, value] of entries) {
      const lower = key.toLowerCase();
      const targetKey = lower === T3_ORCHESTRATION_HEADER ? SESZAT_ORCHESTRATION_HEADER : lower;
      normalized.set(targetKey, value);
    }
  }
  const picked: Record<string, string> = {};
  for (const name of FORWARDED_HEADERS) {
    const value = normalized.get(name);
    if (value !== undefined) picked[name] = value;
  }
  return picked;
}

async function readBodyBytes(
  body: BodyInit | null | undefined,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (body === undefined || body === null) return null;
  if (typeof body === "string") {
    const encoded = utf8Encoder.encode(body);
    if (encoded.byteLength > maxBytes) throw new TypeError("fetch failed");
    return encoded as Uint8Array<ArrayBuffer>;
  }
  if (body instanceof ArrayBuffer) {
    if (body.byteLength > maxBytes) throw new TypeError("fetch failed");
    return new Uint8Array(body.slice(0));
  }
  if (ArrayBuffer.isView(body)) {
    if (body.byteLength > maxBytes) throw new TypeError("fetch failed");
    const copy = new Uint8Array(body.byteLength);
    copy.set(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
    return copy;
  }
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    const buf = await body.arrayBuffer();
    if (buf.byteLength > maxBytes) throw new TypeError("fetch failed");
    return new Uint8Array(buf);
  }
  if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) {
    const reader = body.getReader();
    const parts: Array<Uint8Array> = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return concatUint8Arrays(parts, size);
        if (!(value instanceof Uint8Array)) throw new TypeError("fetch failed");
        size += value.byteLength;
        if (size > maxBytes) throw new TypeError("fetch failed");
        if (value.byteLength > 0) parts.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  throw new TypeError("Unsupported request body type.");
}

export interface RemoteHostHello {
  readonly notifications?: boolean;
  readonly environmentId: string;
  readonly name: string;
  readonly threadRead?: boolean;
  readonly dictation?: boolean;
  readonly media?: boolean;
  readonly person?: { readonly subject: string; readonly expiresAt?: number };
}

export interface RemoteTetHello {
  readonly notifications?: boolean;
  readonly owner: string;
  readonly homeEnvironmentId: string;
}

export interface RemoteBytesResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface RemoteSocketLike extends Socket.WebSocketLike {
  readonly url: string;
  binaryType: string;
  onopen: ((event: Socket.WebSocketEvent) => void) | null;
  onmessage: ((event: Socket.WebSocketEvent) => void) | null;
  onerror: ((event: Socket.WebSocketEvent) => void) | null;
  onclose: ((event: Socket.WebSocketEvent) => void) | null;
}

export interface HostLoad {
  readonly sampledAt: number;
  readonly cpuUtilization: number | null;
  readonly availableMemoryBytes: number;
  readonly totalMemoryBytes: number;
}

interface NotificationSource {
  readonly notificationKey?: (publicKey: string, kinds: readonly string[]) => Promise<void>;
}

export type RemoteThreadResourceInput =
  | { readonly threadId: string; readonly kind: "changes" }
  | {
      readonly threadId: string;
      readonly kind: "diff";
      readonly locationId: string | null;
      readonly rangeId: string | null;
      readonly path?: string;
    }
  | { readonly threadId: string; readonly kind: "list"; readonly directoryPath: string }
  | { readonly threadId: string; readonly kind: "search"; readonly query: string }
  | { readonly threadId: string; readonly kind: "file"; readonly path: string }
  | {
      readonly threadId: string;
      readonly kind: "image";
      readonly path: string;
      readonly inline: boolean;
    }
  | { readonly threadId: string; readonly kind: "download"; readonly path: string };

export interface RemoteHostClient extends NotificationSource {
  readonly kind: "host";
  readonly channel: ConnectChannelLike;
  readonly origin: string;
  readonly environmentId: string;
  readonly name: string;
  readonly person?: RemoteHostHello["person"];
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  readonly fetchBytes: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<RemoteBytesResponse>;
  readonly connectSocket: (address: string, browser?: unknown) => RemoteSocketLike;
  readonly openMedia: (input: MediaInput, events: MediaEvents) => MediaStream;
  readonly deviceScreenshot: (
    device: MediaDevice,
    signal: AbortSignal,
  ) => Promise<Uint8Array<ArrayBuffer>>;
  /** Null when the host has no reading. */
  readonly hostLoad: (signal?: AbortSignal) => Promise<HostLoad | null>;
  /** Reads one thread's files and Git changes. Absent when the host does not offer it to this device. */
  readonly readThreadResource?: (
    input: RemoteThreadResourceInput,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  /** Absent for anyone but the computer's owner, and on hosts without it. Decoded by dictation.ts. */
  readonly dictation?: {
    readonly state: (signal: AbortSignal) => Promise<unknown>;
    /** 16 kHz mono 16-bit samples. */
    readonly transcribe: (
      samples: Uint8Array<ArrayBuffer>,
      signal: AbortSignal,
    ) => Promise<unknown>;
  };
  readonly close: () => void;
}

export interface TetFileInput {
  readonly reuse?: { itemId: string; revisionId: string };
  readonly name: string;
  readonly mime: string;
  readonly base64: string;
}

export interface TetCallRequest {
  readonly method: string;
  readonly spaceId: string;
  readonly params?: Record<string, unknown>;
}

export interface TetCallResult<T = unknown> {
  readonly status: number;
  readonly data: T;
}

export interface RemoteTetClient extends NotificationSource {
  readonly kind: "tet";
  readonly channel: ConnectChannelLike;
  readonly owner: string;
  readonly homeEnvironmentId: string;
  readonly contactOnly: true;
  readonly request: <T = unknown>(
    call: TetCallRequest,
    signal?: AbortSignal,
  ) => Promise<TetCallResult<T>>;
  readonly close: () => void;
}

export type RemoteClientResult =
  | { readonly host: RemoteHostClient; readonly tet?: undefined }
  | { readonly tet: RemoteTetClient; readonly host?: undefined };

export interface CreateRemoteClientOptions {
  readonly origin?: string;
  readonly gzip?: boolean;
  readonly signal?: AbortSignal;
}

interface WireMessage {
  readonly id?: number;
  readonly error?: boolean;
  readonly ok?: boolean;
  readonly host?: RemoteHostHello;
  readonly tet?: RemoteTetHello;
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly body?: string;
  readonly bodyGzip?: string;
  readonly start?: { readonly status: number; readonly headers?: Record<string, string> };
  readonly chunk?: string;
  readonly end?: boolean;
  readonly size?: number;
  readonly open?: boolean;
  readonly browserOpening?: string;
  readonly message?: string;
  readonly messageGzip?: string;
  readonly close?: { readonly code?: number; readonly reason?: string };
  readonly data?: Record<string, unknown>;
  readonly sample?: HostLoad | null;
  readonly value?: unknown;
}

interface ExchangeHandler {
  (reply: WireMessage | null): void;
  write?: (bytes: Uint8Array) => void;
}

type SocketEventName = "open" | "message" | "error" | "close";

class ChannelWebSocket implements RemoteSocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState: number = ChannelWebSocket.CONNECTING;
  binaryType = "blob";

  onopen: ((event: Socket.WebSocketEvent) => void) | null = null;
  onmessage: ((event: Socket.WebSocketEvent) => void) | null = null;
  onerror: ((event: Socket.WebSocketEvent) => void) | null = null;
  onclose: ((event: Socket.WebSocketEvent) => void) | null = null;

  readonly #listeners = new Map<
    SocketEventName,
    Array<{ readonly listener: (event: Socket.WebSocketEvent) => void; readonly once: boolean }>
  >();
  readonly #onSend: (data: string) => void;
  readonly #onClose: () => void;

  constructor(url: string, onSend: (data: string) => void, onClose: () => void) {
    this.url = url;
    this.#onSend = onSend;
    this.#onClose = onClose;
  }

  addEventListener(
    type: SocketEventName,
    listener: (event: Socket.WebSocketEvent) => void,
    options?: { readonly once?: boolean },
  ): void {
    const entries = this.#listeners.get(type) ?? [];
    if (entries.some((entry) => entry.listener === listener)) return;
    entries.push({ listener, once: options?.once === true });
    this.#listeners.set(type, entries);
  }

  removeEventListener(
    type: SocketEventName,
    listener: (event: Socket.WebSocketEvent) => void,
  ): void {
    const entries = this.#listeners.get(type);
    if (entries === undefined) return;
    this.#listeners.set(
      type,
      entries.filter((entry) => entry.listener !== listener),
    );
  }

  send(data: string | Uint8Array<ArrayBuffer>): void {
    if (this.readyState !== ChannelWebSocket.OPEN) {
      throw new Error("InvalidStateError: The socket is not open.");
    }
    if (typeof data !== "string") {
      throw new TypeError("Only text frames are relayed.");
    }
    this.#onSend(data);
  }

  close(): void {
    if (this.readyState >= ChannelWebSocket.CLOSING) return;
    this.#onClose();
    this.finish(1000, "");
  }

  markOpen(): void {
    if (this.readyState !== ChannelWebSocket.CONNECTING) return;
    this.readyState = ChannelWebSocket.OPEN;
    const event: Socket.WebSocketEvent = { type: "open" };
    this.onopen?.(event);
    this.#dispatch("open", event);
  }

  deliverMessage(data: string): void {
    if (this.readyState !== ChannelWebSocket.OPEN) return;
    const event: Socket.WebSocketEvent = { type: "message", data };
    this.onmessage?.(event);
    this.#dispatch("message", event);
  }

  finish(code: number, reason: string): void {
    if (this.readyState === ChannelWebSocket.CLOSED) return;
    this.readyState = ChannelWebSocket.CLOSED;
    if (code === 1006) {
      const errorEvent: Socket.WebSocketEvent = { type: "error" };
      this.onerror?.(errorEvent);
      this.#dispatch("error", errorEvent);
    }
    const closeEvent: Socket.WebSocketEvent = {
      type: "close",
      code,
      reason,
    };
    this.onclose?.(closeEvent);
    this.#dispatch("close", closeEvent);
  }

  #dispatch(type: SocketEventName, event: Socket.WebSocketEvent): void {
    const entries = this.#listeners.get(type);
    if (entries === undefined || entries.length === 0) return;
    const snapshot = [...entries];
    this.#listeners.set(
      type,
      entries.filter((entry) => !entry.once),
    );
    for (const entry of snapshot) entry.listener(event);
  }
}

export async function createRemoteClient(
  channel: ConnectChannelLike,
  options: CreateRemoteClientOptions = {},
): Promise<RemoteClientResult> {
  const origin = new URL(options.origin ?? DEFAULT_ORIGIN).origin;
  const expectedHost = new URL(origin).host;
  const gzip = options.gzip !== false;
  const binary = channel.binary === true;
  const handlers = new Map<number, ExchangeHandler>();
  let nextId = 0;
  let closed = !channel.active;

  const send = (message: Record<string, unknown>) => channel.send(message);

  if (binary) {
    channel.onbinary = (id, bytes) => {
      if (typeof id === "number") {
        handlers.get(id)?.write?.(bytes);
      }
    };
  }
  channel.onmessage = (raw) => {
    const message = raw as WireMessage | null | undefined;
    if (typeof message?.id === "number") {
      handlers.get(message.id)?.(message);
    }
  };
  channel.onclose = () => {
    closed = true;
    for (const handler of Array.from(handlers.values())) handler(null);
    handlers.clear();
  };

  interface ExchangeReply extends WireMessage {
    readonly binaryBody?: Uint8Array<ArrayBuffer>;
  }

  function exchange(
    message: Record<string, unknown>,
    signal?: AbortSignal,
    uploadBytes?: Uint8Array<ArrayBuffer> | null,
    tetFiles?: ReadonlyArray<TetFileInput> | null,
  ): Promise<ExchangeReply> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason ?? new Error("Aborted."));
        return;
      }
      if (closed || !channel.active) {
        reject(new TypeError("fetch failed"));
        return;
      }

      const id = ++nextId;
      const callRecord = message.call as { readonly method?: string } | undefined;
      const isSpaceChunk = callRecord?.method === "spaceFilesDownloadChunk";
      const isTetDownload =
        isSpaceChunk ||
        callRecord?.method === "contactFile" ||
        callRecord?.method === "openFile" ||
        callRecord?.method === "openSaved";
      const sending = binary && (uploadBytes || tetFiles) ? new AbortController() : null;
      const parts: Array<Uint8Array> = [];
      let bufferedHead: {
        readonly status: number;
        readonly headers: Record<string, string>;
      } | null = null;
      let size = 0;

      const finish = (
        reply: WireMessage | null,
        error: unknown = new TypeError("fetch failed"),
      ) => {
        if (!handlers.delete(id)) return;
        signal?.removeEventListener("abort", onAbort);
        sending?.abort();

        if (!reply || reply.error) {
          reject(error);
          return;
        }
        if (bufferedHead !== null) {
          if (reply.end !== true || reply.size !== size) {
            reject(error);
            return;
          }
          resolve({
            status: bufferedHead.status,
            headers: bufferedHead.headers,
            binaryBody: concatUint8Arrays(parts, size),
          });
          return;
        }
        if (binary && isTetDownload && reply.status === 200) {
          const dataValue = (
            reply.data as
              | { value?: { size?: number; base64?: string; bytes?: Uint8Array } }
              | undefined
          )?.value;
          if (!dataValue || dataValue.size !== size) {
            reject(error);
            return;
          }
          const bytes = concatUint8Arrays(parts, size);
          if (isSpaceChunk) dataValue.bytes = bytes;
          else dataValue.base64 = bytesToBase64(bytes);
          resolve(reply);
          return;
        }
        if (parts.length > 0) {
          resolve({ ...reply, binaryBody: concatUint8Arrays(parts, size) });
          return;
        }
        resolve(reply);
      };

      const stop = (error?: unknown) => {
        if (!handlers.has(id)) return;
        void send({ id, abort: true }).catch(() => {});
        finish(null, error);
      };

      const onAbort = () => stop(signal?.reason ?? new Error("Aborted."));
      signal?.addEventListener("abort", onAbort, { once: true });

      const handle: ExchangeHandler = (reply) => {
        if (binary && reply?.start && message.fetch && bufferedHead === null) {
          bufferedHead = {
            status: reply.start.status,
            headers: reply.start.headers ?? {},
          };
          return;
        }
        if (!binary && typeof reply?.chunk === "string") {
          const decoded = base64ToBytes(reply.chunk);
          size += decoded.byteLength;
          if (size > MAX_FILE_BYTES) {
            stop();
            return;
          }
          parts.push(decoded);
          return;
        }
        finish(reply);
      };

      handle.write = (bytes) => {
        if (
          (bufferedHead === null && !isTetDownload) ||
          bytes.byteLength === 0 ||
          bytes.byteLength > BINARY_PIECE_BYTES
        ) {
          stop();
          return;
        }
        size += bytes.byteLength;
        if (size > MAX_FILE_BYTES) {
          stop();
          return;
        }
        parts.push(bytes.slice());
      };

      handlers.set(id, handle);

      void (async () => {
        await send({ id, ...message });
        if (tetFiles && tetFiles.length > 0) {
          for (const file of tetFiles) {
            await sendBase64FileOverChannel(channel, id, file.base64, sending?.signal);
            if (!handlers.has(id)) return;
            await send({ id, end: true });
          }
        }
        if (uploadBytes) {
          if (binary) {
            await sendBytesOverChannel(channel, id, uploadBytes, sending?.signal);
          } else {
            for (let i = 0; i < uploadBytes.byteLength && handlers.has(id); i += PIECE_BYTES) {
              await send({
                id,
                chunk: bytesToBase64(uploadBytes.subarray(i, i + PIECE_BYTES)),
              });
            }
          }
          if (handlers.has(id)) await send({ id, end: true });
        }
      })().catch((err) => stop(err));
    });
  }

  async function notificationKey(publicKey: string, kinds: readonly string[]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const reply = await exchange({ notificationKey: { publicKey, kinds } }, controller.signal);
      if (!reply.ok) throw new Error("Notification key registration failed.");
    } finally {
      clearTimeout(timer);
    }
  }

  const hello = await exchange({ hello: true, gzip }, options.signal);

  if (hello.tet) {
    const { owner, homeEnvironmentId } = hello.tet;
    const tetClient: RemoteTetClient = {
      kind: "tet",
      ...(hello.tet.notifications ? { notificationKey } : {}),
      channel,
      owner,
      homeEnvironmentId,
      contactOnly: true,
      async request<T = unknown>(call: TetCallRequest, signal?: AbortSignal) {
        if (call.method === "spaceFilesUploadChunk") {
          const { bytes, ...params } = call.params as { bytes: Uint8Array<ArrayBuffer> };
          const reply = await exchange(
            { call: { ...call, params: { ...params, files: [{ size: bytes.byteLength }] } } },
            signal,
            bytes,
          );
          return { status: reply.status ?? 500, data: reply.data as T };
        }
        const files =
          binary &&
          ["sendTet", "respondTet", "writeMatter"].includes(call.method) &&
          Array.isArray(call.params?.files)
            ? (call.params.files as ReadonlyArray<TetFileInput>)
            : null;
        if (!files || files.length === 0) {
          const reply = await exchange({ call }, signal);
          return { status: reply.status ?? 500, data: reply.data as T };
        }
        const metadata = files.map(({ name, mime, base64, reuse }) => ({
          ...(reuse && { reuse }),
          name,
          mime,
          size: estimateBase64Bytes(base64),
        }));
        const reply = await exchange(
          { call: { ...call, params: { ...call.params, files: metadata } } },
          signal,
          null,
          files,
        );
        return { status: reply.status ?? 500, data: reply.data as T };
      },
      close: () => channel.close(),
    };
    return { tet: tetClient };
  }

  if (!hello.host) {
    throw new Error("Invalid remote hello response.");
  }

  const { environmentId, name, person } = hello.host;

  async function executeFetch(input: RequestInfo | URL, init?: RequestInit) {
    const isRequest = typeof Request !== "undefined" && input instanceof Request;
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl);
    if (url.origin !== origin) {
      throw new TypeError("fetch failed");
    }

    const method = (init?.method ?? (isRequest ? input.method : "GET")).toUpperCase();
    const signal = init?.signal ?? (isRequest ? input.signal : undefined) ?? undefined;
    const mergedHeaders =
      init?.headers !== undefined ? init.headers : isRequest ? input.headers : undefined;
    const rewrittenPath = rewriteOutgoingPath(url.pathname) + url.search;
    const outgoingHeaders = extractAndRewriteHeaders(mergedHeaders);

    let bodyBytes: Uint8Array<ArrayBuffer> | null = null;
    if (init?.body !== undefined) {
      const limit = JSON_POST_PATH.test(url.pathname) ? MAX_JSON_BYTES : MAX_FILE_BYTES;
      bodyBytes = await readBodyBytes(init.body, limit);
    } else if (isRequest && method !== "GET" && method !== "HEAD") {
      const limit = JSON_POST_PATH.test(url.pathname) ? MAX_JSON_BYTES : MAX_FILE_BYTES;
      const buf = await input.arrayBuffer();
      if (buf.byteLength > limit) throw new TypeError("fetch failed");
      if (buf.byteLength > 0) bodyBytes = new Uint8Array(buf);
    }

    if (binary && method === "POST" && UPLOAD_PATH.test(url.pathname) && bodyBytes === null) {
      throw new TypeError("Missing attachment body.");
    }

    const fetchMessage: Record<string, unknown> = {
      method,
      path: rewrittenPath,
      headers: outgoingHeaders,
    };

    let uploadBytes: Uint8Array<ArrayBuffer> | null = bodyBytes;
    if (method === "POST" && JSON_POST_PATH.test(url.pathname)) {
      if (bodyBytes === null) throw new TypeError("fetch failed");
      fetchMessage.body = utf8Decoder.decode(bodyBytes);
      uploadBytes = null;
    }

    const reply = await exchange({ fetch: fetchMessage }, signal, uploadBytes);
    const status = reply.status ?? 500;
    const responseHeaders = reply.headers ?? {};
    const bodyless = method === "HEAD" || [101, 204, 205, 304].includes(status);

    return { status, headers: responseHeaders, bodyless, reply };
  }

  async function remoteFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const { status, headers, bodyless, reply } = await executeFetch(input, init);
    if (bodyless) {
      return new Response(null, { status, headers });
    }
    if (reply.binaryBody !== undefined) {
      const response = new Response(reply.binaryBody, { status, headers });
      // React Native's Response.text() turns each byte into a character, which garbles UTF-8.
      response.text = async () => new TextDecoder().decode(await response.arrayBuffer());
      return response;
    }
    if (typeof reply.bodyGzip === "string") {
      let text: string;
      try {
        text = decompressGzipBase64ToText(reply.bodyGzip);
      } catch {
        throw new TypeError("fetch failed");
      }
      return new Response(text, { status, headers });
    }
    return new Response(reply.body ?? "", { status, headers });
  }

  async function fetchBytes(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<RemoteBytesResponse> {
    const { status, headers, bodyless, reply } = await executeFetch(input, init);
    if (bodyless) {
      return { status, headers, bytes: new Uint8Array(0) };
    }
    if (reply.binaryBody !== undefined) {
      return { status, headers, bytes: reply.binaryBody };
    }
    if (typeof reply.bodyGzip === "string") {
      const text = decompressGzipBase64ToText(reply.bodyGzip);
      return { status, headers, bytes: utf8Encoder.encode(text) as Uint8Array<ArrayBuffer> };
    }
    return {
      status,
      headers,
      bytes: utf8Encoder.encode(reply.body ?? "") as Uint8Array<ArrayBuffer>,
    };
  }

  function connectSocket(address: string, browser?: unknown): RemoteSocketLike {
    let url: URL;
    const id = ++nextId;
    const socket = new ChannelWebSocket(
      address,
      (data) => {
        void send({ id, send: data }).catch(() => {
          if (socket.readyState !== ChannelWebSocket.OPEN) return;
          handlers.delete(id);
          socket.finish(1006, "");
          void send({ id, close: true }).catch(() => {});
        });
      },
      () => {
        handlers.delete(id);
        void send({ id, close: true }).catch(() => {});
      },
    );

    try {
      url = new URL(address);
    } catch {
      queueMicrotask(() => socket.finish(1006, ""));
      return socket;
    }

    if (
      closed ||
      !channel.active ||
      url.protocol !== "wss:" ||
      url.host !== expectedHost ||
      url.pathname !== "/ws"
    ) {
      queueMicrotask(() => socket.finish(1006, ""));
      return socket;
    }

    handlers.set(id, (message) => {
      if (!message || message.error) {
        handlers.delete(id);
        socket.finish(1006, "");
        return;
      }
      if (message.open && socket.readyState === ChannelWebSocket.CONNECTING) {
        socket.markOpen();
        return;
      }
      if (
        (typeof message.message === "string" || typeof message.messageGzip === "string") &&
        socket.readyState === ChannelWebSocket.OPEN
      ) {
        let data: string;
        try {
          data =
            typeof message.messageGzip === "string"
              ? decompressGzipBase64ToText(message.messageGzip)
              : (message.message ?? "");
        } catch {
          handlers.delete(id);
          socket.finish(1006, "");
          return;
        }
        socket.deliverMessage(data);
        return;
      }
      if (message.close) {
        handlers.delete(id);
        socket.finish(
          typeof message.close.code === "number" ? message.close.code : 1000,
          typeof message.close.reason === "string" ? message.close.reason : "",
        );
      }
    });

    send({ id, open: url.search, ...(browser !== undefined ? { browser } : {}) }).catch(() =>
      handlers.get(id)?.(null),
    );
    return socket;
  }

  const mediaLink = () => ({
    id: ++nextId,
    available: !closed && channel.active && hello.host?.media === true,
    handlers,
    send,
    encode: bytesToBase64,
  });

  const hostClient: RemoteHostClient = {
    kind: "host",
    ...(hello.host.notifications ? { notificationKey } : {}),
    channel,
    origin,
    environmentId,
    name,
    ...(person !== undefined ? { person } : {}),
    fetch: remoteFetch,
    fetchBytes,
    connectSocket,
    openMedia: (input, events) => openMediaStream(mediaLink(), input, events),
    deviceScreenshot: (device, signal) => requestScreenshot(mediaLink(), device, signal),
    hostLoad: async (signal) => (await exchange({ hostLoad: true }, signal)).sample ?? null,
    ...(hello.host.threadRead === true
      ? {
          readThreadResource: async (input, signal) =>
            (await exchange({ readThreadResource: input }, signal)).value,
        }
      : {}),
    ...(hello.host.dictation === true
      ? {
          dictation: {
            state: async (signal) => (await exchange({ dictation: true }, signal)).value,
            transcribe: async (samples, signal) =>
              (await exchange({ transcribe: { size: samples.byteLength } }, signal, samples)).value,
          },
        }
      : {}),
    close: () => channel.close(),
  };

  return { host: hostClient };
}
