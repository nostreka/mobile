import type { PreviewStreamInput } from "@t3tools/client-runtime/preview/server-browser-stream";

export type GeckoFrameCommand =
  | {
      readonly type: "remote-tabs-command";
      readonly command: Extract<PreviewStreamInput, { type: "navigate" | "reload" | "history" }>;
    }
  | {
      readonly type: "remote-tabs-labels";
      readonly page: string;
      readonly texts: Readonly<Record<string, string>>;
    };

export interface GeckoFrameState {
  readonly type: "remote-tabs-state";
  /** "private" while another of the owner's devices hides the page. */
  readonly phase: "loading" | "ready" | "empty" | "failed" | "private";
  /** Firefox turned the last action down, for example because its target moved. */
  readonly refused: boolean;
  /** Why, when the person can do something about it. */
  readonly detail?: string;
}

const ACK = JSON.stringify({ type: "ack" });
const MAX_PATCH_BYTES = 32 * 1024 * 1024;

/**
 * Shows a tab of a host whose browser is Firefox. Such a host sends page patches to the viewer in
 * a sandboxed frame instead of JPEG frames. Adapted from nostreka/nostreka@be7588b
 * (client/view/gecko-viewer.js, client/thread-media.mjs), MPL-2.0.
 */
export function createGeckoPane(options: {
  readonly container: HTMLElement;
  readonly viewer: string;
  readonly labels: {
    readonly page: string;
    readonly pageInput: string;
    readonly viewer: Readonly<Record<string, string>>;
  };
  readonly interactive: boolean;
  readonly send: (data: string) => void;
  readonly onState: (state: GeckoFrameState) => void;
}) {
  const pending = new Map<number, number>();
  let frame: HTMLIFrameElement | null = null;
  let port: MessagePort | null = null;
  let grant = "";
  // Browser runs a command only under the grant that the person saw when giving it.
  let epoch: number | undefined;
  let phase: GeckoFrameState["phase"] = "loading";
  let repeated = false;
  let sequence = 0;
  let packet: { readonly id: number; readonly bytes: Uint8Array; filled: number } | null = null;

  const detach = () => {
    port?.close();
    port = null;
    pending.clear();
    frame?.remove();
    frame = null;
    grant = "";
    phase = "loading";
    repeated = false;
  };

  // The frame belongs to one grant: a change of control replaces it, so nothing queued under the
  // old one can run or paint under the next.
  const attach = (interactive: boolean) => {
    const shown = epoch;
    const next = document.createElement("iframe");
    next.setAttribute("sandbox", "allow-scripts");
    next.title = options.labels.page;
    next.srcdoc = options.viewer;
    next.addEventListener("load", () => {
      if (frame !== next || port !== null) return;
      const channel = new MessageChannel();
      port = channel.port1;
      const own = port;
      own.addEventListener("message", (event: MessageEvent) => {
        if (port !== own) return;
        const { id, command } = (event.data ?? {}) as {
          readonly id?: unknown;
          readonly command?: { readonly op?: unknown; readonly scroll?: unknown };
        };
        const op = command?.op;
        const watches = op === "attach" || (op === "sync" && !command?.scroll);
        if (
          typeof id !== "number" ||
          !Number.isSafeInteger(id) ||
          id < 1 ||
          typeof op !== "string" ||
          // Moves the tab to the person's own logins, which only they may choose.
          op === "profile" ||
          (!interactive && !watches)
        ) {
          return port.postMessage({ id, error: "refused" });
        }
        // Numbers stay unique for the whole stream, so a late patch never reaches a new frame.
        pending.set(++sequence, id);
        options.send(JSON.stringify({ type: "gecko", id: sequence, epoch: shown, command }));
      });
      own.start();
      const labels: GeckoFrameCommand = {
        type: "remote-tabs-labels",
        page: options.labels.page,
        texts: { ...options.labels.viewer, field: options.labels.pageInput },
      };
      next.contentWindow?.postMessage(labels, "*");
      next.contentWindow?.postMessage({ type: "remote-tabs", interactive }, "*", [channel.port2]);
    });
    frame = next;
    options.container.append(next);
  };

  const replace = (next: string) => {
    detach();
    grant = next;
    const [, , controller, canOperate] = JSON.parse(next) as ReadonlyArray<unknown>;
    attach(options.interactive && controller === "you" && canOperate === true);
  };

  const onFrameMessage = (event: MessageEvent) => {
    if (frame === null || event.source !== frame.contentWindow) return;
    const state = event.data as GeckoFrameState;
    if (state?.type !== "remote-tabs-state") return;
    phase = state.phase;
    if (phase === "failed" && repeated) return replace(grant);
    options.onState(state);
  };
  window.addEventListener("message", onFrameMessage);

  const receiveBytes = (data: ArrayBuffer) => {
    options.send(ACK);
    if (packet === null) return;
    const bytes = new Uint8Array(data);
    if (packet.filled + bytes.byteLength > packet.bytes.byteLength) {
      packet = null;
      return;
    }
    packet.bytes.set(bytes, packet.filled);
    packet.filled += bytes.byteLength;
    if (packet.filled < packet.bytes.byteLength) return;
    const { id, bytes: patch } = packet;
    packet = null;
    const request = pending.get(id);
    if (request === undefined) return;
    pending.delete(id);
    const raw = patch.buffer;
    port?.postMessage({ id: request, raw }, [raw as ArrayBuffer]);
  };

  return {
    get active() {
      return frame !== null || phase === "private";
    },
    /** True when the message was the viewer's own and the stream client must not see it. */
    receive(data: string | ArrayBuffer): boolean {
      if (typeof data !== "string") {
        if (frame === null) return false;
        receiveBytes(data);
        return true;
      }
      let message: Record<string, unknown>;
      try {
        message = Object(JSON.parse(data));
      } catch {
        return false;
      }
      if (message.type === "control") {
        if (message.renderer !== "gecko-v1") return false;
        epoch = message.remoteBrowser === true ? (message.epoch as number) : undefined;
        const next = JSON.stringify([
          message.generation,
          message.private,
          message.controller,
          message.canOperate,
        ]);
        // The host repeats an unchanged grant once a private sign-in has really ended. A frame
        // refused before that asks again.
        if (
          message.remoteBrowser === true &&
          message.private === true &&
          message.controller !== "you"
        ) {
          // Browser refuses every request of this viewer, so there is nothing to load.
          detach();
          grant = next;
          phase = "private";
          options.onState({ type: "remote-tabs-state", phase, refused: false });
        } else if (next !== grant || phase === "failed") replace(next);
        else if (phase === "loading") repeated = true;
        return false;
      }
      if (message.type === "geckoRefresh") {
        port?.postMessage({ type: "refresh" });
        return true;
      }
      if (message.type !== "gecko") return false;
      const { id, bytes, error } = message as {
        readonly id: number;
        readonly bytes?: number;
        readonly error?: string;
      };
      if (error !== undefined) {
        if (packet?.id === id) packet = null;
        const request = pending.get(id);
        pending.delete(id);
        if (request !== undefined) port?.postMessage({ id: request, error });
      } else if (typeof bytes === "number" && bytes >= 4 && bytes <= MAX_PATCH_BYTES) {
        packet = { id, bytes: new Uint8Array(bytes), filled: 0 };
      }
      return true;
    },
    command(input: PreviewStreamInput) {
      if (input.type !== "navigate" && input.type !== "reload" && input.type !== "history") return;
      const message: GeckoFrameCommand = { type: "remote-tabs-command", command: input };
      frame?.contentWindow?.postMessage(message, "*");
    },
    /** The connection ended; the next one brings its own grant. */
    disconnect() {
      detach();
      packet = null;
    },
    stop() {
      detach();
      packet = null;
      window.removeEventListener("message", onFrameMessage);
    },
  };
}
