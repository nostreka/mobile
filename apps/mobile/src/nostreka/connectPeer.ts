import type { ConnectChannelOpenOptions } from "./connect/transport.d.mts";

export type ConnectPeerConstructor = NonNullable<ConnectChannelOpenOptions["Peer"]>;

let cachedPeer: ConnectPeerConstructor | null | undefined;

function hasNativeWebRtcModule(): boolean {
  try {
    // Load lazily so unit tests and older native binaries without WebRTCModule fall back to relay.
    const rn = require("react-native") as {
      readonly NativeModules?: { readonly WebRTCModule?: unknown };
    };
    return rn.NativeModules?.WebRTCModule != null;
  } catch {
    return false;
  }
}

/**
 * Returns the native `RTCPeerConnection` constructor for Connect's direct WebRTC data channel,
 * or `null` when the native module is absent (older dev clients or non-native test runtimes).
 */
export function getConnectPeerConnectionConstructor(): ConnectPeerConstructor | null {
  if (cachedPeer !== undefined) return cachedPeer;
  if (!hasNativeWebRtcModule()) {
    cachedPeer = null;
    return null;
  }
  try {
    const webrtc = require("react-native-webrtc") as {
      readonly RTCPeerConnection?: unknown;
    };
    cachedPeer =
      typeof webrtc.RTCPeerConnection === "function"
        ? (webrtc.RTCPeerConnection as ConnectPeerConstructor)
        : null;
  } catch {
    cachedPeer = null;
  }
  return cachedPeer;
}
