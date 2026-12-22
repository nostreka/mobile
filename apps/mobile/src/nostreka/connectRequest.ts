import { raceWithAbort } from "./hostRouter";

interface NativeConnectRequests {
  connectRequest(
    url: string,
    headers: Record<string, string>,
    body: Uint8Array,
  ): Promise<{ status: number; headers: Record<string, string>; body: Uint8Array<ArrayBuffer> }>;
  renewConnectSession(): void;
}

function loadNative() {
  try {
    const expo = require("expo") as typeof import("expo");
    const native =
      expo.requireOptionalNativeModule<Partial<NativeConnectRequests>>("NostrekaCrypto");
    return native?.connectRequest ? (native as NativeConnectRequests) : null;
  } catch {
    return null;
  }
}
const native = loadNative();

/** Leaves behind a connection that may have died without closing. Android has no such session. */
export const renewConnectConnection = () => native?.renewConnectSession();

export async function connectFetch(
  url: string,
  init: RequestInit & { headers: Record<string, string>; body: string | Uint8Array<ArrayBuffer> },
) {
  if (!native) return fetch(url, init);
  const body = typeof init.body === "string" ? new TextEncoder().encode(init.body) : init.body;
  const response = await raceWithAbort(
    native.connectRequest(url, init.headers, body),
    init.signal ?? undefined,
  );
  return {
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    headers: new Headers(response.headers),
    arrayBuffer: async () => response.body.slice().buffer,
  };
}
