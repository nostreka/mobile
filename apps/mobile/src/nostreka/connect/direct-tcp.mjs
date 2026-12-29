// SPDX-License-Identifier: MPL-2.0
// Adapted from nostreka/nostreka@55397e74 (shared/direct-tcp.mjs).
// Mobile adaptation: client-only dialer using WebCrypto (backed by NostrekaCrypto on Hermes)
// and the NostrekaDirectTcp native Expo module, with iOS Local Network denial detection.
import { encode, decode } from "./transport.mjs";

const utf8 = new TextEncoder();
const text = new TextDecoder("utf-8", { fatal: true });
const MAGIC = utf8.encode("NSD1");
const HELLO_LEN = 133;
const MAX_MODE_FRAME = 4096;
const MAX_PACKET_FRAME = 65536;
const HANDSHAKE_TIMEOUT = 5000;
const ZERO_NONCE = new Uint8Array(12);
const MODE_AAD = utf8.encode("nostreka/direct/1/mode");

export class LocalNetworkDeniedError extends Error {
  readonly = true;
  localNetworkDenied = true;
  constructor(message = "local_network_denied") {
    super(message);
    this.name = "LocalNetworkDeniedError";
  }
}

export function isLocalNetworkDeniedError(error) {
  return Boolean(
    error &&
    typeof error === "object" &&
    (error instanceof LocalNetworkDeniedError || error.localNetworkDenied === true),
  );
}

function concatBytes(...parts) {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function bytesEqual(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function isIpv4(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

function isIpv6(ip) {
  const base = ip.split("%")[0];
  return base.includes(":") && /^[0-9a-fA-F:.]+$/.test(base);
}

export function classifyPrivateIp(ip) {
  if (typeof ip !== "string" || !ip) return null;
  if (isIpv4(ip)) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts;
    if (a === 127 || a === 0 || (a === 169 && b === 254) || a >= 224) return null;
    if (a === 100 && (b & 0xc0) === 64) return "tailnet";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "lan";
    return null;
  }
  if (isIpv6(ip)) {
    const lower = ip.toLowerCase().split("%")[0];
    if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("ff"))
      return null;
    const firstHex = lower.split(":")[0];
    if (!firstHex) return null;
    const seg0 = Number.parseInt(firstHex, 16);
    if (!Number.isFinite(seg0)) return null;
    if ((seg0 & 0xfe00) === 0xfc00) {
      if (lower.startsWith("fd7a:115c:a1e0:")) return "tailnet";
      return "lan";
    }
    return null;
  }
  return null;
}

export function parseCustomAddress(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 255) return null;
  let host, portStr;
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end < 2 || trimmed[end + 1] !== ":") return null;
    host = trimmed.slice(1, end);
    portStr = trimmed.slice(end + 2);
  } else {
    const colon = trimmed.lastIndexOf(":");
    if (colon < 1 || trimmed.indexOf(":") !== colon) return null;
    host = trimmed.slice(0, colon);
    portStr = trimmed.slice(colon + 1);
  }
  if (!/^\d{1,5}$/.test(portStr)) return null;
  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (!host || /\s/.test(host)) return null;
  const ipKind = classifyPrivateIp(host);
  const kind = ipKind ?? (host.toLowerCase().endsWith(".ts.net") ? "tailnet" : "lan");
  return { host, port, kind, custom: true };
}

export function formatAddress({ host, port }) {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

export async function generateEphemeralKeypair() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, [
    "deriveBits",
  ]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKey: pub };
}

async function hmacSha256(keyBytes, ...parts) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, concatBytes(...parts));
  return new Uint8Array(sig);
}

function computeLookupTag(secretBytes, clientNonce, clientEphPub) {
  return hmacSha256(secretBytes, utf8.encode("nostreka/direct/1/tag"), clientNonce, clientEphPub);
}

function computeConfirm(keyBytes, label, clientNonce, serverNonce) {
  return hmacSha256(keyBytes, utf8.encode(label), clientNonce, serverNonce);
}

async function deriveDirectKeys(
  route,
  ownEphPrivate,
  peerEphPubBytes,
  serverNonce,
  clientNonce,
  serverEphPub,
  clientEphPub,
) {
  if (peerEphPubBytes.length !== 65 || peerEphPubBytes[0] !== 0x04) {
    throw new Error("Invalid ephemeral key.");
  }
  const peerKey = await crypto.subtle.importKey(
    "raw",
    peerEphPubBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: peerKey }, ownEphPrivate, 256),
  );
  const secret = decode(route.secret);
  const ikm = concatBytes(secret, shared);
  const material = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const salt = decode(route.id);
  const base = [
    "nostreka/direct/1",
    route.id,
    route.host,
    route.device,
    route.service,
    encode(serverNonce),
    encode(clientNonce),
    encode(serverEphPub),
    encode(clientEphPub),
  ];
  async function expand(sender) {
    const bits = await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt,
        info: utf8.encode(JSON.stringify([...base, sender])),
      },
      material,
      256,
    );
    return new Uint8Array(bits);
  }
  const [hostKeyBytes, deviceKeyBytes, attachBytes] = await Promise.all([
    expand("host"),
    expand("device"),
    expand("attach-token"),
  ]);
  const [hostCipher, deviceCipher, serverConfirm, clientConfirm] = await Promise.all([
    crypto.subtle.importKey("raw", hostKeyBytes, { name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]),
    crypto.subtle.importKey("raw", deviceKeyBytes, { name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]),
    computeConfirm(hostKeyBytes, "nostreka/direct/1/server-confirm", clientNonce, serverNonce),
    computeConfirm(deviceKeyBytes, "nostreka/direct/1/client-confirm", clientNonce, serverNonce),
  ]);
  return {
    hostCipher,
    deviceCipher,
    attachToken: encode(attachBytes),
    serverConfirm,
    clientConfirm,
  };
}

let nativeModuleCache;
let nativeDispatchInstalled = false;
const nativeSockets = new Map();

function loadNativeDirectTcp() {
  if (nativeModuleCache !== undefined) return nativeModuleCache;
  try {
    const expo = require("expo");
    nativeModuleCache = expo.requireOptionalNativeModule("NostrekaDirectTcp") ?? null;
  } catch {
    nativeModuleCache = null;
  }
  return nativeModuleCache;
}

export function isDirectTcpAvailable() {
  return loadNativeDirectTcp() !== null;
}

function ensureNativeDispatch(mod) {
  if (nativeDispatchInstalled) return;
  nativeDispatchInstalled = true;
  mod.addListener("open", (event) => {
    nativeSockets.get(event?.id)?.handleOpen();
  });
  mod.addListener("data", (event) => {
    if (!event?.data) return;
    const bytes = event.data instanceof Uint8Array ? event.data : new Uint8Array(event.data);
    nativeSockets.get(event.id)?.handleData(bytes);
  });
  mod.addListener("error", (event) => {
    const err = event?.localNetworkDenied
      ? new LocalNetworkDeniedError(event?.message || "Local network access denied.")
      : new Error(event?.message || "Direct TCP error.");
    nativeSockets.get(event?.id)?.handleError(err);
  });
  mod.addListener("close", (event) => {
    const sock = nativeSockets.get(event?.id);
    if (!sock) return;
    nativeSockets.delete(event.id);
    sock.handleClose(Boolean(event?.localNetworkDenied));
  });
}

function connectNativeSocket(host, port, timeoutMs) {
  const mod = loadNativeDirectTcp();
  if (!mod) throw new Error("Direct TCP module unavailable.");
  ensureNativeDispatch(mod);
  const listeners = { open: new Set(), data: new Set(), error: new Set(), close: new Set() };
  let destroyed = false;
  let id = -1;

  const wrapper = {
    get destroyed() {
      return destroyed;
    },
    on(event, fn) {
      listeners[event]?.add(fn);
    },
    off(event, fn) {
      listeners[event]?.delete(fn);
    },
    write(bytes) {
      if (destroyed || id < 0) throw new Error("Closed.");
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      mod.send(id, buf);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (id >= 0) {
        nativeSockets.delete(id);
        try {
          mod.close(id);
        } catch {
          /* ignore */
        }
      }
      for (const fn of Array.from(listeners.close)) fn();
    },
    handleOpen() {
      if (destroyed) return;
      for (const fn of Array.from(listeners.open)) fn();
    },
    handleData(bytes) {
      if (destroyed) return;
      for (const fn of Array.from(listeners.data)) fn(bytes);
    },
    handleError(err) {
      if (destroyed) return;
      for (const fn of Array.from(listeners.error)) fn(err);
    },
    handleClose(localNetworkDenied) {
      if (destroyed) return;
      destroyed = true;
      if (localNetworkDenied) {
        const err = new LocalNetworkDeniedError();
        for (const fn of Array.from(listeners.error)) fn(err);
      }
      for (const fn of Array.from(listeners.close)) fn();
    },
  };

  id = mod.connect(host, port, timeoutMs);
  nativeSockets.set(id, wrapper);
  return wrapper;
}

class SocketReader {
  #socket;
  #chunks = [];
  #buffered = 0;
  #waiter = null;
  #ended = false;
  #error = null;
  #onData;
  #onError;
  #onClose;

  constructor(socket) {
    this.#socket = socket;
    this.#onData = (chunk) => {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      if (!bytes.byteLength) return;
      this.#chunks.push(bytes);
      this.#buffered += bytes.byteLength;
      this.#flush();
    };
    this.#onError = (err) => {
      if (!this.#error) this.#error = err instanceof Error ? err : new Error(String(err));
      this.#ended = true;
      this.#flush();
    };
    this.#onClose = () => {
      this.#ended = true;
      this.#flush();
    };
    socket.on("data", this.#onData);
    socket.on("error", this.#onError);
    socket.on("close", this.#onClose);
  }

  #flush() {
    const w = this.#waiter;
    if (!w) return;
    if (this.#buffered >= w.need) {
      this.#waiter = null;
      w.resolve(this.#take(w.need));
    } else if (this.#ended) {
      this.#waiter = null;
      w.reject(this.#error ?? new Error("Closed."));
    }
  }

  #take(n) {
    const out = new Uint8Array(n);
    let offset = 0;
    while (offset < n) {
      const head = this.#chunks[0];
      const take = Math.min(head.byteLength, n - offset);
      out.set(head.subarray(0, take), offset);
      offset += take;
      this.#buffered -= take;
      if (take === head.byteLength) this.#chunks.shift();
      else this.#chunks[0] = head.subarray(take);
    }
    return out;
  }

  readExact(n) {
    if (this.#buffered >= n) return Promise.resolve(this.#take(n));
    if (this.#ended) return Promise.reject(this.#error ?? new Error("Closed."));
    return new Promise((resolve, reject) => {
      this.#waiter = { need: n, resolve, reject };
    });
  }

  async readFrame(maxLen) {
    const lenBuf = await this.readExact(4);
    const len = new DataView(lenBuf.buffer, lenBuf.byteOffset, 4).getUint32(0);
    if (!len || len > maxLen) throw new Error("Invalid frame length.");
    return this.readExact(len);
  }

  detach() {
    this.#socket.off("data", this.#onData);
    this.#socket.off("error", this.#onError);
    this.#socket.off("close", this.#onClose);
    const remaining = this.#buffered ? concatBytes(...this.#chunks) : null;
    this.#chunks = [];
    this.#buffered = 0;
    return remaining;
  }
}

function writeFrame(socket, bytes) {
  const frame = new Uint8Array(4 + bytes.byteLength);
  new DataView(frame.buffer).setUint32(0, bytes.byteLength);
  frame.set(bytes, 4);
  socket.write(frame);
}

function createTcpTransport(socket, kind, leftover) {
  let closed = false;
  let chunks = leftover?.byteLength ? [leftover] : [];
  let buffered = leftover?.byteLength ?? 0;
  let onpacket = null;
  let onclose = null;

  function drain() {
    while (!closed && buffered >= 4) {
      const head = chunks.length === 1 ? chunks[0] : concatBytes(...chunks);
      if (chunks.length > 1) chunks = [head];
      const len = new DataView(head.buffer, head.byteOffset, 4).getUint32(0);
      if (!len || len > MAX_PACKET_FRAME) {
        close();
        return;
      }
      if (buffered < 4 + len) return;
      const frame = head.slice(4, 4 + len);
      if (buffered === 4 + len) {
        chunks = [];
        buffered = 0;
      } else {
        chunks = [head.subarray(4 + len)];
        buffered -= 4 + len;
      }
      onpacket?.(frame);
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    chunks = [];
    buffered = 0;
    socket.destroy();
    onclose?.();
  }

  socket.on("data", (chunk) => {
    if (closed) return;
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    if (!bytes.byteLength) return;
    chunks.push(bytes);
    buffered += bytes.byteLength;
    if (buffered > 1024 * 1024) return close();
    drain();
  });
  socket.on("close", close);
  socket.on("error", close);

  return {
    kind,
    get open() {
      return !closed && !socket.destroyed;
    },
    set onpacket(fn) {
      onpacket = fn;
      if (fn && buffered) drain();
    },
    set onclose(fn) {
      onclose = fn;
      if (fn && closed) fn();
    },
    send(packet) {
      if (closed || socket.destroyed || packet.byteLength > MAX_PACKET_FRAME) return false;
      try {
        writeFrame(socket, packet);
        return true;
      } catch {
        close();
        return false;
      }
    },
    close,
  };
}

function withTimeout(promise, ms, socket, signal) {
  let timer;
  const abort = () => {
    socket.destroy();
  };
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("Handshake timeout."));
    }, ms);
    if (signal) {
      if (signal.aborted) {
        socket.destroy();
        reject(signal.reason ?? new Error("Aborted."));
      } else {
        signal.addEventListener(
          "abort",
          () => {
            abort();
            reject(signal.reason ?? new Error("Aborted."));
          },
          { once: true },
        );
      }
    }
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  });
}

async function connectHandshake(addr, route, buildMode, options = {}) {
  const timeoutMs = options.timeoutMs ?? HANDSHAKE_TIMEOUT;
  const connectSocket = options.connectSocket ?? connectNativeSocket;
  const socket = connectSocket(addr.host, addr.port, timeoutMs);
  const reader = new SocketReader(socket);
  try {
    return await withTimeout(
      (async () => {
        await new Promise((resolve, reject) => {
          const onOpen = () => {
            socket.off("error", onErr);
            socket.off("close", onClose);
            resolve();
          };
          const onErr = (err) => {
            socket.off("open", onOpen);
            socket.off("close", onClose);
            reject(err instanceof Error ? err : new Error(String(err)));
          };
          const onClose = () => {
            socket.off("open", onOpen);
            socket.off("error", onErr);
            reject(new Error("Closed."));
          };
          socket.on("open", onOpen);
          socket.on("error", onErr);
          socket.on("close", onClose);
        });

        const clientNonce = crypto.getRandomValues(new Uint8Array(32));
        const clientEph = await generateEphemeralKeypair();
        const tag = await computeLookupTag(decode(route.secret), clientNonce, clientEph.publicKey);
        const clientHello = concatBytes(MAGIC, clientNonce, clientEph.publicKey, tag);
        socket.write(clientHello);

        const serverHello = await reader.readExact(HELLO_LEN);
        if (!bytesEqual(serverHello.subarray(0, 4), MAGIC)) throw new Error("Bad magic.");
        const serverNonce = serverHello.slice(4, 36);
        const serverEphPub = serverHello.slice(36, 101);
        const serverConfirm = serverHello.subarray(101, 133);

        const derived = await deriveDirectKeys(
          route,
          clientEph.privateKey,
          serverEphPub,
          serverNonce,
          clientNonce,
          serverEphPub,
          clientEph.publicKey,
        );
        if (!bytesEqual(derived.serverConfirm, serverConfirm)) {
          throw new Error("Server confirm mismatch.");
        }

        const modeMsg = utf8.encode(JSON.stringify(buildMode(derived)));
        const sealedMode = new Uint8Array(
          await crypto.subtle.encrypt(
            {
              name: "AES-GCM",
              iv: ZERO_NONCE,
              additionalData: MODE_AAD,
            },
            derived.deviceCipher,
            modeMsg,
          ),
        );
        writeFrame(socket, sealedMode);

        const sealedReply = await reader.readFrame(MAX_MODE_FRAME);
        const plainReply = new Uint8Array(
          await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: ZERO_NONCE,
              additionalData: MODE_AAD,
            },
            derived.hostCipher,
            sealedReply,
          ),
        );
        const reply = JSON.parse(text.decode(plainReply));
        if (reply?.ok !== true) throw new Error("Refused.");
        const leftover = reader.detach();
        const transport = createTcpTransport(socket, addr.kind || "lan", leftover);
        return { derived, reply, transport };
      })(),
      timeoutMs,
      socket,
      options.signal,
    );
  } catch (err) {
    reader.detach();
    socket.destroy();
    throw err;
  }
}

export async function dialDirectOpen(addr, route, clientHello, options = {}) {
  const { derived, reply, transport } = await connectHandshake(
    addr,
    route,
    (d) => ({
      mode: "open",
      confirm: encode(d.clientConfirm),
      hello: clientHello,
    }),
    options,
  );
  const peerHello = reply.hello ?? {};
  const addresses = Array.isArray(peerHello.addresses) ? peerHello.addresses : [];
  return {
    encrypt: derived.deviceCipher,
    decrypt: derived.hostCipher,
    attachToken: derived.attachToken,
    peerHello,
    addresses,
    transport,
  };
}

export async function dialDirectAttach(addr, route, token, options = {}) {
  const { reply, transport } = await connectHandshake(
    addr,
    route,
    (d) => ({
      mode: "attach",
      confirm: encode(d.clientConfirm),
      token,
    }),
    options,
  );
  const addresses = Array.isArray(reply.addresses) ? reply.addresses : [];
  return { addresses, transport };
}
