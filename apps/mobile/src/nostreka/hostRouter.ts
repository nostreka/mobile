import type * as Socket from "effect/socket/Socket";

import { decode as decodeBase64Url } from "./connect/transport.mjs";
import type { ConnectChannelLike } from "./connect/transport.d.mts";
import type { MediaDevice, MediaEvents, MediaInput, MediaStream } from "./mediaChannel";
import {
  createRemoteClient,
  rewriteOutgoingPath,
  SESZAT_ORCHESTRATION_HEADER,
  T3_ORCHESTRATION_HEADER,
  type HostLoad,
  type RemoteBytesResponse,
  type RemoteHostClient,
  type RemoteSocketLike,
  type RemoteTetClient,
  type TetCallResult,
} from "./remoteClient";

export const REMOTE_HOST_SUFFIX = ".remote.invalid";

const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const CONNECT_ID_PATTERN = /^[\w-]{43}$/;
const ASSET_CACHE_DIRECTORY = "nostreka-asset-cache";

function encodeBase32Lower(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return output;
}

/**
 * Maps a Connect host id to a deterministic, case-insensitive, RFC-1123 valid DNS label.
 * 43-char base64url Connect fingerprints are encoded as 52-char lowercase base32 so URL
 * hostname lowercasing and underscore restrictions never collide or fail.
 */
export function hostOriginSlug(hostId: string): string {
  if (CONNECT_ID_PATTERN.test(hostId)) {
    return encodeBase32Lower(decodeBase64Url(hostId));
  }
  const normalized = hostId.toLowerCase().replaceAll("_", "-");
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(normalized)) {
    throw new Error(`Invalid Connect host identifier: ${hostId}`);
  }
  return normalized;
}

export function hostHttpBaseUrl(hostId: string): string {
  return `https://${hostOriginSlug(hostId)}${REMOTE_HOST_SUFFIX}`;
}

export function hostWsBaseUrl(hostId: string): string {
  return `wss://${hostOriginSlug(hostId)}${REMOTE_HOST_SUFFIX}`;
}

export function extractRemoteHostSlug(input: RequestInfo | URL): string | null {
  const raw =
    typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host.endsWith(REMOTE_HOST_SUFFIX)) return null;
  const slug = host.slice(0, -REMOTE_HOST_SUFFIX.length);
  return slug.length > 0 && !slug.includes(".") ? slug : null;
}

export function isNostrekaRemoteUrl(input: RequestInfo | URL): boolean {
  return extractRemoteHostSlug(input) !== null;
}

export interface RegisteredHostEntry {
  readonly hostId: string;
  readonly openChannel: (signal?: AbortSignal) => Promise<ConnectChannelLike>;
  readonly onClientReady?: (client: RemoteHostClient) => void;
  readonly onChannelClosed?: () => void;
  /** A new socket or call is about to use the route. */
  readonly onUse?: () => void;
}

export interface RegisteredTetEntry {
  readonly openChannel: (signal?: AbortSignal) => Promise<ConnectChannelLike>;
  readonly onUse?: () => void;
  readonly onClientReady?: (client: RemoteTetClient) => void;
  readonly onChannelClosed?: () => void;
}

export interface CachedAssetFile {
  readonly uri: string;
  readonly contentType: string | null;
  readonly sizeBytes: number;
  readonly dispose: () => void;
}

export interface DownloadAssetOptions {
  readonly signal?: AbortSignal;
  readonly filename?: string;
}

export interface RouterFileSystemAdapter {
  writeCacheFile(
    filename: string,
    bytes: Uint8Array<ArrayBuffer>,
  ): Promise<{ readonly uri: string; readonly dispose: () => void }>;
  readLocalFile(fileUri: string): Promise<Uint8Array<ArrayBuffer>>;
}

export interface CreateNostrekaHostRouterOptions {
  readonly fallbackFetch?: typeof globalThis.fetch;
  readonly fallbackWebSocket?: (
    url: string,
    options?: Socket.WebSocketConstructorOptions,
  ) => Socket.WebSocketLike;
  readonly fileSystem?: RouterFileSystemAdapter;
  readonly gzip?: boolean;
}

interface HostSlot {
  readonly hostId: string;
  readonly slug: string;
  readonly origin: string;
  readonly wsBaseUrl: string;
  readonly openChannel: (signal?: AbortSignal) => Promise<ConnectChannelLike>;
  readonly onClientReady?: (client: RemoteHostClient) => void;
  readonly onChannelClosed?: () => void;
  readonly onUse?: () => void;
  readonly abortController: AbortController;
  remote: RemoteHostClient | null;
  opening: Promise<RemoteHostClient> | null;
  disposed: boolean;
}

interface TetSlot {
  readonly openChannel: (signal?: AbortSignal) => Promise<ConnectChannelLike>;
  readonly onClientReady?: (client: RemoteTetClient) => void;
  readonly onChannelClosed?: () => void;
  readonly onUse?: () => void;
  readonly abortController: AbortController;
  remote: RemoteTetClient | null;
  opening: Promise<RemoteTetClient> | null;
  disposed: boolean;
}

export function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new Error("Aborted."));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error("Aborted."));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

type SocketEventName = "open" | "message" | "error" | "close";

class DeferredRemoteWebSocket implements RemoteSocketLike {
  readonly url: string;
  readyState = 0;
  binaryType = "blob";

  onopen: ((event: Socket.WebSocketEvent) => void) | null = null;
  onmessage: ((event: Socket.WebSocketEvent) => void) | null = null;
  onerror: ((event: Socket.WebSocketEvent) => void) | null = null;
  onclose: ((event: Socket.WebSocketEvent) => void) | null = null;

  readonly #listeners = new Map<
    SocketEventName,
    Array<{ readonly listener: (event: Socket.WebSocketEvent) => void; readonly once: boolean }>
  >();
  #inner: RemoteSocketLike | null = null;
  #closedBeforeAttach = false;

  constructor(url: string, connect: () => Promise<RemoteSocketLike>) {
    this.url = url;
    void connect().then(
      (inner) => {
        if (this.#closedBeforeAttach || this.readyState === 3) {
          inner.close();
          return;
        }
        this.#inner = inner;
        inner.addEventListener("open", (event) => {
          this.readyState = 1;
          this.onopen?.(event);
          this.#dispatch("open", event);
        });
        inner.addEventListener("message", (event) => {
          this.onmessage?.(event);
          this.#dispatch("message", event);
        });
        inner.addEventListener("error", (event) => {
          this.onerror?.(event);
          this.#dispatch("error", event);
        });
        inner.addEventListener("close", (event) => {
          this.readyState = 3;
          this.onclose?.(event);
          this.#dispatch("close", event);
        });
        if (inner.readyState === 1 && this.readyState === 0) {
          this.readyState = 1;
          const openEvent: Socket.WebSocketEvent = { type: "open" };
          this.onopen?.(openEvent);
          this.#dispatch("open", openEvent);
        } else if (inner.readyState === 3 && this.readyState !== 3) {
          this.readyState = 3;
          const errorEvent: Socket.WebSocketEvent = { type: "error" };
          this.onerror?.(errorEvent);
          this.#dispatch("error", errorEvent);
          const closeEvent: Socket.WebSocketEvent = {
            type: "close",
            code: 1006,
            reason: "",
          };
          this.onclose?.(closeEvent);
          this.#dispatch("close", closeEvent);
        }
      },
      () => {
        if (this.readyState === 3) return;
        this.readyState = 3;
        const errorEvent: Socket.WebSocketEvent = { type: "error" };
        this.onerror?.(errorEvent);
        this.#dispatch("error", errorEvent);
        const closeEvent: Socket.WebSocketEvent = {
          type: "close",
          code: 1006,
          reason: "",
        };
        this.onclose?.(closeEvent);
        this.#dispatch("close", closeEvent);
      },
    );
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
    if (this.#inner === null || this.readyState !== 1) {
      throw new Error("InvalidStateError: The socket is not open.");
    }
    this.#inner.send(data);
  }

  close(code?: number, reason?: string): void {
    if (this.readyState >= 2) return;
    if (this.#inner !== null) {
      this.readyState = 2;
      this.#inner.close(code, reason);
      return;
    }
    this.#closedBeforeAttach = true;
    this.readyState = 3;
    const closeEvent: Socket.WebSocketEvent = {
      type: "close",
      code: code ?? 1000,
      reason: reason ?? "",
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

function sanitizeCacheFilename(url: string, explicit?: string): string {
  const candidate =
    explicit ?? decodeURIComponent(new URL(url).pathname.split("/").at(-1) ?? "asset");
  const cleaned = candidate.replaceAll(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  return cleaned.length > 0 ? cleaned.slice(0, 128) : "asset";
}

let cachePrepared = false;
let cacheEntryId = 0;

export async function prepareAssetCache() {
  const { Directory, Paths } = await import("expo-file-system");
  const root = new Directory(Paths.cache, ASSET_CACHE_DIRECTORY);
  root.create({ idempotent: true, intermediates: true });
  if (!cachePrepared) {
    // All leases are process-local. Do this synchronously before the first write.
    for (const entry of root.list()) {
      if (entry instanceof Directory) {
        try {
          entry.delete();
        } catch {
          // A busy file can wait until the next launch.
        }
      }
    }
    cachePrepared = true;
  }
  return root;
}

function createExpoFileSystemAdapter(): RouterFileSystemAdapter {
  return {
    async writeCacheFile(filename, bytes) {
      const { Directory, File } = await import("expo-file-system");
      const root = await prepareAssetCache();
      const entryDir = new Directory(root, `${Date.now()}-${++cacheEntryId}`);
      entryDir.create();
      const dispose = () => {
        try {
          if (entryDir.exists) entryDir.delete();
        } catch {
          // A future cold start can reclaim a directory the OS kept busy.
        }
      };
      try {
        const file = new File(entryDir, filename);
        file.create();
        await file.write(bytes);
        return { uri: file.uri, dispose };
      } catch (error) {
        dispose();
        throw error;
      }
    },
    async readLocalFile(fileUri) {
      const { File } = await import("expo-file-system");
      const bytes = await new File(fileUri).bytes();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return copy;
    },
  };
}

function defaultFallbackWebSocket(
  url: string,
  options?: Socket.WebSocketConstructorOptions,
): Socket.WebSocketLike {
  if (options !== undefined && typeof options !== "string" && !Array.isArray(options)) {
    throw new TypeError("WebSocket client options are not supported by global WebSocket.");
  }
  return new globalThis.WebSocket(url, options) as unknown as Socket.WebSocketLike;
}

export class NostrekaHostRouter {
  readonly #hostsBySlug = new Map<string, HostSlot>();
  readonly #slugByHostId = new Map<string, string>();
  readonly #fallbackFetch: typeof globalThis.fetch;
  readonly #fallbackWebSocket: (
    url: string,
    options?: Socket.WebSocketConstructorOptions,
  ) => Socket.WebSocketLike;
  readonly #fileSystem: RouterFileSystemAdapter;
  readonly #gzip: boolean;
  #tetSlot: TetSlot | null = null;

  constructor(options: CreateNostrekaHostRouterOptions = {}) {
    this.#fallbackFetch = options.fallbackFetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#fallbackWebSocket = options.fallbackWebSocket ?? defaultFallbackWebSocket;
    this.#fileSystem = options.fileSystem ?? createExpoFileSystemAdapter();
    this.#gzip = options.gzip !== false;
  }

  registerHost(entry: RegisteredHostEntry): {
    readonly slug: string;
    readonly httpBaseUrl: string;
    readonly wsBaseUrl: string;
  } {
    this.unregisterHost(entry.hostId);
    const slug = hostOriginSlug(entry.hostId);
    const httpBaseUrl = `https://${slug}${REMOTE_HOST_SUFFIX}`;
    const wsBaseUrl = `wss://${slug}${REMOTE_HOST_SUFFIX}`;
    const slot: HostSlot = {
      hostId: entry.hostId,
      slug,
      origin: httpBaseUrl,
      wsBaseUrl,
      openChannel: entry.openChannel,
      ...(entry.onClientReady ? { onClientReady: entry.onClientReady } : {}),
      ...(entry.onChannelClosed ? { onChannelClosed: entry.onChannelClosed } : {}),
      ...(entry.onUse ? { onUse: entry.onUse } : {}),
      abortController: new AbortController(),
      remote: null,
      opening: null,
      disposed: false,
    };
    this.#hostsBySlug.set(slug, slot);
    this.#slugByHostId.set(entry.hostId, slug);
    return { slug, httpBaseUrl, wsBaseUrl };
  }

  unregisterHost(hostId: string): void {
    const slug = this.#slugByHostId.get(hostId);
    if (slug === undefined) return;
    this.#slugByHostId.delete(hostId);
    const slot = this.#hostsBySlug.get(slug);
    this.#hostsBySlug.delete(slug);
    if (slot !== undefined) {
      slot.disposed = true;
      slot.abortController.abort(new TypeError("Host unregistered."));
      slot.remote?.close();
      slot.remote = null;
      slot.opening = null;
    }
  }

  clearHosts(): void {
    for (const hostId of Array.from(this.#slugByHostId.keys())) {
      this.unregisterHost(hostId);
    }
  }

  getHostOrigins(
    hostId: string,
  ): { readonly httpBaseUrl: string; readonly wsBaseUrl: string } | null {
    const slug = this.#slugByHostId.get(hostId);
    if (slug === undefined) return null;
    const slot = this.#hostsBySlug.get(slug);
    if (slot === undefined) return null;
    return { httpBaseUrl: slot.origin, wsBaseUrl: slot.wsBaseUrl };
  }

  registerTet(entry: RegisteredTetEntry): void {
    this.unregisterTet();
    this.#tetSlot = {
      openChannel: entry.openChannel,
      ...(entry.onClientReady ? { onClientReady: entry.onClientReady } : {}),
      ...(entry.onChannelClosed ? { onChannelClosed: entry.onChannelClosed } : {}),
      ...(entry.onUse ? { onUse: entry.onUse } : {}),
      abortController: new AbortController(),
      remote: null,
      opening: null,
      disposed: false,
    };
  }

  unregisterTet(): void {
    if (this.#tetSlot === null) return;
    this.#tetSlot.disposed = true;
    this.#tetSlot.abortController.abort(new Error("Tet unregistered."));
    this.#tetSlot.remote?.close();
    this.#tetSlot.remote = null;
    this.#tetSlot.opening = null;
    this.#tetSlot = null;
  }

  #notificationKey: { publicKey: string; finished: boolean } | null = null;

  setNotificationKey(key: { publicKey: string; finished: boolean } | null) {
    this.#notificationKey = key;
    if (!key) return;
    for (const { remote } of this.#hostsBySlug.values()) {
      if (remote) this.#registerNotifications(remote);
    }
    if (this.#tetSlot?.remote) this.#registerNotifications(this.#tetSlot.remote);
  }

  #registerNotifications(client: RemoteHostClient | RemoteTetClient) {
    const key = this.#notificationKey;
    if (!key || !client.notificationKey) return;
    const kinds =
      client.kind === "tet"
        ? ["tet-message", "tet-card", "tet-reminder"]
        : ["question", "approval", "failed", ...(key.finished ? ["finished"] : [])];
    void client.notificationKey(key.publicKey, kinds).catch(() => {
      if (client.channel.active)
        console.warn("Could not register notifications on the connected route.");
    });
  }

  recordHostUse(environmentId: string): void {
    for (const { remote } of this.#hostsBySlug.values()) {
      if (remote?.environmentId === environmentId) {
        remote.channel.recordUse?.();
        return;
      }
    }
  }

  async hostLoad(hostId: string, signal?: AbortSignal): Promise<HostLoad | null> {
    const client = await this.ensureHostClient(hostId, signal);
    return client.hostLoad(signal);
  }

  async ensureHostClient(hostId: string, signal?: AbortSignal): Promise<RemoteHostClient> {
    const slug = this.#slugByHostId.get(hostId);
    if (slug === undefined) {
      throw new TypeError(`Unknown Connect host: ${hostId}`);
    }
    const slot = this.#hostsBySlug.get(slug);
    if (slot === undefined) {
      throw new TypeError(`Unknown Connect host: ${hostId}`);
    }
    return this.#ensureHostSlotClient(slot, signal);
  }

  async #ensureHostSlotClient(slot: HostSlot, signal?: AbortSignal): Promise<RemoteHostClient> {
    if (signal?.aborted) throw signal.reason ?? new Error("Aborted.");
    if (slot.disposed) throw new TypeError("fetch failed");
    if (slot.remote !== null && slot.remote.channel.active) {
      return slot.remote;
    }
    if (slot.opening !== null) {
      return raceWithAbort(slot.opening, signal);
    }
    const slotSignal = slot.abortController.signal;
    const opening = (async () => {
      const channel = await slot.openChannel(slotSignal);
      let hostClient: RemoteHostClient;
      try {
        if (slot.disposed) {
          throw new TypeError("fetch failed");
        }
        const result = await createRemoteClient(channel, {
          origin: slot.origin,
          gzip: this.#gzip,
          signal: slotSignal,
        });
        if (!result.host) {
          throw new Error("Expected a host Connect channel.");
        }
        if (slot.disposed) {
          throw new TypeError("fetch failed");
        }
        hostClient = result.host;
      } catch (error) {
        channel.close();
        throw error;
      }
      const previousClose = channel.onclose;
      channel.onclose = () => {
        if (slot.remote === hostClient) {
          slot.remote = null;
        }
        previousClose?.();
        slot.onChannelClosed?.();
      };
      slot.remote = hostClient;
      this.#registerNotifications(hostClient);
      slot.onClientReady?.(hostClient);
      return hostClient;
    })();
    slot.opening = opening;
    // Prevent unhandled rejection if every caller aborts before the shared open settles.
    void opening
      .catch(() => {})
      .finally(() => {
        if (slot.opening === opening) {
          slot.opening = null;
        }
      });
    return raceWithAbort(opening, signal);
  }

  async #ensureTetClient(signal?: AbortSignal): Promise<RemoteTetClient> {
    if (signal?.aborted) throw signal.reason ?? new Error("Aborted.");
    const slot = this.#tetSlot;
    if (slot === null || slot.disposed) {
      throw new Error("Tet Connect grant is unavailable.");
    }
    if (slot.remote !== null && slot.remote.channel.active) {
      return slot.remote;
    }
    if (slot.opening !== null) {
      return raceWithAbort(slot.opening, signal);
    }
    const slotSignal = slot.abortController.signal;
    const opening = (async () => {
      const channel = await slot.openChannel(slotSignal);
      let tetClient: RemoteTetClient;
      try {
        if (slot.disposed) {
          throw new Error("Tet Connect grant is unavailable.");
        }
        const result = await createRemoteClient(channel, {
          gzip: this.#gzip,
          signal: slotSignal,
        });
        if (!result.tet) {
          throw new Error("Expected a Tet Connect channel.");
        }
        if (slot.disposed) {
          throw new Error("Tet Connect grant is unavailable.");
        }
        tetClient = result.tet;
      } catch (error) {
        channel.close();
        throw error;
      }
      const previousClose = channel.onclose;
      channel.onclose = () => {
        if (slot.remote === tetClient) {
          slot.remote = null;
        }
        previousClose?.();
        slot.onChannelClosed?.();
      };
      slot.remote = tetClient;
      this.#registerNotifications(tetClient);
      slot.onClientReady?.(tetClient);
      return tetClient;
    })();
    slot.opening = opening;
    void opening
      .catch(() => {})
      .finally(() => {
        if (slot.opening === opening) {
          slot.opening = null;
        }
      });
    return raceWithAbort(opening, signal);
  }

  async #fetchDirect(input: RequestInfo | URL, init?: RequestInit) {
    const request = typeof Request !== "undefined" && input instanceof Request ? input : undefined;
    const headers = new Headers(init?.headers ?? request?.headers);
    const protocol = headers.get(T3_ORCHESTRATION_HEADER);
    if (protocol !== null && !headers.has(SESZAT_ORCHESTRATION_HEADER)) {
      headers.set(SESZAT_ORCHESTRATION_HEADER, protocol);
      init = { ...init, headers };
    }

    const response = await this.#fallbackFetch(input, init);
    if (
      response.status !== 404 ||
      (init?.method ?? request?.method ?? "GET").toUpperCase() !== "GET"
    ) {
      return response;
    }
    const url = new URL(request?.url ?? String(input));
    const path = rewriteOutgoingPath(url.pathname);
    if (path === url.pathname) return response;
    url.pathname = path;
    return this.#fallbackFetch(request ? new Request(url.href, request) : url.href, init);
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const slug = extractRemoteHostSlug(input);
    if (slug === null) {
      return this.#fetchDirect(input, init);
    }
    const slot = this.#hostsBySlug.get(slug);
    if (slot === undefined) {
      throw new TypeError("fetch failed");
    }
    const signal =
      init?.signal ??
      (typeof Request !== "undefined" && input instanceof Request ? input.signal : undefined) ??
      undefined;
    const client = await this.#ensureHostSlotClient(slot, signal);
    return client.fetch(input, init);
  };

  async fetchBytes(url: string, init?: RequestInit): Promise<RemoteBytesResponse> {
    const slug = extractRemoteHostSlug(url);
    if (slug === null) {
      const response = await this.#fetchDirect(url, init);
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { status: response.status, headers, bytes };
    }
    const slot = this.#hostsBySlug.get(slug);
    if (slot === undefined) {
      throw new TypeError("fetch failed");
    }
    const client = await this.#ensureHostSlotClient(slot, init?.signal ?? undefined);
    return client.fetchBytes(url, init);
  }

  createWebSocket(url: string, options?: Socket.WebSocketConstructorOptions): Socket.WebSocketLike {
    const slug = extractRemoteHostSlug(url);
    if (slug === null) {
      return this.#fallbackWebSocket(url, options);
    }
    const slot = this.#hostsBySlug.get(slug);
    if (slot === undefined) {
      return new DeferredRemoteWebSocket(url, () => Promise.reject(new TypeError("Unknown host.")));
    }
    slot.onUse?.();
    if (slot.remote !== null && slot.remote.channel.active) {
      return slot.remote.connectSocket(url);
    }
    return new DeferredRemoteWebSocket(url, async () => {
      const client = await this.#ensureHostSlotClient(slot);
      return client.connectSocket(url);
    });
  }

  async #clientFor(url: string, signal: AbortSignal): Promise<RemoteHostClient> {
    const slot = this.#hostsBySlug.get(extractRemoteHostSlug(url) ?? "");
    if (slot === undefined) throw new TypeError("Unknown host.");
    return this.#ensureHostSlotClient(slot, signal);
  }

  /** Streams a browser tab or a device's input socket; a closed channel opens again first. */
  openMedia(baseUrl: string, input: MediaInput, events: MediaEvents): MediaStream {
    const opening = new AbortController();
    let stream: MediaStream | null = null;
    void this.#clientFor(baseUrl, opening.signal).then(
      (client) => {
        if (!opening.signal.aborted) stream = client.openMedia(input, events);
      },
      () => {
        if (!opening.signal.aborted) events.close(1006, "");
      },
    );
    return {
      send: (data) => stream?.send(data),
      close: () => {
        opening.abort();
        stream?.close();
      },
    };
  }

  async deviceScreenshot(baseUrl: string, device: MediaDevice, signal: AbortSignal) {
    const client = await this.#clientFor(baseUrl, signal);
    return client.deviceScreenshot(device, signal);
  }

  async tetCall<T = unknown>(
    method: string,
    spaceId: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
    foreground = false,
  ): Promise<TetCallResult<T>> {
    this.#tetSlot?.onUse?.();
    const client = await this.#ensureTetClient(signal);
    if (foreground) client.channel.recordUse?.();
    return client.request<T>(
      { method, spaceId, ...(params !== undefined ? { params } : {}) },
      signal,
    );
  }

  async downloadAssetToCacheFile(
    url: string,
    options: DownloadAssetOptions = {},
  ): Promise<CachedAssetFile> {
    const response = await this.fetchBytes(
      url,
      options.signal !== undefined ? { signal: options.signal } : undefined,
    );
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Asset download failed with status ${String(response.status)}.`);
    }
    const filename = sanitizeCacheFilename(url, options.filename);
    const written = await this.#fileSystem.writeCacheFile(filename, response.bytes);
    return {
      uri: written.uri,
      contentType: response.headers["content-type"] ?? null,
      sizeBytes: response.bytes.byteLength,
      dispose: written.dispose,
    };
  }

  async uploadAttachmentFile(
    url: string,
    fileUri: string,
    contentType: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    if (signal?.aborted) {
      throw signal.reason ?? new Error("Upload aborted.");
    }
    const bytes = await this.#fileSystem.readLocalFile(fileUri);
    if (signal?.aborted) {
      throw signal.reason ?? new Error("Upload aborted.");
    }
    return this.fetch(url, {
      method: "POST",
      headers: { "content-type": contentType },
      body: bytes,
      ...(signal !== undefined ? { signal } : {}),
    });
  }
}

export function createNostrekaHostRouter(
  options?: CreateNostrekaHostRouterOptions,
): NostrekaHostRouter {
  return new NostrekaHostRouter(options);
}

export const nostrekaHostRouter = new NostrekaHostRouter();

export function tetCall<T = unknown>(
  method: string,
  spaceId: string,
  params?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<TetCallResult<T>> {
  return nostrekaHostRouter.tetCall<T>(method, spaceId, params, signal);
}

export function downloadAssetToCacheFile(
  url: string,
  options?: DownloadAssetOptions,
): Promise<CachedAssetFile> {
  return nostrekaHostRouter.downloadAssetToCacheFile(url, options);
}

export function uploadAttachmentFile(
  url: string,
  fileUri: string,
  contentType: string,
  signal?: AbortSignal,
): Promise<Response> {
  return nostrekaHostRouter.uploadAttachmentFile(url, fileUri, contentType, signal);
}
