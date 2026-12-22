import type { nostrekaHostRouter } from "./hostRouter";
import type { MediaStream } from "./mediaChannel";
import { bytesToBase64 } from "./remoteClient";

/** What the WebView's stand-in for WebSocket asks of the app. */
export type MediaSocketRequest = { readonly type: "socket"; readonly id: number } & (
  | { readonly event: "open"; readonly url: string }
  | { readonly event: "send"; readonly data: string }
  | { readonly event: "close" }
);

export type MediaSocketEvent =
  | { readonly type: "open" }
  | { readonly type: "text"; readonly data: string }
  | { readonly type: "binary"; readonly base64: string }
  | { readonly type: "close"; readonly code: number; readonly reason: string };

/** Carries a preview WebView's stream sockets over the host's Connect channel. */
export function createMediaBridge(
  router: Pick<typeof nostrekaHostRouter, "openMedia">,
  baseUrl: string,
  emit: (id: number, event: MediaSocketEvent) => void,
) {
  const streams = new Map<number, MediaStream>();
  let stopped = false;

  const open = (id: number, url: string) => {
    const query = new URL(url).searchParams;
    const stream = router.openMedia(
      baseUrl,
      {
        threadId: query.get("threadId") ?? "",
        tabId: query.get("tabId") ?? "",
        interactive: query.get("interactive") !== "false",
        maxWidth: Number(query.get("maxWidth")),
        maxHeight: Number(query.get("maxHeight")),
        render: "gecko-v1",
      },
      {
        open: () => emit(id, { type: "open" }),
        message: (data) =>
          emit(
            id,
            typeof data === "string"
              ? { type: "text", data }
              : { type: "binary", base64: bytesToBase64(data) },
          ),
        close: (code, reason) => {
          streams.delete(id);
          emit(id, { type: "close", code, reason });
        },
      },
    );
    streams.set(id, stream);
  };

  return {
    receive(request: MediaSocketRequest) {
      if (stopped) return;
      if (request.event === "open") open(request.id, request.url);
      else if (request.event === "send") streams.get(request.id)?.send(request.data);
      else {
        streams.get(request.id)?.close();
        streams.delete(request.id);
      }
    },
    /** The WebView may already be gone, so its own close message cannot be relied on. */
    stop() {
      stopped = true;
      for (const stream of streams.values()) stream.close();
      streams.clear();
    },
  };
}
