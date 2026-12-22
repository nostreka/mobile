import type { MediaSocketEvent, MediaSocketRequest } from "../../nostreka/mediaBridge";

interface ConnectSocketOptions {
  readonly post: (request: MediaSocketRequest) => void;
  readonly onOpen: (socket: WebSocket) => void;
  /** Takes a message before the socket's listeners; true keeps it from them. */
  readonly intercept: (data: string | ArrayBuffer) => boolean;
  readonly onClose: () => void;
}

const sockets = new Map<number, (event: MediaSocketEvent) => void>();
let sequence = 0;

/** Called from React Native with what the host sent. */
export function deliverSocketEvent(id: number, event: MediaSocketEvent) {
  sockets.get(id)?.(event);
}

function decode(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** A WebSocket whose traffic crosses the app's Connect channel, because the page cannot dial it. */
export function connectSocketClass(options: ConnectSocketOptions): typeof WebSocket {
  class ConnectSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readonly #id = ++sequence;
    binaryType = "arraybuffer";
    readyState = ConnectSocket.CONNECTING;

    constructor(url: string) {
      super();
      sockets.set(this.#id, (event) => this.#receive(event));
      const size = new URL(url).searchParams;
      options.post({
        type: "socket",
        id: this.#id,
        event: "open",
        maxWidth: Number(size.get("maxWidth")),
        maxHeight: Number(size.get("maxHeight")),
      });
    }

    send(data: string) {
      if (this.readyState !== ConnectSocket.OPEN) return;
      options.post({ type: "socket", id: this.#id, event: "send", data });
    }

    close() {
      if (!sockets.has(this.#id)) return;
      options.post({ type: "socket", id: this.#id, event: "close" });
      this.#end(1000, "");
    }

    #end(code: number, reason: string) {
      sockets.delete(this.#id);
      this.readyState = ConnectSocket.CLOSED;
      options.onClose();
      this.dispatchEvent(new CloseEvent("close", { code, reason }));
    }

    #receive(event: MediaSocketEvent) {
      if (event.type === "close") return this.#end(event.code, event.reason);
      if (event.type === "open") {
        this.readyState = ConnectSocket.OPEN;
        options.onOpen(this as unknown as WebSocket);
        this.dispatchEvent(new Event("open"));
        return;
      }
      const data = event.type === "text" ? event.data : decode(event.base64);
      if (!options.intercept(data)) this.dispatchEvent(new MessageEvent("message", { data }));
    }
  }
  return ConnectSocket as unknown as typeof WebSocket;
}
