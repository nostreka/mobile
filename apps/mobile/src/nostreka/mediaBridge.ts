import type { EnvironmentId, RemoteBrowserDescriptor } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { BrowserCatalogTab, PageChange, PageChangeResult } from "./connect/browser-page.d.mts";
import { type BrowserTabStream, nostrekaBrowserTabs } from "./browserTabs";
import type { nostrekaHostRouter } from "./hostRouter";
import type { MediaEvents, MediaStream } from "./mediaChannel";
import { bytesToBase64 } from "./remoteClient";

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));
const socket = { type: Schema.Literal("socket"), id: PositiveInt };
const MediaSocketRequest = Schema.Union([
  Schema.Struct({
    ...socket,
    event: Schema.Literal("open"),
    maxWidth: PositiveInt,
    maxHeight: PositiveInt,
  }),
  Schema.Struct({ ...socket, event: Schema.Literal("send"), data: Schema.String }),
  Schema.Struct({ ...socket, event: Schema.Literal("close") }),
]);
const isMediaSocketRequest = Schema.is(MediaSocketRequest);

/** What the WebView's stand-in for WebSocket asks of the app. */
export type MediaSocketRequest = typeof MediaSocketRequest.Type;

export type MediaSocketEvent =
  | { readonly type: "open" }
  | { readonly type: "text"; readonly data: string }
  | { readonly type: "binary"; readonly base64: string }
  | { readonly type: "close"; readonly code: number; readonly reason: string };

/**
 * Carries a preview WebView's stream sockets over the host's Connect channel. The app names the
 * tab, so the WebView can only ask for the one it was opened for.
 */
export function createMediaBridge(
  router: Pick<typeof nostrekaHostRouter, "openMedia">,
  baseUrl: string,
  tab: { readonly threadId: string; readonly tabId: string; readonly interactive: boolean },
  emit: (id: number, event: MediaSocketEvent) => void,
  /** Set for a tab in the owner's Browser, which the phone reaches without the host. */
  browser?: {
    readonly remote: RemoteBrowserDescriptor;
    readonly environmentId: EnvironmentId;
    readonly onFollow: (page: BrowserCatalogTab) => void;
  },
) {
  const streams = new Map<number, MediaStream>();
  let stopped = false;
  let current: BrowserTabStream | null = null;

  const open = (id: number, maxWidth: number, maxHeight: number) => {
    streams.get(id)?.close();
    const events: MediaEvents = {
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
    };
    if (browser) {
      current = nostrekaBrowserTabs.open(
        browser.remote,
        browser.environmentId,
        events,
        browser.onFollow,
      );
      streams.set(id, current);
      return;
    }
    const stream = router.openMedia(
      baseUrl,
      { ...tab, maxWidth, maxHeight, render: "gecko-v1" },
      events,
    );
    streams.set(id, stream);
  };

  return {
    receive(request: unknown) {
      if (stopped || !isMediaSocketRequest(request)) return;
      if (request.event === "open") open(request.id, request.maxWidth, request.maxHeight);
      else if (request.event === "send")
        // The WebView can post input before it hears that its stream has ended. A tab in the
        // owner's Browser remembers that as lost. Any later stream opens only after this.
        (streams.get(request.id) ?? current)?.send(request.data);
      else {
        streams.get(request.id)?.close();
        streams.delete(request.id);
      }
    },
    /**
     * Takes the tab in the owner's Browser or hands it back. It never goes through the WebView, and
     * what Browser answers still counts after `stop`.
     */
    change: (change: PageChange): Promise<PageChangeResult> =>
      stopped || current === null ? Promise.resolve({ changed: false }) : current.change(change),
    /** The WebView may already be gone, so its own close message cannot be relied on. */
    stop() {
      stopped = true;
      for (const stream of streams.values()) stream.close();
      streams.clear();
    },
  };
}
