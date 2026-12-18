import type { NativeModule as T3NativeWebSocketModule } from "../native/nativeWebSocket.ios";
import type { ControlWebSocketConstructor, ControlWebSocketLike } from "./connect/control.d.mts";

type SocketEventType = "open" | "message" | "error" | "close";

interface SocketEventMap {
  readonly open: { readonly type: "open" };
  readonly message: { readonly type: "message"; readonly data: string | ArrayBuffer };
  readonly error: { readonly type: "error"; readonly message?: string };
  readonly close: {
    readonly type: "close";
    readonly code: number;
    readonly reason: string;
    readonly wasClean: boolean;
  };
}

interface ListenerEntry {
  readonly listener: (event: SocketEventMap[SocketEventType]) => void;
  readonly once: boolean;
}

function toStandaloneArrayBuffer(view: ArrayBufferView): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  return copy.buffer;
}

function toUint8Array(data: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> {
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return copy;
}

function normalizeIncomingData(data: unknown): string | ArrayBuffer {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) return toStandaloneArrayBuffer(data);
  throw new TypeError("Unsupported WebSocket message payload.");
}

function finiteBufferedAmount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

class NativeSocketRouter {
  readonly native: T3NativeWebSocketModule;
  readonly #open = new Map<number, NativeConnectWebSocket>();
  #subscriptions: ReadonlyArray<{ remove(): void }> | null = null;

  constructor(native: T3NativeWebSocketModule) {
    this.native = native;
  }

  register(id: number, socket: NativeConnectWebSocket): void {
    this.#ensureSubscribed();
    this.#open.set(id, socket);
  }

  unregister(id: number): void {
    this.#open.delete(id);
    if (this.#open.size === 0 && this.#subscriptions !== null) {
      for (const subscription of this.#subscriptions) subscription.remove();
      this.#subscriptions = null;
    }
  }

  #ensureSubscribed(): void {
    if (this.#subscriptions !== null) return;
    this.#subscriptions = [
      this.native.addListener("open", (event) => this.#open.get(event.id)?.handleOpen()),
      this.native.addListener("message", (event) => this.#open.get(event.id)?.handleMessage(event)),
      this.native.addListener("error", (event) => this.#open.get(event.id)?.handleError(event)),
      this.native.addListener("close", (event) => this.#open.get(event.id)?.handleClose(event)),
    ];
  }
}

class NativeConnectWebSocket implements ControlWebSocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readonly protocol = "";
  readyState: number = NativeConnectWebSocket.CONNECTING;
  binaryType = "arraybuffer";
  bufferedAmount = 0;

  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  readonly #id: number;
  readonly #router: NativeSocketRouter;
  readonly #listeners = new Map<SocketEventType, Array<ListenerEntry>>();

  constructor(router: NativeSocketRouter, url: string, protocols?: string | ReadonlyArray<string>) {
    this.url = url;
    this.#router = router;
    const protocolList =
      protocols === undefined ? [] : typeof protocols === "string" ? [protocols] : [...protocols];
    this.#id = router.native.connect(url, protocolList);
    router.register(this.#id, this);
  }

  addEventListener<K extends SocketEventType>(
    type: K,
    listener: (event: SocketEventMap[K]) => void,
    options?: { readonly once?: boolean },
  ): void {
    const entries = this.#listeners.get(type) ?? [];
    const fn = listener as (event: SocketEventMap[SocketEventType]) => void;
    if (entries.some((entry) => entry.listener === fn)) return;
    entries.push({ listener: fn, once: options?.once === true });
    this.#listeners.set(type, entries);
  }

  removeEventListener<K extends SocketEventType>(
    type: K,
    listener: (event: SocketEventMap[K]) => void,
  ): void {
    const entries = this.#listeners.get(type);
    if (entries === undefined) return;
    const fn = listener as (event: SocketEventMap[SocketEventType]) => void;
    this.#listeners.set(
      type,
      entries.filter((entry) => entry.listener !== fn),
    );
  }

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (this.readyState === NativeConnectWebSocket.CONNECTING) {
      throw new Error("InvalidStateError: WebSocket is still connecting");
    }
    if (this.readyState !== NativeConnectWebSocket.OPEN) return;
    if (typeof data === "string") {
      this.#router.native.sendText(this.#id, data);
    } else {
      this.#router.native.sendBinary(this.#id, toUint8Array(data));
    }
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState >= NativeConnectWebSocket.CLOSING) return;
    this.readyState = NativeConnectWebSocket.CLOSING;
    this.#router.native.close(this.#id, code, reason);
  }

  handleOpen(): void {
    if (this.readyState !== NativeConnectWebSocket.CONNECTING) return;
    this.readyState = NativeConnectWebSocket.OPEN;
    const event: SocketEventMap["open"] = { type: "open" };
    this.onopen?.(event);
    this.#dispatch("open", event);
  }

  handleMessage(event: { readonly text?: string; readonly data?: Uint8Array }): void {
    if (this.readyState !== NativeConnectWebSocket.OPEN) return;
    const payload =
      event.text !== undefined
        ? event.text
        : event.data !== undefined
          ? toStandaloneArrayBuffer(event.data)
          : undefined;
    if (payload === undefined) return;
    const messageEvent: SocketEventMap["message"] = { type: "message", data: payload };
    this.onmessage?.(messageEvent);
    this.#dispatch("message", messageEvent);
  }

  handleError(event: { readonly message: string }): void {
    if (this.readyState === NativeConnectWebSocket.CLOSED) return;
    const errorEvent: SocketEventMap["error"] = { type: "error", message: event.message };
    this.onerror?.(errorEvent);
    this.#dispatch("error", errorEvent);
  }

  handleClose(event: {
    readonly code: number;
    readonly reason: string;
    readonly wasClean: boolean;
  }): void {
    if (this.readyState === NativeConnectWebSocket.CLOSED) return;
    this.readyState = NativeConnectWebSocket.CLOSED;
    this.#router.unregister(this.#id);
    const closeEvent: SocketEventMap["close"] = {
      type: "close",
      code: event.code,
      reason: event.reason,
      wasClean: event.wasClean,
    };
    this.onclose?.(closeEvent);
    this.#dispatch("close", closeEvent);
  }

  #dispatch(type: SocketEventType, event: SocketEventMap[SocketEventType]): void {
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

class FallbackConnectWebSocket implements ControlWebSocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  readonly #socket: ControlWebSocketLike;

  constructor(
    BaseWebSocket: ControlWebSocketConstructor,
    url: string,
    protocols?: string | Array<string>,
  ) {
    this.url = url;
    this.#socket =
      protocols === undefined ? new BaseWebSocket(url) : new BaseWebSocket(url, protocols);
    this.#socket.onopen = (event) => {
      this.onopen?.(event);
    };
    this.#socket.onmessage = (event) => {
      try {
        const data = normalizeIncomingData(event.data);
        this.onmessage?.({ data });
      } catch {
        this.close(1003, "Unsupported message payload");
      }
    };
    this.#socket.onclose = (event) => {
      this.onclose?.(event);
    };
    this.#socket.onerror = (event) => {
      this.onerror?.(event);
    };
  }

  get readyState(): number {
    return this.#socket.readyState;
  }

  get binaryType(): string {
    return this.#socket.binaryType;
  }

  set binaryType(value: string) {
    this.#socket.binaryType = value;
  }

  get bufferedAmount(): number {
    return finiteBufferedAmount(this.#socket.bufferedAmount);
  }

  send(data: string | ArrayBuffer | Uint8Array): void {
    this.#socket.send(data);
  }

  close(code?: number, reason?: string): void {
    this.#socket.close(code, reason);
  }
}

function loadOptionalT3WebSocket(): T3NativeWebSocketModule | null {
  try {
    const expo = require("expo") as typeof import("expo");
    return expo.requireOptionalNativeModule<T3NativeWebSocketModule>("T3WebSocket");
  } catch {
    return null;
  }
}

export interface CreateConnectWebSocketOptions {
  readonly nativeModule?: T3NativeWebSocketModule | null;
  readonly fallbackWebSocket?: ControlWebSocketConstructor;
}

export function createConnectWebSocketConstructor(
  options: CreateConnectWebSocketOptions = {},
): ControlWebSocketConstructor {
  const nativeModule =
    options.nativeModule !== undefined ? options.nativeModule : loadOptionalT3WebSocket();

  if (nativeModule !== null) {
    const router = new NativeSocketRouter(nativeModule);
    return class T3ConnectWebSocket extends NativeConnectWebSocket {
      constructor(url: string, protocols?: string | Array<string>) {
        super(router, url, protocols);
      }
    };
  }

  const Fallback =
    options.fallbackWebSocket ?? (globalThis.WebSocket as unknown as ControlWebSocketConstructor);
  return class FallbackConnectSocket extends FallbackConnectWebSocket {
    constructor(url: string, protocols?: string | Array<string>) {
      super(Fallback, url, protocols);
    }
  };
}

let cachedDefaultConstructor: ControlWebSocketConstructor | null = null;

export function getConnectWebSocketConstructor(): ControlWebSocketConstructor {
  cachedDefaultConstructor ??= createConnectWebSocketConstructor();
  return cachedDefaultConstructor;
}
