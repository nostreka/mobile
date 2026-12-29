// SPDX-License-Identifier: MPL-2.0
// Vendored from nostreka/nostreka@55397e74 (shared/channel.mjs).
import { count, directPath, encode, decode } from "./transport.mjs";

const utf8 = new TextEncoder();
const text = new TextDecoder("utf-8", { fatal: true });
const chunk = 12 * 1024;
const maxMessage = 75 * 1024 * 1024;
const windowSize = 8;
// A model's answer is many small frames. Let more of them travel at once, but no
// more bytes than eight full ones, or input would wait behind them on a slow link.
const smallWindow = 32,
  windowBytes = windowSize * chunk;
// Browser viewers consume images in memory. Allow one typical full viewport
// (up to 768 KiB) in flight without widening the window for files or input.
const imageWindow = 64;
const empty = new Uint8Array();
const disconnected = () => new Error("Disconnected.");

const PATH_RANK = { lan: 4, tailnet: 3, direct: 2, relay: 1 };
const isDirectPath = (p) => p === "lan" || p === "tailnet" || p === "direct";
const isTcpPath = (p) => p === "lan" || p === "tailnet";

async function keys(route, link, peerNonce) {
  if (!/^[\w-]{43}$/.test(peerNonce) || peerNonce === link.nonce) throw disconnected();
  const material = await crypto.subtle.importKey("raw", decode(route.secret), "HKDF", false, [
    "deriveKey",
    "deriveBits",
  ]);
  const nonces = route.side === "host" ? [link.nonce, peerNonce] : [peerNonce, link.nonce];
  const transcript = [
    "nostreka/2",
    "binary",
    link.id,
    route.id,
    route.host,
    route.device,
    route.service,
    ...nonces,
  ];
  function derive(sender) {
    return crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: decode(route.id),
        info: utf8.encode(JSON.stringify([...transcript, sender])),
      },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      [sender === route.side ? "encrypt" : "decrypt"],
    );
  }
  const [enc, dec, attachBits] = await Promise.all([
    derive(route.side),
    derive(route.side === "host" ? "device" : "host"),
    crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: decode(route.id),
        info: utf8.encode(JSON.stringify([...transcript, "attach-token"])),
      },
      material,
      256,
    ),
  ]);
  return [enc, dec, encode(new Uint8Array(attachBits))];
}

async function ephemeralKeys(route, link, peerNonce, ownEphPriv, ownEphPubB64, peerEphPubB64) {
  const peerPubBytes = decode(peerEphPubB64);
  if (peerPubBytes.length !== 65 || peerPubBytes[0] !== 0x04) throw disconnected();
  const peerPub = await crypto.subtle.importKey(
    "raw",
    peerPubBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: peerPub }, ownEphPriv, 256),
  );
  const secret = decode(route.secret);
  const ikm = new Uint8Array(secret.length + shared.length);
  ikm.set(secret, 0);
  ikm.set(shared, secret.length);
  const material = await crypto.subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveKey",
    "deriveBits",
  ]);
  const nonces = route.side === "host" ? [link.nonce, peerNonce] : [peerNonce, link.nonce];
  const ephs =
    route.side === "host" ? [ownEphPubB64, peerEphPubB64] : [peerEphPubB64, ownEphPubB64];
  const transcript = [
    "nostreka/2",
    "binary",
    link.id,
    route.id,
    route.host,
    route.device,
    route.service,
    ...nonces,
    "ephemeral",
    ...ephs,
  ];
  function derive(sender) {
    return crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: decode(route.id),
        info: utf8.encode(JSON.stringify([...transcript, sender])),
      },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      [sender === route.side ? "encrypt" : "decrypt"],
    );
  }
  const [enc, dec, attachBits] = await Promise.all([
    derive(route.side),
    derive(route.side === "host" ? "device" : "host"),
    crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: decode(route.id),
        info: utf8.encode(JSON.stringify([...transcript, "attach-token"])),
      },
      material,
      256,
    ),
  ]);
  return [enc, dec, encode(new Uint8Array(attachBits))];
}

// Guidance has its own confirmed channel. Never route a library request
// through the contact or give a workspace the underlying transport keys.
export function guidanceSession(channel, route, current) {
  const waiting = new Map();
  let next = 0,
    closeCode;
  channel.onmessage = (reply) => waiting.get(reply?.id)?.(reply);
  function failure() {
    const revoked =
      closeCode === 4003 || route.expires <= Date.now() || (channel.active && !current());
    return revoked
      ? Object.assign(new Error("Editing access ended."), { status: 403 })
      : Object.assign(disconnected(), { status: 503 });
  }
  channel.onclose = (code) => {
    closeCode = code;
    for (const finish of waiting.values()) finish();
  };
  return {
    guidance: route.guidance,
    request(call, signal) {
      return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        if (!channel.active || !current() || waiting.size >= 16) return reject(failure());
        const id = ++next;
        const timer = setTimeout(cancel, 30_000);
        function finish(reply) {
          if (!waiting.delete(id)) return;
          clearTimeout(timer);
          signal?.removeEventListener("abort", cancel);
          if (reply && current() && channel.active)
            resolve({ status: reply.status, data: reply.data });
          else reject(signal?.aborted ? signal.reason : failure());
        }
        function cancel() {
          finish();
          void channel.send({ id, abort: true }).catch(() => {});
        }
        waiting.set(id, finish);
        signal?.addEventListener("abort", cancel, { once: true });
        channel.send({ id, call }).catch(() => finish());
      });
    },
  };
}

// A channel has two independent, ordered credit windows. A file reader may
// block its own window, but requests, cancellations and ACKs still make progress.
export function encryptedChannel(
  route,
  link,
  { Peer = globalThis.RTCPeerConnection, onopen, onclose, onpath, onDirectAddresses, brief },
) {
  const viewer = route.service === "browser" && route.side === "device";
  const pendingLimit = viewer ? 1024 * 1024 : 512 * 1024;
  let binaryWindow = windowSize,
    messageWindow = windowSize,
    bulkMessages = false;
  const lanes = [0, 1].map(() => ({
    sent: 0,
    incoming: 0,
    queued: Promise.resolve(),
    window: new Map(),
    buffered: new Map(),
    parts: [],
    size: 0,
    progress: 0,
    delay: 1000,
  }));
  const barriers = new Map();
  const confirmed = Promise.withResolvers();
  let encrypt,
    decrypt,
    attachToken = null,
    ownEphPriv = null,
    ownEphPubB64 = null,
    savedPeerNonce = null;
  let tcp = null,
    tcpKind = null;
  let counter = 0,
    signalNumber = 0,
    lastSignal = 0;
  let outgoing = Promise.resolve(),
    signaling = Promise.resolve();
  let closed = false,
    ready = false,
    relayed = false,
    limitedUntil = 0,
    path;
  let queuedBytes = 0,
    pendingBytes = 0,
    pendingFrames = 0,
    binaryActive = 0;
  let ackTimer,
    retry,
    localExpiry = Infinity;
  const rtc = directPath(route, Peer, {
    signal,
    receive: (raw) => {
      count(route.service, "direct", raw.byteLength);
      receive(new Uint8Array(raw));
    },
    up() {
      clearTimeout(retry);
      if (!isTcpPath(path)) switchTo("direct");
      link.useRelay(false);
    },
    down() {
      if (!live() || isTcpPath(path)) return;
      switchTo(relayed ? "relay" : null);
      if (limitedUntil > Date.now()) waitForDirect();
      else link.useRelay(true);
    },
  });
  // Acknowledgements are bound to this authenticated channel and target.
  const blocks = new Map();
  let acceptsBlocks = false,
    acceptsAddresses = false;
  const channel = {
    onOwnerBlock: null,
    onDirectAddresses: onDirectAddresses ?? null,
    get acceptsAddresses() {
      return acceptsAddresses;
    },
    async blockDevice(block) {
      if (!acceptsBlocks || !channel.independent || route.side !== "device") return false;
      const { target } = block;
      if (blocks.has(target)) return blocks.get(target).promise;
      const ack = Promise.withResolvers();
      blocks.set(target, ack);
      const timer = setTimeout(() => ack.resolve(false), 5000);
      try {
        channel.send({ type: "owner-block", block }).catch(() => ack.resolve(false));
        return await ack.promise;
      } finally {
        clearTimeout(timer);
        blocks.delete(target);
      }
    },
    binary: true,
    onmessage: null,
    onbinary: null,
    onclose: null,
    get path() {
      return path;
    },
    get attachToken() {
      return attachToken;
    },
    get limitedUntil() {
      return limitedUntil;
    },
    get active() {
      return live();
    },
    // Whether this channel continues without Connect.
    get independent() {
      return !closed && !!link.independent?.();
    },
    set expires(value) {
      localExpiry = value;
    },
    attachTcp(transport, kind = transport.kind || "lan") {
      if (!ready || !live() || !isTcpPath(kind)) {
        transport.close();
        return false;
      }
      if (path && (PATH_RANK[path] ?? 0) > (PATH_RANK[kind] ?? 0)) {
        transport.close();
        return false;
      }
      const prev = tcp;
      tcp = transport;
      tcpKind = kind;
      if (prev) {
        prev.onpacket = prev.onclose = null;
        setTimeout(() => prev.close(), 50);
      }
      transport.onpacket = (frame) => {
        if (tcp !== transport) return;
        count(route.service, "direct", frame.length);
        receive(frame);
      };
      transport.onclose = () => {
        if (tcp !== transport) return;
        tcp = null;
        const lostKind = tcpKind;
        tcpKind = null;
        if (link.tcpOnly) return link.stop();
        if (!live()) return;
        if (path === lostKind) {
          switchTo(relayed ? "relay" : null);
          if (limitedUntil > Date.now()) waitForDirect();
          else link.useRelay(true);
        }
      };
      clearTimeout(retry);
      switchTo(kind);
      link.useRelay(false);
      return true;
    },
    close: () => link.stop(),
    relayOnly: (value) => rtc.onlyRelay(value),
    send(value) {
      const bytes = utf8.encode(JSON.stringify(value));
      if (bytes.length > maxMessage) return Promise.reject(new Error("Message too large."));
      return send(false, value?.request ?? value?.id, bytes, value?.abort === true);
    },
    sendBinary(id, bytes) {
      if (
        !(bytes instanceof Uint8Array) ||
        !bytes.length ||
        bytes.length > 48 * 1024 ||
        (!Number.isSafeInteger(id) && typeof id !== "string")
      ) {
        return Promise.reject(new Error("Invalid binary frame."));
      }
      return send(true, id, bytes);
    },
  };
  function live() {
    return (
      !closed &&
      link.alive() &&
      Date.now() < localExpiry &&
      // A channel that works without Connect also outlives its directory.
      (link.independent?.() || route.expires == null || route.expires > Date.now())
    );
  }
  function check() {
    if (!live()) throw disconnected();
  }

  // The five public bytes are the channel and class. Every encryption under
  // a directional key consumes a fresh IV, including signals and ACKs.
  async function pack(priority, type, n, bytes = empty) {
    check();
    if (++counter > 0xffffffff) throw new Error("Rekey required.");
    const packet = new Uint8Array(5 + 12 + 5 + bytes.length + 16);
    const header = new DataView(packet.buffer);
    header.setUint32(0, link.id);
    header.setUint8(4, priority);
    header.setUint32(13, counter);
    const plain = new Uint8Array(5 + bytes.length);
    plain[0] = type;
    new DataView(plain.buffer).setUint32(1, n);
    plain.set(bytes, 5);
    const sealed = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: packet.subarray(5, 17),
        additionalData: packet.subarray(0, 5),
      },
      encrypt,
      plain,
    );
    packet.set(new Uint8Array(sealed), 17);
    return packet;
  }
  async function unpack(packet) {
    check();
    if (
      packet.length < 38 ||
      packet.length > 65536 ||
      new DataView(packet.buffer, packet.byteOffset).getUint32(0) !== link.id
    )
      throw disconnected();
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: packet.subarray(5, 17),
          additionalData: packet.subarray(0, 5),
        },
        decrypt,
        packet.subarray(17),
      ),
    );
    check();
    return { type: plain[0], n: new DataView(plain.buffer).getUint32(1), bytes: plain.subarray(5) };
  }
  function signal(message) {
    outgoing = outgoing
      .then(async () => {
        const packet = await pack(2, 0, ++signalNumber, utf8.encode(JSON.stringify(message)));
        check();
        link.signal(encode(packet));
      })
      .catch(() => link.stop());
    return outgoing;
  }
  function sendFrame(packet) {
    if (!live()) return link.stop();
    if (isTcpPath(path) && tcp?.send(packet)) return count(route.service, "direct", packet.length);
    if (path === "direct" && rtc.send(packet)) return count(route.service, "direct", packet.length);
    if (path === "relay" && relayed) {
      count(route.service, "relay", packet.length);
      link.forward(packet);
    }
  }
  function switchTo(next) {
    if (path === next || !live()) return;
    path = next;
    if (!next) return;
    // The same ciphertext can move between paths only within this generation.
    for (const lane of lanes) {
      lane.delay = 1000;
      if (link.resumes) lane.progress = performance.now();
      for (const item of lane.window.values()) {
        item.last = performance.now();
        item.retries = 0;
        sendFrame(item.packet);
      }
    }
    onpath?.(path);
  }

  function full(window, lane) {
    if (lane) return window.size >= binaryWindow;
    if (window.size < windowSize) return false;
    let size = 0;
    for (const { packet } of window.values()) size += packet.length;
    return window.size >= messageWindow || size >= windowBytes;
  }
  async function transmit(lane, type, bytes) {
    const state = lanes[lane];
    while (full(state.window, lane)) {
      await state.window.values().next().value.done.promise;
      check();
    }
    const n = ++state.sent;
    const packet = await pack(lane, type, n, bytes);
    check();
    const at = performance.now();
    const item = { packet, at, last: at, retries: 0, done: Promise.withResolvers() };
    state.window.set(n, item);
    sendFrame(packet);
    return item;
  }

  function send(binary, id, bytes, abort = false) {
    if (!ready || !live() || queuedBytes + bytes.length > maxMessage || barriers.size > 1024) {
      return Promise.reject(disconnected());
    }
    const previous = barriers.get(id);
    // Multi-chunk host responses use the bulk lane so small messages overtake them on a slow link.
    // Keep same-id follow-ups on lane 1 to avoid lane-switch round trips, and fall back to lane 0
    // while binary frames are active on lane 1 so a slow reader never stalls JSON.
    const bulk =
      !binary &&
      !abort &&
      route.side === "host" &&
      bulkMessages &&
      !binaryActive &&
      (bytes.length > chunk || (previous?.lane === 1 && !previous.binary));
    const lane = binary || bulk ? 1 : 0;
    queuedBytes += bytes.length;
    if (binary) binaryActive++;
    const state = lanes[lane];
    const entry = { lane, binary };
    barriers.set(id, entry);
    // When the same RPC switches lanes, wait for its metadata or last body
    // chunk to be consumed. A cancellation must still reach a blocked writer.
    const queued = async () => {
      if (!abort && previous) {
        const last = await previous.sent;
        if (previous.lane !== lane) await last.done.promise;
      }
      check();
      const write = async () => {
        let last;
        const name = binary && utf8.encode(JSON.stringify(id));
        if (binary && name.length > 512) throw disconnected();
        for (let i = 0; i < bytes.length; i += chunk) {
          const piece = bytes.subarray(i, i + chunk);
          if (!binary) last = await transmit(lane, i + chunk >= bytes.length ? 2 : 1, piece);
          else {
            const payload = new Uint8Array(2 + name.length + piece.length);
            new DataView(payload.buffer).setUint16(0, name.length);
            payload.set(name, 2);
            payload.set(piece, 2 + name.length);
            last = await transmit(1, 4, payload);
          }
        }
        return last;
      };
      const sent = state.queued.then(write);
      state.queued = sent.catch(() => link.stop());
      return sent;
    };
    entry.sent = queued().finally(() => {
      queuedBytes -= bytes.length;
    });
    entry.sent
      .then((last) => last.done.promise)
      .then(() => {
        if (barriers.get(id) === entry) barriers.delete(id);
      })
      .catch(() => link.stop())
      .finally(() => {
        if (binary) binaryActive = Math.max(0, binaryActive - 1);
      });
    return entry.sent.then(() => {});
  }

  function ack(lane) {
    const state = lanes[lane];
    const n = state.incoming;
    state.unacked = 0;
    void pack(0, 3, n, Uint8Array.of(lane))
      .then(sendFrame)
      .catch(() => link.stop());
  }
  function acceptAck(n, lane) {
    const state = lanes[lane];
    if (!state || n > state.sent) throw disconnected();
    const latest = state.window.get(n);
    if (!latest) return;
    state.progress = performance.now();
    // Sample one unambiguous round trip per cumulative ACK. Adapt quickly
    // to queueing and decay gradually as the path clears.
    if (!latest.retries && latest.at === latest.last) {
      const elapsed = state.progress - latest.at;
      state.delay = Math.min(8000, Math.max(1000, elapsed * 1.5, state.delay * 0.875));
      // A link slower than the delay would otherwise repeat every frame and never be measured.
    } else state.delay = Math.min(8000, state.delay * 1.5);
    for (const [k, item] of state.window) {
      if (k > n) break;
      state.window.delete(k);
      item.done.resolve();
    }
  }

  async function deliver(lane, { type, bytes }) {
    check();
    const state = lanes[lane];
    if (type === 4) {
      if (state.parts.length) throw disconnected();
      const length = new DataView(bytes.buffer, bytes.byteOffset).getUint16(0);
      if (!length || length > 512 || length + 2 >= bytes.length || !channel.onbinary)
        throw disconnected();
      const id = JSON.parse(text.decode(bytes.subarray(2, length + 2)));
      if (typeof id !== "string" && !Number.isSafeInteger(id)) throw disconnected();
      await channel.onbinary(id, bytes.subarray(2 + length));
      return;
    }
    if (!bytes.length || (state.size += bytes.length) > maxMessage) throw disconnected();
    state.parts.push(bytes);
    if (type !== 2) return;
    const full = new Uint8Array(state.size);
    let offset = 0;
    for (const piece of state.parts) {
      full.set(piece, offset);
      offset += piece.length;
    }
    state.size = 0;
    state.parts = [];
    const message = JSON.parse(text.decode(full));
    if (message?.type === "owner-block" && route.side === "host") {
      if (await channel.onOwnerBlock?.(message.block)) {
        void channel.send({ type: "owner-blocked", target: message.block.target }).catch(() => {});
      }
      return;
    }
    if (message?.type === "owner-blocked" && route.side === "device") {
      blocks.get(message.target)?.resolve(true);
      return;
    }
    if (
      message?.type === "direct-addresses" &&
      route.side === "device" &&
      Array.isArray(message.addresses)
    ) {
      channel.onDirectAddresses?.(message.addresses);
      return;
    }
    channel.onmessage?.(message);
  }

  async function accept(packet) {
    await confirmed.promise;
    const { type, n, bytes } = await unpack(packet);
    const lane = packet[4],
      state = lanes[lane];
    if (!state) throw disconnected();
    if (type === 3 && !lane && bytes.length === 1) return acceptAck(n, bytes[0]);
    const limit = lane ? (viewer ? imageWindow : windowSize) : smallWindow;
    const valid = lane ? type === 1 || type === 2 || type === 4 : type === 1 || type === 2;
    if (!valid || !n || n > state.incoming + limit) throw disconnected();
    if (n <= state.incoming) return ack(lane);
    if (state.buffered.has(n)) return;
    state.buffered.set(n, { type, bytes });
    if (state.reading) return;
    state.reading = true;
    try {
      while (state.buffered.has(state.incoming + 1)) {
        const next = state.buffered.get(state.incoming + 1);
        await deliver(lane, next);
        check();
        state.buffered.delete(++state.incoming);
        state.unacked = (state.unacked ?? 0) + 1;
        if (next.type === 2 || state.unacked >= 4) ack(lane);
        // The next write may block on a different file's reader.
        else if (!ackTimer)
          ackTimer = setTimeout(() => {
            ackTimer = null;
            lanes.forEach((s, i) => {
              if (s.unacked) ack(i);
            });
          }, 8);
      }
    } finally {
      state.reading = false;
    }
  }
  function receive(packet) {
    if (!live() || pendingBytes + packet.length > pendingLimit || pendingFrames >= 128)
      return link.stop();
    pendingBytes += packet.length;
    pendingFrames++;
    void accept(packet)
      .catch(() => link.stop())
      .finally(() => {
        pendingBytes -= packet.length;
        pendingFrames--;
      });
  }

  link.live = live;
  link.opened = () => ready;
  link.unanswered = () => lanes.some((lane) => lane.window.size);
  link.receive = (packet) => {
    count(route.service, "relay", packet.length);
    receive(packet);
  };
  link.direct = () => ready && isDirectPath(path);
  link.connected = (nonce) => {
    signaling = signaling
      .then(async () => {
        savedPeerNonce = nonce;
        [encrypt, decrypt, attachToken] = await keys(route, link, nonce);
        let ephField;
        try {
          const pair = await crypto.subtle.generateKey(
            { name: "ECDH", namedCurve: "P-256" },
            false,
            ["deriveBits"],
          );
          ownEphPriv = pair.privateKey;
          ownEphPubB64 = encode(
            new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
          );
          ephField = { eph: ownEphPubB64 };
        } catch {
          ownEphPriv = ownEphPubB64 = null;
        }
        await signal({
          hello: route.side,
          ...(route.side === "host" && { ownerBlock: true }),
          directAddresses: true,
          window: smallWindow,
          bulk: true,
          ...(viewer && { imageWindow }),
          ...ephField,
        });
      })
      .catch(() => link.stop());
  };
  link.signaled = (data) => {
    signaling = signaling
      .then(async () => {
        const packet = decode(data);
        const { type, n, bytes } = await unpack(packet);
        // A description can be lost with the socket that carried it. Never accept an old one.
        if (packet[4] !== 2 || type || (link.resumes ? n <= lastSignal : n !== lastSignal + 1))
          throw disconnected();
        lastSignal = n;
        const message = JSON.parse(text.decode(bytes));
        if (!ready) {
          if (message.hello !== (route.side === "device" ? "host" : "device")) throw disconnected();
          if (typeof message.eph === "string" && ownEphPriv && ownEphPubB64 && savedPeerNonce) {
            [encrypt, decrypt, attachToken] = await ephemeralKeys(
              route,
              link,
              savedPeerNonce,
              ownEphPriv,
              ownEphPubB64,
              message.eph,
            );
          }
          ownEphPriv = ownEphPubB64 = savedPeerNonce = null;
          if (
            route.service === "browser" &&
            route.side === "host" &&
            message.imageWindow === imageWindow
          )
            binaryWindow = imageWindow;
          if (message.window === smallWindow) messageWindow = smallWindow;
          acceptsBlocks = message.ownerBlock === true;
          acceptsAddresses = message.directAddresses === true;
          if (message.bulk === true) bulkMessages = true;
          ready = true;
          link.useRelay(true);
          if (!brief) void rtc.start();
          const opening = onopen?.(channel);
          if (route.side === "host") await opening;
          else Promise.resolve(opening).catch(() => link.stop());
          check();
          confirmed.resolve();
        } else rtc.description(message);
      })
      .catch(() => link.stop());
  };
  link.relayed = (value) => {
    relayed = value;
    if (!isDirectPath(path)) switchTo(value ? "relay" : null);
  };
  function startDirect() {
    brief = false;
    void rtc.start();
  }
  function waitForDirect() {
    clearTimeout(retry);
    retry = setTimeout(
      () => {
        if (!live() || isDirectPath(path)) return;
        if (Date.now() >= limitedUntil) link.useRelay(true);
        else link.stop(4008, "relay_limited", limitedUntil);
      },
      Peer ? Math.max(0, Math.min(12000, limitedUntil - Date.now())) : 0,
    );
  }
  link.limited = (retryAt) => {
    limitedUntil = retryAt;
    relayed = false;
    if (isDirectPath(path)) return;
    switchTo(null);
    startDirect();
    waitForDirect();
  };
  // Allow directTcpChannel() to initialize a pre-authenticated direct TCP channel cleanly.
  link.initDirectTcp = ({ enc, dec, token, peerHello, transport, kind }) => {
    encrypt = enc;
    decrypt = dec;
    attachToken = token;
    if (
      route.service === "browser" &&
      route.side === "host" &&
      peerHello?.imageWindow === imageWindow
    )
      binaryWindow = imageWindow;
    if (peerHello?.window === smallWindow) messageWindow = smallWindow;
    acceptsBlocks = peerHello?.ownerBlock === true;
    acceptsAddresses = true;
    if (peerHello?.bulk === true) bulkMessages = true;
    ready = true;
    if (!channel.attachTcp(transport, kind)) return link.stop();
    if (route.side === "device" && Array.isArray(peerHello?.addresses)) {
      channel.onDirectAddresses?.(peerHello.addresses);
    }
    const opening = onopen?.(channel);
    if (route.side === "host") {
      Promise.resolve(opening)
        .then(() => {
          check();
          confirmed.resolve();
        })
        .catch(() => link.stop());
    } else {
      Promise.resolve(opening).catch(() => link.stop());
      confirmed.resolve();
    }
  };
  const started = performance.now();
  // Connect holds the channel of a peer that lost its connection and closes it
  // when that peer stays away. Frames wait in the window until then.
  const patience = () => (!link.resumes ? 15000 : path ? 60000 : 200000);
  let ticked = started;
  const timer = setInterval(() => {
    // Time the device slept through does not count as a stalled peer.
    const slept = performance.now() - ticked > 5000;
    ticked = performance.now();
    if (slept && link.resumes) for (const lane of lanes) lane.progress = ticked;
    if (!live() || (!ready && performance.now() - started > 30000)) return link.stop();
    // A short navigation request can skip WebRTC only while the relay works.
    // Even after the request was acknowledged, its reply may still need a path.
    if (brief && ready && !path && performance.now() - started >= 1000) startDirect();
    for (const lane of lanes) {
      const item = lane.window.values().next().value;
      if (!item) continue;
      const now = performance.now();
      if (now - Math.max(lane.progress, item.at) >= patience()) return link.stop(4008, "stalled");
      const idle = now - Math.max(lane.progress, item.last);
      // Binary ACKs also wait for the file reader. Give its timeout a chance
      // to release the window before abandoning a reliable WebRTC path.
      if (path === "direct" && idle > (lane === lanes[1] ? 10000 : 2 * lane.delay)) rtc.drop();
      else if (path === "relay" && idle >= Math.min(8000, lane.delay * 2 ** item.retries)) {
        if (brief) startDirect();
        // The relay can shed a frame under pressure, or its ACK can be lost.
        // Retry only the oldest gap and reuse the exact authenticated bytes.
        item.last = now;
        item.retries++;
        sendFrame(item.packet);
      }
    }
  }, 500);
  link.finish = (code, reason, retryAt) => {
    if (closed) return;
    closed = true;
    confirmed.resolve();
    clearInterval(timer);
    clearTimeout(ackTimer);
    clearTimeout(retry);
    rtc.close();
    if (tcp) {
      const old = tcp;
      tcp = null;
      old.onpacket = old.onclose = null;
      old.close();
    }
    for (const state of lanes) {
      for (const item of state.window.values()) item.done.resolve();
      state.buffered.clear();
      state.window.clear();
      state.parts = [];
      state.size = 0;
    }
    barriers.clear();
    binaryActive = 0;
    try {
      channel.onclose?.(code);
    } finally {
      onclose?.(code, reason, retryAt);
    }
  };
  return channel;
}

export function directTcpChannel(
  route,
  {
    encrypt,
    decrypt,
    attachToken,
    peerHello,
    transport,
    kind,
    onopen,
    onclose,
    onpath,
    onDirectAddresses,
  },
) {
  let stopped = false;
  const link = {
    id: 1,
    nonce: "",
    route: route.id,
    tcpOnly: true,
    alive: () => !stopped,
    independent: () => !stopped,
    stop(code = 4000, reason, retryAt) {
      if (stopped) return;
      stopped = true;
      link.finish?.(code, reason, retryAt);
    },
    signal() {},
    forward() {},
    useRelay() {},
  };
  const channel = encryptedChannel(route, link, {
    Peer: null,
    onopen,
    onclose,
    onpath,
    onDirectAddresses,
  });
  link.initDirectTcp({
    enc: encrypt,
    dec: decrypt,
    token: attachToken,
    peerHello,
    transport,
    kind: kind ?? transport.kind ?? "lan",
  });
  return channel;
}
