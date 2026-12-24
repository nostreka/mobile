import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import type { PreviewStreamHostSetup } from "@t3tools/contracts";
import type {
  PreviewStreamControl,
  PreviewStreamDownload,
  PreviewStreamFileChooser,
  PreviewStreamSelectMenu,
} from "@t3tools/client-runtime/preview/server-browser-stream";

import type { MediaSocketRequest } from "../../nostreka/mediaBridge";

export interface PreviewStreamConfiguration {
  readonly access: DeviceHubAccess;
  /** The host is reached through Nostreka Connect, so the app carries the stream's socket. */
  readonly connect: boolean;
  readonly threadId: string;
  readonly tabId: string;
  readonly interactive: boolean;
  readonly background: string;
  /** Translated in React Native: the WebView cannot load the catalogs. */
  readonly labels: {
    readonly page: string;
    readonly pageInput: string;
    readonly pictureInPictureNotReady: string;
    readonly pictureInPictureUnavailable: string;
    readonly emptyPage: string;
    readonly refused: string;
    readonly hidden: string;
    /** Texts of the Firefox viewer, by the keys it asks for. */
    readonly viewer: Readonly<Record<string, string>>;
  };
}

export type PreviewStreamMessage =
  | ({
      readonly type: "control";
      /** The tab runs in Firefox, which takes fewer commands than Chromium. */
      readonly gecko?: true;
    } & PreviewStreamControl)
  | MediaSocketRequest
  | {
      readonly type: "status";
      readonly status: "connecting" | "streaming" | "error";
      readonly detail?: string;
    }
  | { readonly type: "unauthorized" }
  | { readonly type: "gone" }
  | ({ readonly type: "hostSetup" } & PreviewStreamHostSetup)
  | { readonly type: "viewport"; readonly width: number; readonly height: number }
  /** The direction a drag scrolls the page, sent every few dozen pixels of it. */
  | { readonly type: "scroll"; readonly direction: "up" | "down" }
  | { readonly type: "clipboard"; readonly text: string }
  /** Whether the field that the agent asked about is on the page. */
  | { readonly type: "revealed"; readonly kept: string; readonly found: boolean }
  /** Whether everything the person did in the page has arrived. */
  | { readonly type: "settled"; readonly attempt: number; readonly ok: boolean }
  | ({ readonly type: "download" } & PreviewStreamDownload)
  | { readonly type: "fileChooser"; readonly chooser: PreviewStreamFileChooser | null }
  | { readonly type: "selectMenu"; readonly menu: PreviewStreamSelectMenu | null }
  | {
      readonly type: "pictureInPicture";
      readonly supported: boolean;
      readonly active: boolean;
      readonly detail?: string;
    };

export function previewStreamDocument(
  configuration: string,
  script: string,
  stoppedDetail: string,
  geckoViewer: string | null,
  token: string,
) {
  const safeConfiguration = configuration.replace(/</g, "\\u003c");
  const safeScript = script.replace(/<\/script/gi, "<\\/script");
  const safeViewer = JSON.stringify(geckoViewer).replace(/</g, "\\u003c");
  const safeStoppedDetail = JSON.stringify(stoppedDetail).replace(/</g, "\\u003c");
  const failure = `window.ReactNativeWebView.postMessage(JSON.stringify({token:${JSON.stringify(token)},message:{type:"status",status:"error",detail:${safeStoppedDetail}}}));`;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- WebView document markup
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>
  html, body { height: 100%; overflow: hidden; }
  body { margin: 0; }
  body > div { position: fixed; left: 0; top: 0; width: 100%; height: 100%; overflow: hidden; }
  canvas, video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
  canvas { touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
  video { pointer-events: none; }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; }
  /* The page's frame joins the document later, so without a layer it would cover this. */
  .notice {
    position: absolute; z-index: 1; left: 16px; right: 16px; bottom: 16px; padding: 12px 16px; border-radius: 12px;
    background: rgba(0,0,0,.78); color: #fff; font: 15px/1.35 system-ui; text-align: center; pointer-events: none;
  }
  .notice[hidden] { display: none; }
  /* The agent's pointer, positioned over the letterboxed frame by the viewer script. */
  .agent-cursor {
    position: absolute; left: 0; top: 0; width: 20px; height: 20px; pointer-events: none;
    opacity: 0; transition: opacity 150ms ease-out, transform 150ms ease-out;
  }
  .agent-cursor svg { position: relative; display: block; filter: drop-shadow(0 1px 1px rgba(0,0,0,.35)); }
  .agent-cursor .ping {
    position: absolute; left: 2px; top: 2px; width: 16px; height: 16px; border-radius: 50%;
    background: rgba(59,130,246,.3); animation: agent-cursor-ping 600ms ease-out forwards;
  }
  @keyframes agent-cursor-ping { from { transform: scale(.6); opacity: 1; } to { transform: scale(2.2); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) {
    .agent-cursor { transition: none; }
    .agent-cursor .ping { animation: none; opacity: 0; }
  }
  /* Pinned so focus never scrolls; 16px keeps iOS from zooming on focus. */
  textarea {
    position: fixed; left: 0; top: 0; width: 1px; height: 1px;
    padding: 0; margin: -1px; border: 0; overflow: hidden;
    clip: rect(0, 0, 0, 0); white-space: nowrap; font-size: 16px;
  }
</style></head><body><script>window.addEventListener("error",function(){${failure}});window.addEventListener("unhandledrejection",function(){${failure}});\n${safeScript}\ntry{T3PreviewStream.start(${safeConfiguration},${safeViewer},${JSON.stringify(token)});}catch{${failure}}</script></body></html>`;
}

/**
 * react-native-webview gives its message bridge to every frame, also to the sandboxed one that
 * draws Firefox pages. Only this document knows its token, so only its messages are read.
 */
export function previewStreamMessage(data: string, token: string): PreviewStreamMessage | null {
  try {
    const envelope = JSON.parse(data) as {
      readonly token?: unknown;
      readonly message: PreviewStreamMessage;
    } | null;
    return envelope?.token === token ? envelope.message : null;
  } catch {
    return null;
  }
}
