import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { createNativeSubtleCrypto, type NativeCryptoBackend } from "../crypto";
import { directTcpChannel } from "./channel.mjs";
import {
  classifyPrivateIp,
  dialDirectAttach,
  dialDirectOpen,
  formatAddress,
  isLocalNetworkDeniedError,
  LocalNetworkDeniedError,
  parseCustomAddress,
} from "./direct-tcp.mjs";
import type { DirectAddress, DirectTcpSocketLike } from "./direct-tcp.d.mts";
import { decode, encode } from "./transport.mjs";
import type { ConnectRouteRecord } from "./transport.d.mts";

const utf8 = new TextEncoder();
const text = new TextDecoder("utf-8", { fatal: true });
const MAGIC = Buffer.from("NSD1");
const ZERO_NONCE = new Uint8Array(12);
const MODE_AAD = utf8.encode("nostreka/direct/1/mode");

function toArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

function nodeConnectSocket(host: string, port: number): DirectTcpSocketLike {
  const socket = NodeNet.createConnection({ host, port });
  socket.setNoDelay(true);
  const map = {
    open: new Map<(...args: Array<unknown>) => void, () => void>(),
    data: new Map<(...args: Array<unknown>) => void, (buf: Buffer) => void>(),
    error: new Map<(...args: Array<unknown>) => void, (err: Error) => void>(),
    close: new Map<(...args: Array<unknown>) => void, () => void>(),
  };
  return {
    get destroyed() {
      return socket.destroyed;
    },
    on(event, fn) {
      if (event === "open") {
        const w = () => fn();
        map.open.set(fn, w);
        socket.on("connect", w);
      } else if (event === "data") {
        const w = (buf: Buffer) => fn(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        map.data.set(fn, w);
        socket.on("data", w);
      } else if (event === "error") {
        const w = (err: Error) => fn(err);
        map.error.set(fn, w);
        socket.on("error", w);
      } else if (event === "close") {
        const w = () => fn();
        map.close.set(fn, w);
        socket.on("close", w);
      }
    },
    off(event, fn) {
      if (event === "open") {
        const w = map.open.get(fn);
        if (w) socket.off("connect", w);
      } else if (event === "data") {
        const w = map.data.get(fn);
        if (w) socket.off("data", w);
      } else if (event === "error") {
        const w = map.error.get(fn);
        if (w) socket.off("error", w);
      } else if (event === "close") {
        const w = map.close.get(fn);
        if (w) socket.off("close", w);
      }
    },
    write(bytes) {
      socket.write(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    },
    destroy() {
      socket.destroy();
    },
  };
}

function makeRoute(overrides: Partial<ConnectRouteRecord> = {}): ConnectRouteRecord {
  return {
    id: encode(NodeCrypto.randomBytes(32)),
    host: encode(NodeCrypto.randomBytes(32)),
    device: encode(NodeCrypto.randomBytes(32)),
    service: "host",
    side: "device",
    mode: "offline",
    origin: "https://connect.nos.re",
    secret: encode(NodeCrypto.randomBytes(32)),
    token: encode(NodeCrypto.randomBytes(24)),
    ...overrides,
  };
}

async function startWireHostServer(options: {
  readonly route: ConnectRouteRecord;
  readonly advertisedAddresses: ReadonlyArray<DirectAddress>;
  readonly expectedAttachTokens?: ReadonlySet<string>;
  readonly onOpen?: (info: {
    readonly hostCipher: CryptoKey;
    readonly deviceCipher: CryptoKey;
    readonly attachToken: string;
    readonly socket: NodeNet.Socket;
  }) => void;
  readonly onAttach?: (token: string, socket: NodeNet.Socket) => void;
}): Promise<{ readonly server: NodeNet.Server; readonly port: number }> {
  const hostRoute: ConnectRouteRecord = { ...options.route, side: "host" };
  const server = NodeNet.createServer((socket) => {
    void (async () => {
      const chunks: Array<Buffer> = [];
      let buffered = 0;
      let waiter: {
        need: number;
        resolve: (b: Buffer) => void;
        reject: (e: Error) => void;
      } | null = null;
      let ended = false;
      const flush = () => {
        if (!waiter) return;
        if (buffered >= waiter.need) {
          const out = Buffer.allocUnsafe(waiter.need);
          let off = 0;
          while (off < waiter.need) {
            const head = chunks[0]!;
            const take = Math.min(head.length, waiter.need - off);
            head.copy(out, off, 0, take);
            off += take;
            buffered -= take;
            if (take === head.length) chunks.shift();
            else chunks[0] = head.subarray(take);
          }
          const w = waiter;
          waiter = null;
          w.resolve(out);
        } else if (ended) {
          const w = waiter;
          waiter = null;
          w.reject(new Error("Closed."));
        }
      };
      const onData = (c: Buffer) => {
        chunks.push(c);
        buffered += c.length;
        flush();
      };
      const onEnd = () => {
        ended = true;
        flush();
      };
      socket.on("data", onData);
      socket.on("close", onEnd);
      socket.on("error", onEnd);
      const readExact = (n: number) =>
        new Promise<Buffer>((resolve, reject) => {
          waiter = { need: n, resolve, reject };
          flush();
        });

      try {
        const hello = await readExact(133);
        if (!hello.subarray(0, 4).equals(MAGIC)) throw new Error("Bad magic.");
        const clientNonce = new Uint8Array(hello.subarray(4, 36));
        const clientEphPub = new Uint8Array(hello.subarray(36, 101));
        const tag = hello.subarray(101, 133);
        const expectedTag = NodeCrypto.createHmac("sha256", decode(hostRoute.secret))
          .update("nostreka/direct/1/tag")
          .update(clientNonce)
          .update(clientEphPub)
          .digest();
        if (!NodeCrypto.timingSafeEqual(expectedTag, tag)) {
          socket.destroy();
          return;
        }

        const serverNonce = new Uint8Array(NodeCrypto.randomBytes(32));
        const serverEph = await crypto.subtle.generateKey(
          { name: "ECDH", namedCurve: "P-256" },
          false,
          ["deriveBits"],
        );
        const serverEphPub = new Uint8Array(
          await crypto.subtle.exportKey("raw", serverEph.publicKey),
        );
        const peerKey = await crypto.subtle.importKey(
          "raw",
          clientEphPub,
          { name: "ECDH", namedCurve: "P-256" },
          false,
          [],
        );
        const shared = new Uint8Array(
          await crypto.subtle.deriveBits(
            { name: "ECDH", public: peerKey },
            serverEph.privateKey,
            256,
          ),
        );
        const secret = decode(hostRoute.secret);
        const ikm = new Uint8Array(secret.length + shared.length);
        ikm.set(secret, 0);
        ikm.set(shared, secret.length);
        const material = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
        const salt = decode(hostRoute.id);
        const base = [
          "nostreka/direct/1",
          hostRoute.id,
          hostRoute.host,
          hostRoute.device,
          hostRoute.service,
          encode(serverNonce),
          encode(clientNonce),
          encode(serverEphPub),
          encode(clientEphPub),
        ];
        const expand = async (sender: string) =>
          new Uint8Array(
            await crypto.subtle.deriveBits(
              {
                name: "HKDF",
                hash: "SHA-256",
                salt,
                info: utf8.encode(JSON.stringify([...base, sender])),
              },
              material,
              256,
            ),
          );
        const [hostKeyBytes, deviceKeyBytes, attachBytes] = await Promise.all([
          expand("host"),
          expand("device"),
          expand("attach-token"),
        ]);
        const [hostCipher, deviceCipher] = await Promise.all([
          crypto.subtle.importKey("raw", hostKeyBytes, { name: "AES-GCM", length: 256 }, false, [
            "encrypt",
            "decrypt",
          ]),
          crypto.subtle.importKey("raw", deviceKeyBytes, { name: "AES-GCM", length: 256 }, false, [
            "encrypt",
            "decrypt",
          ]),
        ]);
        const serverConfirm = NodeCrypto.createHmac("sha256", hostKeyBytes)
          .update("nostreka/direct/1/server-confirm")
          .update(clientNonce)
          .update(serverNonce)
          .digest();
        const clientConfirm = NodeCrypto.createHmac("sha256", deviceKeyBytes)
          .update("nostreka/direct/1/client-confirm")
          .update(clientNonce)
          .update(serverNonce)
          .digest();

        socket.write(
          Buffer.concat([
            MAGIC,
            Buffer.from(serverNonce),
            Buffer.from(serverEphPub),
            serverConfirm,
          ]),
        );

        const lenBuf = await readExact(4);
        const sealedMode = await readExact(lenBuf.readUInt32BE(0));
        const plainMode = new Uint8Array(
          await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: ZERO_NONCE, additionalData: MODE_AAD },
            deviceCipher,
            toArrayBufferView(sealedMode),
          ),
        );
        const modeVal = JSON.parse(text.decode(plainMode)) as {
          mode: string;
          confirm: string;
          token?: string;
        };
        if (!NodeCrypto.timingSafeEqual(Buffer.from(decode(modeVal.confirm)), clientConfirm)) {
          socket.destroy();
          return;
        }

        const writeEncryptedReply = async (obj: unknown) => {
          const sealed = new Uint8Array(
            await crypto.subtle.encrypt(
              { name: "AES-GCM", iv: ZERO_NONCE, additionalData: MODE_AAD },
              hostCipher,
              utf8.encode(JSON.stringify(obj)),
            ),
          );
          const hdr = Buffer.allocUnsafe(4);
          hdr.writeUInt32BE(sealed.length, 0);
          socket.write(Buffer.concat([hdr, Buffer.from(sealed)]));
        };

        if (modeVal.mode === "open") {
          await writeEncryptedReply({
            ok: true,
            hello: {
              hello: "host",
              ownerBlock: true,
              window: 32,
              bulk: true,
              addresses: options.advertisedAddresses,
            },
          });
          socket.off("data", onData);
          socket.off("close", onEnd);
          socket.off("error", onEnd);
          options.onOpen?.({
            hostCipher,
            deviceCipher,
            attachToken: encode(attachBytes),
            socket,
          });
        } else if (modeVal.mode === "attach") {
          if (!modeVal.token || !options.expectedAttachTokens?.has(modeVal.token)) {
            socket.destroy();
            return;
          }
          await writeEncryptedReply({ ok: true, addresses: options.advertisedAddresses });
          socket.off("data", onData);
          socket.off("close", onEnd);
          socket.off("error", onEnd);
          options.onAttach?.(modeVal.token, socket);
        }
      } catch {
        socket.destroy();
      }
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { server, port };
}

describe("direct-tcp", () => {
  const servers: Array<NodeNet.Server> = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it("classifies private IPs and parses custom addresses", () => {
    expect(classifyPrivateIp("192.168.1.25")).toBe("lan");
    expect(classifyPrivateIp("10.0.0.2")).toBe("lan");
    expect(classifyPrivateIp("172.16.4.1")).toBe("lan");
    expect(classifyPrivateIp("100.64.0.5")).toBe("tailnet");
    expect(classifyPrivateIp("100.127.255.1")).toBe("tailnet");
    expect(classifyPrivateIp("fd7a:115c:a1e0::1")).toBe("tailnet");
    expect(classifyPrivateIp("fd12:3456::1")).toBe("lan");
    expect(classifyPrivateIp("127.0.0.1")).toBeNull();
    expect(classifyPrivateIp("8.8.8.8")).toBeNull();

    expect(parseCustomAddress("192.168.1.10:4242")).toEqual({
      host: "192.168.1.10",
      port: 4242,
      kind: "lan",
      custom: true,
    });
    expect(parseCustomAddress("draugr.tail123.ts.net:4242")).toEqual({
      host: "draugr.tail123.ts.net",
      port: 4242,
      kind: "tailnet",
      custom: true,
    });
    expect(parseCustomAddress("[fd7a:115c:a1e0::1]:4242")).toEqual({
      host: "fd7a:115c:a1e0::1",
      port: 4242,
      kind: "tailnet",
      custom: true,
    });
    expect(parseCustomAddress("bad-address")).toBeNull();
    expect(parseCustomAddress("192.168.1.10:99999")).toBeNull();
    expect(formatAddress({ host: "fd7a:115c:a1e0::1", port: 4242 })).toBe(
      "[fd7a:115c:a1e0::1]:4242",
    );
  });

  it("completes NSD1 direct open handshake, rejects wrong secret, and exchanges encrypted messages", async () => {
    const route = makeRoute();
    const advertised: Array<DirectAddress> = [
      { host: "192.168.1.50", port: 4242, kind: "lan" },
      { host: "100.80.1.2", port: 4242, kind: "tailnet" },
    ];
    const closeHostChannel: Array<() => void> = [];
    const hostReceived = Promise.withResolvers<unknown>();

    const { server, port } = await startWireHostServer({
      route,
      advertisedAddresses: advertised,
      onOpen: ({ hostCipher, deviceCipher, attachToken, socket }) => {
        let onpacket: ((p: Uint8Array) => void) | null = null;
        let onclose: (() => void) | null = null;
        let buf = Buffer.alloc(0);
        socket.on("data", (chunk) => {
          buf = Buffer.concat([buf, chunk]);
          while (buf.length >= 4) {
            const len = buf.readUInt32BE(0);
            if (buf.length < 4 + len) break;
            const frame = new Uint8Array(buf.subarray(4, 4 + len));
            buf = buf.subarray(4 + len);
            onpacket?.(frame);
          }
        });
        socket.on("close", () => onclose?.());
        const hostChannel = directTcpChannel(
          { ...route, side: "host" },
          {
            encrypt: hostCipher,
            decrypt: deviceCipher,
            attachToken,
            peerHello: { hello: "device", window: 32, bulk: true },
            kind: "lan",
            transport: {
              kind: "lan",
              get open() {
                return !socket.destroyed;
              },
              set onpacket(fn: ((packet: Uint8Array) => void) | null) {
                onpacket = fn;
              },
              set onclose(fn: (() => void) | null) {
                onclose = fn;
              },
              send(packet) {
                const hdr = Buffer.allocUnsafe(4);
                hdr.writeUInt32BE(packet.byteLength, 0);
                socket.write(Buffer.concat([hdr, Buffer.from(packet)]));
                return true;
              },
              close() {
                socket.destroy();
              },
            },
            onopen(ch) {
              ch.onmessage = (msg) => {
                hostReceived.resolve(msg);
                void ch.send({ ok: true, echo: msg });
              };
            },
          },
        );
        closeHostChannel.push(() => hostChannel.close());
      },
    });
    servers.push(server);

    const wrongRoute = makeRoute({ id: route.id, host: route.host, device: route.device });
    await expect(
      dialDirectOpen(
        { host: "127.0.0.1", port, kind: "lan" },
        wrongRoute,
        { hello: "device", window: 32, bulk: true },
        { connectSocket: nodeConnectSocket, timeoutMs: 2000 },
      ),
    ).rejects.toThrow();

    const dialController = new AbortController();
    const opened = await dialDirectOpen(
      { host: "127.0.0.1", port, kind: "lan" },
      route,
      { hello: "device", window: 32, bulk: true },
      { connectSocket: nodeConnectSocket, timeoutMs: 2000, signal: dialController.signal },
    );
    // Aborting the dial signal after the handshake finishes must not destroy the live transport.
    dialController.abort();
    expect(opened.transport.open).toBe(true);
    expect(opened.addresses).toEqual(advertised);

    const learnedFromChannel = Promise.withResolvers<ReadonlyArray<DirectAddress>>();
    const deviceReply = Promise.withResolvers<unknown>();
    const deviceChannel = directTcpChannel(route, {
      encrypt: opened.encrypt,
      decrypt: opened.decrypt,
      attachToken: opened.attachToken,
      peerHello: opened.peerHello,
      transport: opened.transport,
      kind: "lan",
      onDirectAddresses: (addrs) => learnedFromChannel.resolve(addrs),
    });
    deviceChannel.onmessage = (msg) => deviceReply.resolve(msg);

    expect(await learnedFromChannel.promise).toEqual(advertised);
    await deviceChannel.send({ id: 1, ping: "hello-lan" });
    expect(await hostReceived.promise).toEqual({ id: 1, ping: "hello-lan" });
    expect(await deviceReply.promise).toEqual({
      ok: true,
      echo: { id: 1, ping: "hello-lan" },
    });
    expect(deviceChannel.path).toBe("lan");
    expect(deviceChannel.independent).toBe(true);

    deviceChannel.close();
    for (const close of closeHostChannel) close();
  });

  it("upgrades an existing channel via dialDirectAttach without closing it", async () => {
    const route = makeRoute();
    const attachToken = encode(NodeCrypto.randomBytes(32));
    const expectedAttachTokens = new Set([attachToken]);
    const attached = Promise.withResolvers<string>();

    const { server, port } = await startWireHostServer({
      route,
      advertisedAddresses: [{ host: "192.168.1.99", port: 4242, kind: "lan" }],
      expectedAttachTokens,
      onAttach: (token, socket) => {
        attached.resolve(token);
        socket.end();
      },
    });
    servers.push(server);

    const result = await dialDirectAttach(
      { host: "127.0.0.1", port, kind: "lan" },
      route,
      attachToken,
      { connectSocket: nodeConnectSocket, timeoutMs: 2000 },
    );
    expect(await attached.promise).toBe(attachToken);
    expect(result.addresses).toEqual([{ host: "192.168.1.99", port: 4242, kind: "lan" }]);
    result.transport.close();
  });

  it("surfaces LocalNetworkDeniedError when native socket reports iOS denial", async () => {
    const route = makeRoute();
    const deniedSocket = (): DirectTcpSocketLike => {
      const listeners = {
        open: new Set<(...args: Array<unknown>) => void>(),
        data: new Set<(...args: Array<unknown>) => void>(),
        error: new Set<(...args: Array<unknown>) => void>(),
        close: new Set<(...args: Array<unknown>) => void>(),
      };
      let destroyed = false;
      queueMicrotask(() => {
        if (destroyed) return;
        for (const fn of Array.from(listeners.error)) fn(new LocalNetworkDeniedError());
        for (const fn of Array.from(listeners.close)) fn();
      });
      return {
        get destroyed() {
          return destroyed;
        },
        on(event, fn) {
          listeners[event].add(fn);
        },
        off(event, fn) {
          listeners[event].delete(fn);
        },
        write() {},
        destroy() {
          destroyed = true;
        },
      };
    };

    const error = await dialDirectOpen(
      { host: "192.168.1.10", port: 4242, kind: "lan" },
      route,
      { hello: "device" },
      { connectSocket: deniedSocket, timeoutMs: 2000 },
    ).catch((err: unknown) => err);
    expect(isLocalNetworkDeniedError(error)).toBe(true);
  });

  it("supports HKDF deriveBits and HMAC-SHA256 in native SubtleCrypto polyfill", async () => {
    const nodeSha256 = async (data: Uint8Array) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBufferView(data)));
    const backendWithoutHmac: NativeCryptoBackend = {
      sha256: nodeSha256,
      pbkdf2Sha256: async () => new Uint8Array(32),
      hkdfSha256: async (ikm, salt, info, keyLength) => {
        const key = await crypto.subtle.importKey("raw", toArrayBufferView(ikm), "HKDF", false, [
          "deriveBits",
        ]);
        return new Uint8Array(
          await crypto.subtle.deriveBits(
            {
              name: "HKDF",
              hash: "SHA-256",
              salt: toArrayBufferView(salt),
              info: toArrayBufferView(info),
            },
            key,
            keyLength * 8,
          ),
        );
      },
      aesGcmEncrypt: async () => new Uint8Array(),
      aesGcmDecrypt: async () => new Uint8Array(),
      ecdhGenerateKeyPair: async () => ({
        publicKey: new Uint8Array(65),
        privateKeyPkcs8: new Uint8Array(32),
      }),
      ecdhDeriveBits: async () => new Uint8Array(32),
      ecdsaSignSha256: async () => new Uint8Array(64),
    };

    const subtle = createNativeSubtleCrypto(backendWithoutHmac);
    const keyBytes = utf8.encode("test-secret-key-for-hmac-sha256");
    const msgBytes = utf8.encode("nostreka/direct/1/tag");

    // Verify RFC 2104 fallback matches Node createHmac byte-for-byte.
    const hmacKey = await subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const fallbackSig = new Uint8Array(await subtle.sign("HMAC", hmacKey, msgBytes));
    const expectedSig = new Uint8Array(
      NodeCrypto.createHmac("sha256", keyBytes).update(msgBytes).digest(),
    );
    expect(fallbackSig).toEqual(expectedSig);

    // Verify HKDF deriveBits matches WebCrypto HKDF deriveBits byte-for-byte.
    const hkdfKey = await subtle.importKey("raw", keyBytes, "HKDF", false, ["deriveBits"]);
    const derived = new Uint8Array(
      await subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: utf8.encode("salt"), info: utf8.encode("info") },
        hkdfKey,
        256,
      ),
    );
    const expectedHkdfKey = await crypto.subtle.importKey("raw", keyBytes, "HKDF", false, [
      "deriveBits",
    ]);
    const expectedDerived = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: utf8.encode("salt"), info: utf8.encode("info") },
        expectedHkdfKey,
        256,
      ),
    );
    expect(derived).toEqual(expectedDerived);
  });
});
