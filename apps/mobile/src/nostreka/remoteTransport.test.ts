import * as NodeZlib from "node:zlib";

import { describe, expect, it, vi } from "vite-plus/test";

import { previewStreamMessage } from "../features/browser/preview-stream-document";
import type { NativeModule as T3NativeWebSocketModule } from "../native/nativeWebSocket.ios";
import { encryptedChannel } from "./connect/channel.mjs";
import { attachControl } from "./connect/control.mjs";
import { encode as encodeBase64Url } from "./connect/transport.mjs";
import type { ConnectChannelLike, ConnectRouteRecord } from "./connect/transport.d.mts";
import { openConnectDevice } from "./connectDevice";
import { createConnectWebSocketConstructor } from "./connectWebSocket";
import { createNostrekaHostRouter, hostHttpBaseUrl, hostWsBaseUrl } from "./hostRouter";
import { createMediaBridge, type MediaSocketEvent } from "./mediaBridge";
import { requestScreenshot, type MediaEvents, type MediaHandler } from "./mediaChannel";
import {
  base64ToBytes,
  bytesToBase64,
  createRemoteClient,
  decompressGzipBase64ToText,
} from "./remoteClient";
import { StorageRoutes } from "./storageRoutes";

function createPairedEncryptedChannels(): Promise<{
  readonly device: ConnectChannelLike;
  readonly host: ConnectChannelLike;
}> {
  const routeId = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const secret = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const token = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const hostId = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const deviceId = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const channelId = 7;

  const baseRoute = {
    id: routeId,
    host: hostId,
    device: deviceId,
    service: "host" as const,
    mode: "control" as const,
    origin: "https://connect.nos.re",
    secret,
    token,
  };

  const deviceRoute: ConnectRouteRecord = { ...baseRoute, side: "device" };
  const hostRoute: ConnectRouteRecord = { ...baseRoute, side: "host" };

  let deviceOpened!: ConnectChannelLike;
  let hostOpened!: ConnectChannelLike;
  const bothOpen = Promise.withResolvers<{
    readonly device: ConnectChannelLike;
    readonly host: ConnectChannelLike;
  }>();
  let openCount = 0;
  const markOpen = () => {
    if (++openCount === 2) {
      bothOpen.resolve({ device: deviceOpened, host: hostOpened });
    }
  };

  let alive = true;
  const deviceLink = {
    id: channelId,
    nonce: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
    route: routeId,
    alive: () => alive,
    stop: (code?: number, reason?: string, retryAt?: number) => {
      alive = false;
      deviceLink.finish?.(code, reason, retryAt);
      hostLink.finish?.(code, reason, retryAt);
    },
    signal: (data: string) => {
      queueMicrotask(() => hostLink.signaled?.(data));
    },
    forward: (packet: Uint8Array) => {
      queueMicrotask(() => hostLink.receive?.(packet.slice()));
    },
    useRelay: (want: boolean) => {
      queueMicrotask(() => deviceLink.relayed?.(want));
    },
  } as Parameters<typeof encryptedChannel>[1];

  const hostLink = {
    id: channelId,
    nonce: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
    route: routeId,
    alive: () => alive,
    stop: (code?: number, reason?: string, retryAt?: number) => {
      alive = false;
      hostLink.finish?.(code, reason, retryAt);
      deviceLink.finish?.(code, reason, retryAt);
    },
    signal: (data: string) => {
      queueMicrotask(() => deviceLink.signaled?.(data));
    },
    forward: (packet: Uint8Array) => {
      queueMicrotask(() => deviceLink.receive?.(packet.slice()));
    },
    useRelay: (want: boolean) => {
      queueMicrotask(() => hostLink.relayed?.(want));
    },
  } as Parameters<typeof encryptedChannel>[1];

  // Relay-only mode (`Peer: null`) matching mobile Connect.
  encryptedChannel(deviceRoute, deviceLink, {
    Peer: null,
    onopen: (ch) => {
      deviceOpened = ch;
      markOpen();
    },
  });
  encryptedChannel(hostRoute, hostLink, {
    Peer: null,
    onopen: (ch) => {
      hostOpened = ch;
      markOpen();
    },
  });

  deviceLink.connected?.(hostLink.nonce);
  hostLink.connected?.(deviceLink.nonce);

  return bothOpen.promise;
}

interface RecordedServeRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body?: string;
}

/** Speaks the exact `shared/remote.mjs` `serveRemote` wire protocol over a Connect channel. */
function attachMockServeRemoteHost(
  channel: ConnectChannelLike,
  config: {
    readonly environmentId: string;
    readonly name: string;
    readonly assetBytes: Uint8Array;
  },
) {
  const requests: Array<RecordedServeRequest> = [];
  const uploads = new Map<number, Array<Uint8Array>>();
  const uploadMeta = new Map<
    number,
    { readonly path: string; readonly headers: Record<string, string> }
  >();
  const wsHandlers = new Map<number, (msg: Record<string, unknown>) => void>();
  let gzipEnabled = false;

  channel.onbinary = (id, bytes) => {
    if (typeof id !== "number") return;
    const chunks = uploads.get(id);
    if (chunks) chunks.push(bytes.slice());
  };

  channel.onmessage = (raw) => {
    const message = raw as Record<string, unknown>;
    const id = message.id;
    if (typeof id !== "number") return;

    if (message.end === true && uploads.has(id)) {
      const chunks = uploads.get(id)!;
      const meta = uploadMeta.get(id)!;
      uploads.delete(id);
      uploadMeta.delete(id);
      const total = chunks.reduce((sum, part) => sum + part.byteLength, 0);
      const combined = new Uint8Array(total);
      let offset = 0;
      for (const part of chunks) {
        combined.set(part, offset);
        offset += part.byteLength;
      }
      void channel.send({
        id,
        status: 201,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          uploadedPath: meta.path,
          contentType: meta.headers["content-type"],
          sizeBytes: combined.byteLength,
          shaHead: Array.from(combined.subarray(0, 4)),
        }),
      });
      return;
    }

    const wsHandler = wsHandlers.get(id);
    if (wsHandler) {
      wsHandler(message);
      return;
    }

    if (message.hello === true) {
      gzipEnabled = message.gzip === true;
      void channel.send({
        id,
        host: {
          environmentId: config.environmentId,
          name: config.name,
          threadRead: false,
          media: true,
        },
      });
      return;
    }

    if (typeof message.open === "string") {
      const search = message.open;
      wsHandlers.set(id, (wsMsg) => {
        if (typeof wsMsg.send === "string") {
          const parsed = JSON.parse(wsMsg.send) as {
            readonly ping?: string;
            readonly big?: boolean;
          };
          if (parsed.big && gzipEnabled) {
            const large = JSON.stringify({ pong: "x".repeat(4096), search });
            void channel.send({
              id,
              messageGzip: NodeZlib.gzipSync(large).toString("base64"),
            });
          } else {
            void channel.send({
              id,
              message: JSON.stringify({ pong: parsed.ping, search }),
            });
          }
          return;
        }
        wsHandlers.delete(id);
        void channel.send({ id, close: { code: 1000, reason: "done" } });
      });
      void channel.send({ id, open: true });
      return;
    }

    const req = message.fetch as RecordedServeRequest | undefined;
    if (!req) return;
    requests.push(req);

    if (req.method === "GET" && req.path === "/.well-known/seszat/environment") {
      void channel.send({
        id,
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          environmentId: config.environmentId,
          label: config.name,
          protocol: req.headers["x-seszat-orchestration-protocol"] ?? null,
        }),
      });
      return;
    }

    if (req.method === "GET" && req.path === "/api/orchestration/shell") {
      const payload = JSON.stringify({
        environmentId: config.environmentId,
        threads: Array.from({ length: 120 }, (_, i) => ({ id: `t-${String(i)}`, title: "shell" })),
      });
      void channel.send({
        id,
        status: 200,
        headers: { "content-type": "application/json" },
        ...(gzipEnabled
          ? { bodyGzip: NodeZlib.gzipSync(payload).toString("base64") }
          : { body: payload }),
      });
      return;
    }

    if (req.path.startsWith("/api/assets/")) {
      if (req.method === "HEAD") {
        void channel.send({
          id,
          status: 200,
          headers: {
            "content-type": "image/png",
            "content-length": String(config.assetBytes.byteLength),
            "accept-ranges": "bytes",
          },
        });
        return;
      }
      const rangeHeader = req.headers.range;
      let slice = config.assetBytes;
      let status = 200;
      const responseHeaders: Record<string, string> = {
        "content-type": "image/png",
        "accept-ranges": "bytes",
      };
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
        if (match) {
          const start = Number(match[1]);
          const end = Number(match[2]);
          slice = config.assetBytes.subarray(start, end + 1);
          status = 206;
          responseHeaders["content-range"] =
            `bytes ${String(start)}-${String(end)}/${String(config.assetBytes.byteLength)}`;
        }
      }
      responseHeaders["content-length"] = String(slice.byteLength);
      void (async () => {
        await channel.send({ id, start: { status, headers: responseHeaders } });
        const piece = 16 * 1024;
        for (let i = 0; i < slice.byteLength; i += piece) {
          await channel.sendBinary(id, slice.subarray(i, i + piece));
        }
        await channel.send({ id, end: true, size: slice.byteLength });
      })();
      return;
    }

    if (req.method === "POST" && req.path === "/api/projects/mutate") {
      const parsed = JSON.parse(req.body ?? "{}") as { readonly name?: string };
      void channel.send({
        id,
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mutated: parsed.name }),
      });
      return;
    }

    if (req.method === "POST" && req.path.startsWith("/api/attachments/upload/")) {
      uploads.set(id, []);
      uploadMeta.set(id, { path: req.path, headers: req.headers });
      return;
    }

    void channel.send({ id, status: 404, headers: {}, body: "not found" });
  };

  return { requests };
}

function attachMockServeRemoteTet(channel: ConnectChannelLike) {
  const receivedUploads: Array<Uint8Array> = [];
  const sentFiles: unknown[] = [];
  const inFlight = new Map<number, Array<Uint8Array>>();
  const spaceUploads = new Map<number, { readonly offset: number; readonly files: unknown }>();

  channel.onbinary = (id, bytes) => {
    if (typeof id !== "number") return;
    inFlight.get(id)?.push(bytes.slice());
  };

  channel.onmessage = (raw) => {
    const message = raw as Record<string, unknown>;
    const id = message.id;
    if (typeof id !== "number") return;

    if (message.hello === true) {
      void channel.send({
        id,
        tet: { owner: "kacper", homeEnvironmentId: "env-athena" },
      });
      return;
    }

    if (message.end === true && inFlight.has(id)) {
      const chunks = inFlight.get(id)!;
      inFlight.delete(id);
      const total = chunks.reduce((sum, part) => sum + part.byteLength, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const part of chunks) {
        out.set(part, offset);
        offset += part.byteLength;
      }
      receivedUploads.push(out);
      const chunk = spaceUploads.get(id);
      void channel.send({
        id,
        status: 200,
        data: chunk ? { value: { offset: chunk.offset + total } } : { uploadedBytes: total },
      });
      return;
    }

    const call = message.call as
      | {
          readonly method: string;
          readonly spaceId: string;
          readonly params?: Record<string, unknown>;
        }
      | undefined;
    if (!call) return;

    if (call.method === "identity") {
      void channel.send({
        id,
        status: 200,
        data: { value: { spaceId: call.spaceId, contact: "tet" } },
      });
      return;
    }

    if (call.method === "contactFile") {
      const payload = new Uint8Array([10, 20, 30, 40, 50]);
      void (async () => {
        await channel.sendBinary(id, payload);
        await channel.send({
          id,
          status: 200,
          data: {
            value: { name: "note.bin", mime: "application/octet-stream", size: payload.byteLength },
          },
        });
      })();
      return;
    }

    if (call.method === "spaceFilesDownloadChunk") {
      void (async () => {
        const bytes = new Uint8Array(Number(call.params?.length)).fill(7);
        for (let i = 0; i < bytes.length; i += 48 * 1024)
          await channel.sendBinary(id, bytes.subarray(i, i + 48 * 1024));
        await channel.send({
          id,
          status: 200,
          data: { value: { size: bytes.length, etag: '"r1"' } },
        });
      })();
      return;
    }

    if (call.method === "spaceFilesUploadChunk") {
      spaceUploads.set(id, call.params as { offset: number; files: unknown });
      inFlight.set(id, []);
      return;
    }

    if (call.method === "sendTet" && Array.isArray(call.params?.files)) {
      sentFiles.push(...call.params.files);
      inFlight.set(id, []);
    }
  };

  return { receivedUploads, spaceUploads, sentFiles };
}

describe("RN remoteClient <-> serveRemote wire interop over encryptedChannel (relay-only)", () => {
  it("sends the selected notification kinds to each source on connect and preference changes", async () => {
    const router = createNostrekaHostRouter();
    const publicKey = "device-public-key";
    const host = await createPairedEncryptedChannels();
    const tet = await createPairedEncryptedChannels();
    const calls: unknown[] = [];
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    for (const pair of [host, tet]) {
      pair.host.onmessage = async (raw) => {
        const { id, hello, notificationKey } = raw as {
          id: number;
          hello?: boolean;
          notificationKey?: unknown;
        };
        if (hello) {
          void pair.host.send(
            pair === host
              ? { id, host: { environmentId: "env", name: "Host", notifications: true } }
              : { id, tet: { owner: "user", homeEnvironmentId: "home", notifications: true } },
          );
        } else if (notificationKey) {
          await pair.host.send({ id, ok: true });
          calls.push(notificationKey);
          if (calls.length === 2) first.resolve();
          if (calls.length === 4) second.resolve();
        } else void pair.host.send({ id, status: 200, data: {} });
      };
    }
    router.setNotificationKey({ publicKey, finished: true });
    router.registerHost({ hostId: "work", openChannel: async () => host.device });
    router.registerTet({ openChannel: async () => tet.device });
    await router.ensureHostClient("work");
    await router.tetCall("catalog", "personal");
    await first.promise;
    const tetKey = { publicKey, kinds: ["tet-message", "tet-card", "tet-reminder"] };
    expect(calls).toEqual(
      expect.arrayContaining([
        tetKey,
        { publicKey, kinds: ["question", "approval", "failed", "finished"] },
      ]),
    );
    router.setNotificationKey({ publicKey, finished: false });
    await second.promise;
    expect(calls.slice(2)).toEqual(
      expect.arrayContaining([tetKey, { publicKey, kinds: ["question", "approval", "failed"] }]),
    );
    router.clearHosts();
    router.unregisterTet();
  });

  it("rewrites descriptor path and orchestration header, decodes gzip, handles assets, JSON POST, uploads, /ws, and tet.call", async () => {
    const assetBytes = new Uint8Array(40 * 1024);
    for (let i = 0; i < assetBytes.length; i++) assetBytes[i] = i & 0xff;

    const { device, host } = await createPairedEncryptedChannels();
    const served = attachMockServeRemoteHost(host, {
      environmentId: "env-draugr",
      name: "Draugr",
      assetBytes,
    });

    const origin = hostHttpBaseUrl("host-draugr");
    const remoteResult = await createRemoteClient(device, { origin, gzip: true });
    expect(remoteResult.host).toBeDefined();
    const client = remoteResult.host!;
    expect(client.environmentId).toBe("env-draugr");
    expect(client.name).toBe("Draugr");

    // 1. Descriptor path + orchestration protocol header rewrite (and no Authorization leakage)
    const descriptorRes = await client.fetch(`${origin}/.well-known/t3/environment`, {
      headers: {
        "x-t3-orchestration-protocol": "2",
        authorization: "Bearer placeholder-never-sent",
        accept: "application/json",
      },
    });
    expect(descriptorRes.status).toBe(200);
    const descriptorJson = (await descriptorRes.json()) as {
      environmentId: string;
      protocol: string;
    };
    expect(descriptorJson).toEqual({
      environmentId: "env-draugr",
      label: "Draugr",
      protocol: "2",
    });
    expect(served.requests[0]).toEqual({
      method: "GET",
      path: "/.well-known/seszat/environment",
      headers: {
        accept: "application/json",
        "x-seszat-orchestration-protocol": "2",
      },
    });

    // 2. Gzipped orchestration shell response decoded via fflate
    const shellRes = await client.fetch(`${origin}/api/orchestration/shell`, {
      headers: { "x-t3-orchestration-protocol": "2" },
    });
    expect(shellRes.status).toBe(200);
    const shellBody = (await shellRes.json()) as { threads: Array<unknown> };
    expect(shellBody.threads).toHaveLength(120);

    // 3. Signed /api/assets/* HEAD, GET, and Range
    const assetUrl = `${origin}/api/assets/eyJraW5kIjoiYXR0YWNobWVudCJ9.sig/photo.png?v=1`;
    const headRes = await client.fetch(assetUrl, { method: "HEAD" });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-length")).toBe(String(assetBytes.byteLength));
    expect(headRes.headers.get("accept-ranges")).toBe("bytes");

    const getAssetRes = await client.fetch(assetUrl);
    expect(getAssetRes.status).toBe(200);
    const downloaded = new Uint8Array(await getAssetRes.arrayBuffer());
    expect(downloaded).toEqual(assetBytes);

    const rangeRes = await client.fetch(assetUrl, {
      headers: { range: "bytes=100-199" },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("content-range")).toBe(
      `bytes 100-199/${String(assetBytes.byteLength)}`,
    );
    expect(new Uint8Array(await rangeRes.arrayBuffer())).toEqual(assetBytes.subarray(100, 200));

    // 4. JSON POST /api/projects/mutate
    const mutateRes = await client.fetch(`${origin}/api/projects/mutate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "nostreka-mobile" }),
    });
    expect(mutateRes.status).toBe(200);
    expect(await mutateRes.json()).toEqual({ mutated: "nostreka-mobile" });

    // 5. Attachment binary upload POST /api/attachments/upload/*
    const uploadBytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
    const uploadRes = await client.fetch(
      `${origin}/api/attachments/upload/eyJraW5kIjoiYXR0YWNobWVudC11cGxvYWQifQ.sig`,
      {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: uploadBytes,
      },
    );
    expect(uploadRes.status).toBe(201);
    expect(await uploadRes.json()).toEqual({
      uploadedPath: "/api/attachments/upload/eyJraW5kIjoiYXR0YWNobWVudC11cGxvYWQifQ.sig",
      contentType: "image/png",
      sizeBytes: 8,
      shaHead: [9, 8, 7, 6],
    });

    // 6. /ws RPC frames (plain + messageGzip + close)
    const ws = client.connectSocket(`${hostWsBaseUrl("host-draugr")}/ws?wsTicket=handle-1`);
    const opened = Promise.withResolvers<void>();
    const received: Array<string> = [];
    const closed = Promise.withResolvers<number>();
    ws.addEventListener("open", () => opened.resolve());
    ws.addEventListener("message", (event) => {
      received.push(String((event as { readonly data?: unknown }).data));
    });
    ws.addEventListener("close", (event) => {
      closed.resolve(Number((event as { readonly code?: unknown }).code));
    });
    await opened.promise;
    ws.send(JSON.stringify({ ping: "hello" }));
    ws.send(JSON.stringify({ big: true }));
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(JSON.parse(received[0]!)).toEqual({ pong: "hello", search: "?wsTicket=handle-1" });
    expect((JSON.parse(received[1]!) as { pong: string }).pong).toBe("x".repeat(4096));
    ws.close();
    expect(await closed.promise).toBe(1000);
    client.close();

    // 7. Tet contact grant channel: identity, binary download, and binary file upload
    const tetPair = await createPairedEncryptedChannels();
    const tetServer = attachMockServeRemoteTet(tetPair.host);
    const tetResult = await createRemoteClient(tetPair.device);
    expect(tetResult.tet).toBeDefined();
    const tet = tetResult.tet!;
    expect(tet.owner).toBe("kacper");
    expect(tet.homeEnvironmentId).toBe("env-athena");

    const idReply = await tet.request<{ value: { spaceId: string; contact: string } }>({
      method: "identity",
      spaceId: "space-home",
    });
    expect(idReply).toEqual({
      status: 200,
      data: { value: { spaceId: "space-home", contact: "tet" } },
    });

    const fileReply = await tet.request<{ value: { base64: string; size: number } }>({
      method: "contactFile",
      spaceId: "space-home",
      params: { messageId: "m1", fileId: "f1" },
    });
    expect(fileReply.status).toBe(200);
    expect(base64ToBytes(fileReply.data.value.base64)).toEqual(
      new Uint8Array([10, 20, 30, 40, 50]),
    );

    const sendBytesPayload = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const sendReply = await tet.request<{ uploadedBytes: number }>({
      method: "sendTet",
      spaceId: "space-home",
      params: {
        text: "with attachment",
        files: [
          {
            name: "a.bin",
            mime: "application/octet-stream",
            base64: bytesToBase64(sendBytesPayload),
            reuse: { itemId: "doc", revisionId: "r1" },
          },
        ],
      },
    });
    expect(sendReply).toEqual({ status: 200, data: { uploadedBytes: 6 } });
    expect(tetServer.receivedUploads[0]).toEqual(sendBytesPayload);
    expect(tetServer.sentFiles).toEqual([
      {
        name: "a.bin",
        mime: "application/octet-stream",
        size: 6,
        reuse: { itemId: "doc", revisionId: "r1" },
      },
    ]);

    // 8. Space files on the home travel as bytes both ways, never as base64 in the call
    const chunk = await tet.request<{ value: { bytes: Uint8Array; etag: string } }>({
      method: "spaceFilesDownloadChunk",
      spaceId: "personal",
      params: { path: "a.bin", offset: 0, length: 100_000 },
    });
    expect(chunk.data.value.bytes).toEqual(new Uint8Array(100_000).fill(7));
    expect(chunk.data.value.etag).toBe('"r1"');
    const spaceBytes = new Uint8Array(60_000).fill(9);
    const ack = await tet.request({
      method: "spaceFilesUploadChunk",
      spaceId: "personal",
      params: { uploadId: "u1", offset: 5, bytes: spaceBytes },
    });
    expect(ack).toEqual({ status: 200, data: { value: { offset: 60_005 } } });
    expect(tetServer.receivedUploads[1]).toEqual(spaceBytes);
    expect(Array.from(tetServer.spaceUploads.values())).toEqual([
      { uploadId: "u1", offset: 5, files: [{ size: 60_000 }] },
    ]);
    tet.close();
  });

  it("moves Space files directly to the storage host that proved its identity, and to no other", async () => {
    const content = new Uint8Array(120_000).map((_, i) => i % 251);
    const received: Array<Uint8Array> = [];
    const ref = { id: "home", folderName: "Home", storageRootId: "spaces" };
    const hosts: Array<ConnectChannelLike> = [];
    let hostId = "env-nas";
    const open = async (served: () => string) => {
      const { device, host } = await createPairedEncryptedChannels();
      hosts.push(host);
      const uploads = new Map<number, { size: number; offset: number }>();
      host.onbinary = (_id, bytes) => {
        received.push(bytes.slice());
      };
      host.onmessage = (raw) => {
        const message = raw as Record<string, unknown> & { readonly id: number };
        const { id, action } = message;
        const reply = (value: Record<string, unknown>) => void host.send({ id, ...value });
        if (action === "hello") reply({ ok: true, value: { storage: 1, hostId: served() } });
        else if (action === "uploadChunk") {
          uploads.set(id, message as unknown as { size: number; offset: number });
          reply({ ready: true });
        } else if (message.end) {
          const { size, offset } = uploads.get(id)!;
          reply({ ok: true, value: { offset: offset + size } });
        } else if (action === "read") {
          const offset = Number(message.offset);
          const bytes = content.subarray(offset, offset + Number(message.length));
          void (async () => {
            await host.send({ id, start: { revisionId: "r1", length: bytes.length } });
            for (let i = 0; i < bytes.length; i += 48 * 1024)
              await host.sendBinary(id, bytes.subarray(i, i + 48 * 1024));
            await host.send({ id, end: true, bytesSent: bytes.length });
          })();
        } else reply({ status: 409, error: "File already exists." });
      };
      return device;
    };
    const routes = new StorageRoutes();
    routes.register("other", () => open(() => "env-other"));
    routes.register("nas", () => open(() => hostId));

    const chunk = await routes.use("env-nas", (client) =>
      client.downloadChunk(ref, { path: "a.bin", offset: 1000, length: 110_000 }),
    );
    expect(chunk).toEqual({ bytes: content.slice(1000, 111_000), etag: '"r1"' });
    await expect(
      routes.use("env-nas", (client) =>
        client.uploadChunk(ref, { uploadId: "u1", offset: 0, bytes: content }),
      ),
    ).resolves.toEqual({ offset: content.length });
    expect(Buffer.concat(received)).toEqual(Buffer.from(content));
    await expect(
      routes.use("env-nas", (client) => client.call("write", { space: ref })),
    ).rejects.toMatchObject({ status: 409 });
    await expect(routes.use("env-missing", (client) => client.call("list"))).rejects.toMatchObject({
      status: 503,
    });

    // The same grant answering as another computer after a reconnect must not receive the files.
    hostId = "env-impostor";
    for (const channel of hosts) channel.close();
    await expect(routes.use("env-nas", (client) => client.call("list"))).rejects.toMatchObject({
      status: 403,
    });
    routes.revoke("nas");
    await expect(routes.use("env-nas", (client) => client.call("list"))).rejects.toMatchObject({
      status: 401,
    });
  });
});

describe("NostrekaHostRouter multi-host isolation, on-demand reopen, file helpers, and pass-through", () => {
  it("retries only a missing direct descriptor on Seszat and sends both protocol headers", async () => {
    const fallbackFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response("descriptor"))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const router = createNostrekaHostRouter({ fallbackFetch });
    const origin = "http://host.local:3773";
    const headers = { "X-T3-Orchestration-Protocol": "2" };
    const descriptor = await router.fetch(`${origin}/.well-known/t3/environment`, { headers });
    expect(await descriptor.text()).toBe("descriptor");
    const missing = await router.fetch(`${origin}/api/orchestration/shell`, { headers });
    expect(missing.status).toBe(404);
    expect(fallbackFetch.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/.well-known/t3/environment`,
      `${origin}/.well-known/seszat/environment`,
      `${origin}/api/orchestration/shell`,
    ]);
    for (const [, init] of fallbackFetch.mock.calls) {
      const sent = new Headers(init?.headers);
      expect(sent.get("x-t3-orchestration-protocol")).toBe("2");
      expect(sent.get("x-seszat-orchestration-protocol")).toBe("2");
    }
  });

  it("routes distinct hosts independently, reopens closed channels, downloads/uploads files, and passes through non-Connect URLs", async () => {
    const fallbackFetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify({ external: true }), { status: 200 }),
    );
    const fallbackWsCalls: Array<string> = [];
    const writtenFiles = new Map<string, Uint8Array<ArrayBuffer>>();
    const router = createNostrekaHostRouter({
      fallbackFetch,
      fallbackWebSocket: (url) => {
        fallbackWsCalls.push(url);
        return {
          readyState: 1,
          addEventListener: () => {},
          removeEventListener: () => {},
          send: () => {},
          close: () => {},
        };
      },
      fileSystem: {
        async writeCacheFile(filename, bytes) {
          const uri = `file:///cache/${filename}`;
          writtenFiles.set(uri, bytes);
          return { uri, dispose: () => writtenFiles.delete(uri) };
        },
        async readLocalFile(fileUri) {
          const found = writtenFiles.get(fileUri);
          if (!found) throw new Error(`Missing local file ${fileUri}`);
          return found;
        },
      },
    });

    // Real 43-char base64url host IDs (with uppercase & underscore) to verify DNS-safe slugging.
    const hostAId = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
    const hostBId = "abCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
    const recordUse = vi.fn();
    let hostAOpens = 0;
    let lastHostAChannel: ConnectChannelLike | null = null;

    const hostAOrigins = router.registerHost({
      hostId: hostAId,
      openChannel: async () => {
        hostAOpens++;
        const pair = await createPairedEncryptedChannels();
        attachMockServeRemoteHost(pair.host, {
          environmentId: "env-a",
          name: "Host A",
          assetBytes: new Uint8Array([11, 22, 33, 44]),
        });
        pair.device.recordUse = recordUse;
        lastHostAChannel = pair.device;
        return pair.device;
      },
    });

    const hostBOrigins = router.registerHost({
      hostId: hostBId,
      openChannel: async () => {
        const pair = await createPairedEncryptedChannels();
        attachMockServeRemoteHost(pair.host, {
          environmentId: "env-b",
          name: "Host B",
          assetBytes: new Uint8Array([55, 66]),
        });
        return pair.device;
      },
    });

    // Case-differing base64url IDs must produce distinct lowercase DNS-safe origins.
    expect(hostAOrigins.httpBaseUrl).not.toBe(hostBOrigins.httpBaseUrl);
    expect(hostAOrigins.httpBaseUrl).toMatch(/^https:\/\/[a-z2-7]{52}\.remote\.invalid$/);

    const [resA, resB] = await Promise.all([
      router.fetch(`${hostAOrigins.httpBaseUrl}/.well-known/t3/environment`),
      router.fetch(`${hostBOrigins.httpBaseUrl}/.well-known/t3/environment`),
    ]);
    expect((await resA.json()) as { environmentId: string }).toMatchObject({
      environmentId: "env-a",
    });
    expect((await resB.json()) as { environmentId: string }).toMatchObject({
      environmentId: "env-b",
    });
    expect(hostAOpens).toBe(1);
    router.recordHostUse("env-b");
    expect(recordUse).not.toHaveBeenCalled();
    router.recordHostUse("env-a");
    expect(recordUse).toHaveBeenCalledOnce();

    // Close Host A's channel and verify next request reopens on demand.
    lastHostAChannel!.close();
    const reopened = await router.fetch(`${hostAOrigins.httpBaseUrl}/.well-known/t3/environment`);
    expect(reopened.status).toBe(200);
    expect(hostAOpens).toBe(2);

    // downloadAssetToCacheFile + uploadAttachmentFile over Connect
    const cached = await router.downloadAssetToCacheFile(
      `${hostAOrigins.httpBaseUrl}/api/assets/eyJraW5kIjoiYXR0YWNobWVudCJ9.sig/pic.png`,
    );
    expect(cached.uri).toBe("file:///cache/pic.png");
    expect(cached.contentType).toBe("image/png");
    expect(cached.sizeBytes).toBe(4);
    expect(writtenFiles.get(cached.uri)).toEqual(new Uint8Array([11, 22, 33, 44]));

    const uploadRes = await router.uploadAttachmentFile(
      `${hostAOrigins.httpBaseUrl}/api/attachments/upload/eyJraW5kIjoiYXR0YWNobWVudC11cGxvYWQifQ.sig`,
      cached.uri,
      "image/png",
    );
    expect(uploadRes.status).toBe(201);
    expect(await uploadRes.json()).toMatchObject({
      contentType: "image/png",
      sizeBytes: 4,
      shaHead: [11, 22, 33, 44],
    });
    cached.dispose();

    // Non-Connect URLs pass through to normal fetch / WebSocket
    const extRes = await router.fetch("https://example.com/health");
    expect(await extRes.json()).toEqual({ external: true });
    expect(fallbackFetch).toHaveBeenCalledTimes(1);

    router.createWebSocket("wss://example.com/ws");
    expect(fallbackWsCalls).toEqual(["wss://example.com/ws"]);

    router.clearHosts();
  });
});

describe("connectWebSocket adapter and control.mjs bufferedAmount guard", () => {
  it("converts incoming T3WebSocket Uint8Array payloads to ArrayBuffer and exposes finite bufferedAmount", () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const sentTexts: Array<string> = [];
    const sentBinaries: Array<Uint8Array> = [];
    const nativeMock: T3NativeWebSocketModule = {
      connect: () => 42,
      sendText: (_id, text) => sentTexts.push(text),
      sendBinary: (_id, bytes) => sentBinaries.push(bytes.slice()),
      close: () => {},
      addListener: (event, listener) => {
        listeners.set(event, listener as (ev: unknown) => void);
        return { remove: () => listeners.delete(event) };
      },
    };

    const ConnectWs = createConnectWebSocketConstructor({ nativeModule: nativeMock });
    const ws = new ConnectWs("wss://connect.nos.re/v2/relay");
    expect(ws.readyState).toBe(0);
    expect(Number.isFinite(ws.bufferedAmount)).toBe(true);
    expect(ws.bufferedAmount).toBe(0);

    let opened = false;
    const payloads: Array<unknown> = [];
    let closedCode: number | undefined;
    ws.onopen = () => {
      opened = true;
    };
    ws.onmessage = (event) => payloads.push(event.data);
    ws.onclose = (event) => {
      closedCode = event.code;
    };

    listeners.get("open")?.({ id: 42 });
    expect(opened).toBe(true);
    expect(ws.readyState).toBe(1);

    // Emit a sliced Uint8Array with non-zero byteOffset to confirm standalone ArrayBuffer conversion.
    const backing = new Uint8Array([0, 0, 1, 2, 3, 4, 99]);
    const slice = backing.subarray(2, 6);
    listeners.get("message")?.({ id: 42, data: slice });
    expect(payloads[0]).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(payloads[0] as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3, 4]));

    listeners.get("message")?.({ id: 42, text: '{"type":"ready"}' });
    expect(payloads[1]).toBe('{"type":"ready"}');

    ws.send('{"hello":true}');
    ws.send(new Uint8Array([7, 8, 9]));
    expect(sentTexts).toEqual(['{"hello":true}']);
    expect(sentBinaries).toEqual([new Uint8Array([7, 8, 9])]);

    listeners.get("close")?.({ id: 42, code: 1000, reason: "bye", wasClean: true });
    expect(closedCode).toBe(1000);
    expect(ws.readyState).toBe(3);
  });

  it("handles RN WebSocket fallback with undefined bufferedAmount inside attachControl", async () => {
    const sent: Array<string> = [];
    class RnSocketWithoutBufferedAmount {
      readyState = 0;
      binaryType = "arraybuffer";
      // Simulates React Native's WebSocket where bufferedAmount can be undefined.
      bufferedAmount = undefined as unknown as number;
      onopen: ((event: unknown) => void) | null = null;
      onmessage: ((event: { readonly data: unknown }) => void) | null = null;
      onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null =
        null;
      onerror: ((event: unknown) => void) | null = null;
      constructor(_url: string) {
        queueMicrotask(() => {
          this.readyState = 1;
          this.onopen?.({});
        });
      }
      send(data: string) {
        sent.push(data);
        queueMicrotask(() => {
          this.onmessage?.({
            data: JSON.stringify({
              type: "ready",
              wire: 2,
              leaseMs: 15000,
              maxFrame: 65536,
              version: "1",
            }),
          });
        });
      }
      close() {
        this.readyState = 3;
      }
    }

    const ticket = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const control = await attachControl(
      "https://connect.nos.re",
      { wire: 2, ticket, relay: "wss://connect.nos.re/v2/relay" },
      { WebSocket: RnSocketWithoutBufferedAmount },
    );
    expect(control.active).toBe(true);
    expect(sent).toHaveLength(1);
    control.close();
  });

  // A dropout used to close every channel. Only Connect's refusal may end them now.
  it("keeps a channel through a lost socket until Connect refuses to resume it", async () => {
    type Sent = { readonly type?: string; readonly nonce?: string; readonly data?: string };
    class Socket {
      static readonly all: Array<Socket> = [];
      readyState = 1;
      binaryType = "arraybuffer";
      readonly sent: Array<Sent & { readonly resume?: string }> = [];
      onopen: ((event: unknown) => void) | null = null;
      onmessage: ((event: { readonly data: unknown }) => void) | null = null;
      onclose: ((event: { readonly code?: number }) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      constructor(readonly url: string) {
        Socket.all.push(this);
        queueMicrotask(() => this.onopen?.({}));
      }
      send(data: string | ArrayBuffer | Uint8Array) {
        if (typeof data !== "string") return host.receive?.(new Uint8Array(data as Uint8Array));
        const message = JSON.parse(data) as Sent;
        this.sent.push(message);
        if (message.type === "signal") host.signaled?.(message.data!);
      }
      close() {
        this.readyState = 3;
      }
      say(message: unknown) {
        this.onmessage?.({ data: JSON.stringify(message) });
      }
    }
    const last = (path: string) => Socket.all.filter(({ url }) => url.endsWith(path)).at(-1)!;
    const random = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const ready = { type: "ready", wire: 2, leaseMs: 15_000, maxFrame: 65_536 };
    const lost: Array<number | undefined> = [];
    const attaching = attachControl(
      "https://connect.nos.re",
      { wire: 2, ticket: random(), relay: "wss://connect.nos.re/v2/relay" },
      { WebSocket: Socket, onlost: (code) => lost.push(code) },
    );
    let hostAlive = true;
    const host = {
      id: 1,
      nonce: random(),
      route: "",
      resumes: true,
      alive: () => hostAlive,
      stop: () => {
        hostAlive = false;
        host.finish?.();
      },
      signal: (data) => last("/v2/control").say({ type: "signal", channel: 1, data }),
      forward: (packet) => last("/v2/relay").onmessage?.({ data: packet.slice().buffer }),
      useRelay: () => {},
    } as Parameters<typeof encryptedChannel>[1];
    last("/v2/control").say({ ...ready, resume: "secret", resumeMs: 180_000, relayTicket: "t" });
    const control = await attaching;
    const route = {
      id: random(),
      host: random(),
      device: random(),
      service: "host" as const,
      mode: "control" as const,
      origin: "https://connect.nos.re",
      secret: random(),
      token: random(),
    };
    const received = Promise.withResolvers<unknown>();
    encryptedChannel({ ...route, side: "host" }, host, {
      Peer: null,
      onopen: (channel) => {
        channel.onmessage = received.resolve;
      },
    });
    const opened = Promise.withResolvers<ConnectChannelLike>();
    control.open({ ...route, side: "device" }, { Peer: null, onopen: opened.resolve });
    const { nonce } = last("/v2/control").sent.find(({ type }) => type === "open")!;
    const socket = last("/v2/control");
    socket.say({ type: "pending", id: route.id, request: nonce, channel: 1 });
    socket.say({ type: "connected", id: route.id, channel: 1, nonce: host.nonce, resumes: true });
    host.connected?.(nonce!);
    const channel = await opened.promise;

    socket.onclose?.({ code: 1006 });
    expect(control.waiting).toBeTruthy();
    await channel.send({ id: "held" });
    await Promise.resolve();
    expect(last("/v2/control").sent[0]!.resume).toBe("secret");
    last("/v2/control").say({ ...ready, resumeMs: 180_000, channels: [1] });
    last("/v2/relay").say({ type: "ready" });
    last("/v2/control").say({ type: "relayed", channel: 1 });
    host.relayed?.(true);
    expect(await received.promise).toEqual({ id: "held" });
    expect([control.waiting, channel.active, lost]).toEqual([null, true, []]);

    last("/v2/control").onclose?.({ code: 1006 });
    last("/v2/control").onclose?.({ code: 4003 });
    expect([channel.active, control.active, lost]).toEqual([false, false, [4000]]);
    host.stop();
  });

  it("streaming gunzip rejects oversized payloads early across 16 KiB compressed slices", () => {
    // 60 MiB of zero bytes compresses to ~60 KiB (~4 x 16 KiB slices) and exceeds the 50 MiB cap.
    const oversized = new Uint8Array(60 * 1024 * 1024);
    const compressed = NodeZlib.gzipSync(oversized, { level: 1 });
    expect(compressed.byteLength).toBeGreaterThan(16 * 1024);
    const encoded = compressed.toString("base64");
    expect(() => decompressGzipBase64ToText(encoded)).toThrow(
      "Decompressed response exceeds maximum size.",
    );
  });

  it("decouples shared channel open from first caller abort, closes channel on hello failure, and closes deferred sockets immediately if inner already closed", async () => {
    const router = createNostrekaHostRouter();
    const openGate = Promise.withResolvers<ConnectChannelLike>();
    let openCount = 0;

    const origins = router.registerHost({
      hostId: "host-shared",
      openChannel: async (signal) => {
        openCount++;
        if (signal?.aborted) throw new Error("slot aborted");
        return openGate.promise;
      },
    });

    const caller1Abort = new AbortController();
    const req1 = router.fetch(`${origins.httpBaseUrl}/.well-known/t3/environment`, {
      signal: caller1Abort.signal,
    });
    const req2 = router.fetch(`${origins.httpBaseUrl}/.well-known/t3/environment`);
    const ws = router.createWebSocket(`${origins.wsBaseUrl}/ws?wsTicket=t1`);
    const wsOpened = Promise.withResolvers<void>();
    ws.addEventListener("open", () => wsOpened.resolve());

    // Aborting caller 1 must reject only caller 1 without cancelling the shared open for caller 2 or ws.
    caller1Abort.abort(new Error("probe timeout"));
    await expect(req1).rejects.toThrow("probe timeout");

    const pair = await createPairedEncryptedChannels();
    attachMockServeRemoteHost(pair.host, {
      environmentId: "env-shared",
      name: "Shared",
      assetBytes: new Uint8Array(0),
    });
    openGate.resolve(pair.device);

    const res2 = await req2;
    expect(res2.status).toBe(200);
    await wsOpened.promise;
    expect(openCount).toBe(1);
    ws.close();

    // Hello failure after channel open must close the channel instead of leaking it.
    let helloFailClosed = false;
    const brokenOrigins = router.registerHost({
      hostId: "host-broken-hello",
      openChannel: async () => {
        let active = true;
        const ch: ConnectChannelLike = {
          binary: true,
          path: "relay",
          get active() {
            return active;
          },
          expires: Infinity,
          onmessage: null,
          onbinary: null,
          onclose: null,
          close() {
            active = false;
            helloFailClosed = true;
            ch.onclose?.();
          },
          relayOnly() {},
          async send(msg) {
            const m = msg as { readonly id?: number };
            queueMicrotask(() => ch.onmessage?.({ id: m.id, error: true }));
          },
          async sendBinary() {},
        };
        return ch;
      },
    });
    await expect(
      router.fetch(`${brokenOrigins.httpBaseUrl}/.well-known/t3/environment`),
    ).rejects.toThrow();
    expect(helloFailClosed).toBe(true);

    // Deferred WebSocket must emit close(1006) immediately if inner socket fails on an invalid path.
    const badWs = router.createWebSocket(`${origins.wsBaseUrl}/not-ws`);
    const badClose = Promise.withResolvers<number>();
    badWs.addEventListener("close", (event) => {
      badClose.resolve(Number((event as { readonly code?: unknown }).code));
    });
    expect(await badClose.promise).toBe(1006);

    router.clearHosts();
  });
});

/** The parts of `serveRemote` that answer `media` and `screenshot`. */
async function connectMediaHost(
  capabilities: { readonly media?: boolean; readonly dictation?: boolean } = {
    media: true,
  },
) {
  const { device, host } = await createPairedEncryptedChannels();
  const received: Array<Record<string, unknown>> = [];
  const waiting: Array<() => void> = [];
  host.onmessage = (raw) => {
    const message = raw as Record<string, unknown>;
    if (message.hello) {
      return void host.send({
        id: message.id,
        host: { environmentId: "e", name: "h", ...capabilities },
      });
    }
    received.push(message);
    waiting.shift()?.();
  };
  const next = async () => {
    if (received.length === 0) await new Promise<void>((resolve) => waiting.push(resolve));
    return received.shift()!;
  };
  const router = createNostrekaHostRouter();
  const { httpBaseUrl } = router.registerHost({ hostId: "media", openChannel: async () => device });
  return { host, router, baseUrl: httpBaseUrl, next };
}

const TAB = { threadId: "t", tabId: "b", interactive: true };

function mediaFrame(kind: 0 | 1, body: Uint8Array) {
  const frame = new Uint8Array(5 + body.byteLength);
  frame[0] = kind;
  new DataView(frame.buffer).setUint32(1, body.byteLength);
  frame.set(body, 5);
  return frame;
}

describe("previews over the media channel", () => {
  it("opens a tab's stream, joins split frames, relays input and fetches a screenshot", async () => {
    const { host, router, baseUrl, next } = await connectMediaHost();
    const events: Array<MediaSocketEvent> = [];
    let notify = () => {};
    const seen = async (count: number) => {
      while (events.length < count) await new Promise<void>((resolve) => (notify = resolve));
    };
    const bridge = createMediaBridge(router, baseUrl, TAB, (_id, event) => {
      events.push(event);
      notify();
    });
    bridge.receive({ type: "socket", id: 1, event: "open", maxWidth: 780, maxHeight: 1280 });
    const opening = await next();
    expect(opening.media).toEqual({
      threadId: "t",
      tabId: "b",
      interactive: true,
      maxWidth: 780,
      maxHeight: 1280,
      render: "gecko-v1",
    });
    const id = opening.id as number;
    const jpeg = Uint8Array.from({ length: 70_000 }, (_, index) => index % 251);
    const framed = mediaFrame(0, jpeg);
    await host.send({ id, open: true });
    // The host times the link with an empty frame, and the viewer has to acknowledge it.
    await host.sendBinary(id, mediaFrame(0, new Uint8Array(0)));
    await host.sendBinary(id, framed.subarray(0, 48 * 1024));
    await host.sendBinary(id, framed.subarray(48 * 1024));
    await host.sendBinary(id, mediaFrame(1, new TextEncoder().encode('{"type":"viewport"}')));
    await seen(4);
    await host.send({ request: "gecko-control", id, mediaControl: '{"type":"geckoRefresh"}' });
    await seen(5);
    expect(events).toEqual([
      { type: "open" },
      { type: "binary", base64: "" },
      { type: "binary", base64: bytesToBase64(jpeg) },
      { type: "text", data: '{"type":"viewport"}' },
      { type: "text", data: '{"type":"geckoRefresh"}' },
    ]);

    bridge.receive({ type: "socket", id: 1, event: "send", data: '{"type":"ack"}' });
    expect(await next()).toEqual({ id, send: '{"type":"ack"}' });
    await host.send({ id, close: { code: 4404, reason: "tab closed" } });
    await seen(6);
    expect(events.at(-1)).toEqual({ type: "close", code: 4404, reason: "tab closed" });

    const device = { deviceId: "emulator-5554", platform: "android" } as const;
    const screenshot = router.deviceScreenshot(baseUrl, device, new AbortController().signal);
    const request = await next();
    expect(request.screenshot).toEqual(device);
    await host.sendBinary(request.id as number, jpeg.subarray(0, 40_000));
    await host.sendBinary(request.id as number, jpeg.subarray(40_000));
    await host.send({ id: request.id, size: jpeg.byteLength });
    expect(await screenshot).toEqual(jpeg);
  });

  it("ends the host's stream when the preview closes, even before it opened", async () => {
    const { router, baseUrl, next } = await connectMediaHost();
    const emit = vi.fn();
    const size = { maxWidth: 1, maxHeight: 1 };
    const bridge = createMediaBridge(router, baseUrl, TAB, emit);
    bridge.receive({ type: "socket", id: 1, event: "open", ...size });
    const { id } = await next();
    bridge.stop();
    expect(await next()).toEqual({ id, close: true });
    // A WebView that is still shutting down cannot start another one.
    bridge.receive({ type: "socket", id: 2, event: "open", ...size });
    const { hostLoad } = await router.ensureHostClient("media");
    void hostLoad().catch(() => {});
    expect(await next()).toMatchObject({ hostLoad: true });
    expect(emit).not.toHaveBeenCalled();
  });

  it("refuses a message from the sandboxed page and a stream of another tab", async () => {
    const { router, baseUrl, next } = await connectMediaHost();
    const request = { type: "socket", id: 1, event: "open", maxWidth: 1, maxHeight: 1 };
    expect(previewStreamMessage(JSON.stringify(request), "token")).toBeNull();
    const guess = JSON.stringify({ token: "guess", message: request });
    expect(previewStreamMessage(guess, "token")).toBeNull();
    const own = JSON.stringify({ token: "token", message: request });
    expect(previewStreamMessage(own, "token")).toEqual(request);

    const emit = vi.fn();
    const watching = { ...TAB, interactive: false };
    const bridge = createMediaBridge(router, baseUrl, watching, emit);
    // The id ends up in a script the app runs in the WebView.
    bridge.receive({ ...request, id: "1);alert(1" });
    bridge.receive({ ...request, id: 1.5 });
    bridge.receive({ ...request, threadId: "other", tabId: "other", interactive: true });
    const first = await next();
    expect(first.media).toMatchObject(watching);
    bridge.receive(request);
    expect(await next()).toEqual({ id: first.id, close: true });
    expect((await next()).media).toMatchObject(watching);
    expect(emit).not.toHaveBeenCalled();
  });

  it("fails at once on a host without media and gives up on a silent screenshot", async () => {
    const { router, baseUrl, next } = await connectMediaHost({});
    const device = { deviceId: "emulator-5554", platform: "android" } as const;
    const { signal } = new AbortController();
    await expect(router.deviceScreenshot(baseUrl, device, signal)).rejects.toThrow("unavailable");
    const closed = Promise.withResolvers<number>();
    router.openMedia(baseUrl, device, { open: () => {}, message: () => {}, close: closed.resolve });
    expect(await closed.promise).toBe(1006);
    void router.hostLoad("media").catch(() => {});
    expect(await next()).toMatchObject({ hostLoad: true });

    vi.useFakeTimers();
    try {
      const handlers = new Map<number, MediaHandler>();
      const send = vi.fn(async () => {});
      const link = { id: 1, available: true, handlers, send, encode: bytesToBase64 };
      const failure = expect(requestScreenshot(link, device, signal)).rejects.toThrow("failed");
      await vi.advanceTimersByTimeAsync(29_000);
      // A slow relay that still delivers pieces is not a silent one.
      handlers.get(1)?.write?.(new Uint8Array(1));
      await vi.advanceTimersByTimeAsync(29_000);
      expect(handlers.size).toBe(1);
      await vi.advanceTimersByTimeAsync(1_000);
      await failure;
      expect(send).toHaveBeenLastCalledWith({ id: 1, abort: true });
      expect(handlers.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes a simulator without input over one stream", () => {
    const streams: Array<{ readonly events: MediaEvents; readonly close: () => void }> = [];
    const states: Array<boolean | null> = [];
    const device = openConnectDevice(
      {
        deviceScreenshot: async () => new Uint8Array(0),
        openMedia: (_baseUrl, _input, events) => {
          const close = vi.fn();
          streams.push({ events, close });
          return { send: () => {}, close };
        },
      },
      "https://media.remote.invalid",
      { deviceId: "simulator", platform: "ios" },
      ({ input }) => states.push(input),
    );
    const screen = (config: object) =>
      Uint8Array.from([0x82, ...new TextEncoder().encode(JSON.stringify(config))]);
    const [first] = streams;
    first!.events.open();
    first!.events.message(Uint8Array.of(0x83));
    first!.events.message(screen({ width: 1, height: 2, inputUnavailable: true }));
    expect(states.at(-1)).toBe(false);
    device.refresh();
    expect(first!.close).toHaveBeenCalledOnce();
    const second = streams[1]!;
    second.events.open();
    second.events.message(Uint8Array.of(0x83));
    first!.events.close(1006, "");
    expect(second.close).not.toHaveBeenCalled();
    expect(states.at(-1)).toBe(true);
    device.close();
  });

  it("takes one screenshot after input settles and none once the device closes", async () => {
    vi.useFakeTimers();
    try {
      const close = vi.fn();
      const send = vi.fn();
      const deviceScreenshot = vi.fn(async () => new Uint8Array(0));
      const opened = Promise.withResolvers<void>();
      const device = openConnectDevice(
        {
          deviceScreenshot,
          openMedia: (_baseUrl, _input, events) => {
            void opened.promise.then(events.open);
            return { send, close };
          },
        },
        "https://media.remote.invalid",
        { deviceId: "emulator-5554", platform: "android" },
        () => {},
      );
      opened.resolve();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(deviceScreenshot).toHaveBeenCalledTimes(1);
      device.touch("down", 0.5, 0.5);
      device.touch("up", 0.5, 0.5);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(send).toHaveBeenCalledTimes(2);
      expect(deviceScreenshot).toHaveBeenCalledTimes(2);
      device.button("home");
      device.close();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(close).toHaveBeenCalledOnce();
      expect(deviceScreenshot).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("sends a dictated recording's exact bytes to the host and returns its answer", async () => {
  const { host, router, next } = await connectMediaHost({ dictation: true });
  const { dictation } = await router.ensureHostClient("media");
  const samples = crypto.getRandomValues(new Uint8Array(50_000));
  const pieces: Uint8Array[] = [];
  host.onbinary = (_id, bytes) => {
    pieces.push(bytes.slice());
  };
  const answer = dictation!.transcribe(samples, new AbortController().signal);
  const { id, transcribe } = await next();
  expect(transcribe).toEqual({ size: samples.byteLength });
  expect(await next()).toEqual({ id, end: true });
  expect(Buffer.concat(pieces).equals(samples)).toBe(true);
  host.send({ id, value: { problem: "busy" } });
  await expect(answer).resolves.toEqual({ problem: "busy" });
  router.clearHosts();
});

describe("encryptedChannel direct WebRTC negotiation and relay fallback", () => {
  it("upgrades to direct over WebRTC data channel, respects route.stun, and falls back to relay without losing messages", async () => {
    const configs: Array<{
      readonly iceServers: ReadonlyArray<{ readonly urls: string }>;
      readonly iceUseDefaultStunServer?: boolean;
    }> = [];
    let directFrames = 0;
    let relayFrames = 0;

    interface FakeDataChannel {
      binaryType: string;
      readyState: "connecting" | "open" | "closed";
      onopen: (() => void) | null;
      onmessage: ((event: { readonly data: ArrayBuffer }) => void) | null;
      onerror: (() => void) | null;
      onclose: (() => void) | null;
      send(data: ArrayBuffer): void;
      close(): void;
      peer?: FakeDataChannel;
    }

    const peersBySdp = new Map<string, FakePeer>();
    let nextPeerId = 1;

    class FakePeer {
      readonly id = nextPeerId++;
      connectionState = "new";
      iceGatheringState = "complete";
      localDescription: { type: string; sdp: string } | null = null;
      onconnectionstatechange: (() => void) | null = null;
      onicegatheringstatechange: (() => void) | null = null;
      #dc: FakeDataChannel | null = null;

      constructor(config: unknown) {
        configs.push(
          config as {
            readonly iceServers: ReadonlyArray<{ readonly urls: string }>;
            readonly iceUseDefaultStunServer?: boolean;
          },
        );
      }

      createDataChannel(
        _label: string,
        init: { readonly negotiated: boolean; readonly id: number },
      ) {
        expect(init).toEqual({ negotiated: true, id: 0 });
        const dc: FakeDataChannel = {
          binaryType: "arraybuffer",
          readyState: "connecting",
          onopen: null,
          onmessage: null,
          onerror: null,
          onclose: null,
          send(data: ArrayBuffer) {
            if (this.readyState !== "open" || this.peer?.readyState !== "open") {
              throw new Error("Data channel closed");
            }
            directFrames++;
            const copy = data.slice(0);
            queueMicrotask(() => this.peer?.onmessage?.({ data: copy }));
          },
          close() {
            if (this.readyState === "closed") return;
            this.readyState = "closed";
            this.onclose?.();
          },
        };
        this.#dc = dc;
        return dc;
      }

      async createOffer() {
        return { type: "offer", sdp: `fake-offer-${String(this.id)}` };
      }

      async createAnswer() {
        return { type: "answer", sdp: `fake-answer-${String(this.id)}` };
      }

      async setLocalDescription(desc: { type: string; sdp: string }) {
        this.localDescription = desc;
        peersBySdp.set(desc.sdp, this);
      }

      async setRemoteDescription(desc: { type: string; sdp: string }) {
        const remote = peersBySdp.get(desc.sdp);
        if (remote && this.#dc && remote.#dc && desc.type === "answer") {
          const localDc = this.#dc;
          const remoteDc = remote.#dc;
          localDc.peer = remoteDc;
          remoteDc.peer = localDc;
          queueMicrotask(() => {
            if (localDc.readyState === "closed" || remoteDc.readyState === "closed") return;
            this.connectionState = "connected";
            remote.connectionState = "connected";
            localDc.readyState = "open";
            remoteDc.readyState = "open";
            localDc.onopen?.();
            remoteDc.onopen?.();
          });
        }
      }

      close() {
        this.connectionState = "closed";
        const peerDc = this.#dc?.peer;
        this.#dc?.close();
        if (peerDc) {
          peerDc.peer = undefined;
          queueMicrotask(() => peerDc.close());
        }
      }
    }

    const routeId = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const secret = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const token = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const hostId = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const deviceId = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const baseRoute = {
      id: routeId,
      host: hostId,
      device: deviceId,
      service: "host" as const,
      mode: "control" as const,
      origin: "https://connect.nos.re",
      stun: "stun:ai.nos.re:3478",
      secret,
      token,
    };

    let alive = true;
    const deviceLink = {
      id: 9,
      nonce: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
      route: routeId,
      alive: () => alive,
      stop: (code?: number, reason?: string, retryAt?: number) => {
        alive = false;
        deviceLink.finish?.(code, reason, retryAt);
        hostLink.finish?.(code, reason, retryAt);
      },
      signal: (data: string) => queueMicrotask(() => hostLink.signaled?.(data)),
      forward: (packet: Uint8Array) => {
        relayFrames++;
        queueMicrotask(() => hostLink.receive?.(packet.slice()));
      },
      useRelay: (want: boolean) => queueMicrotask(() => deviceLink.relayed?.(want)),
    } as Parameters<typeof encryptedChannel>[1];

    const hostLink = {
      id: 9,
      nonce: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
      route: routeId,
      alive: () => alive,
      stop: (code?: number, reason?: string, retryAt?: number) => {
        alive = false;
        hostLink.finish?.(code, reason, retryAt);
        deviceLink.finish?.(code, reason, retryAt);
      },
      signal: (data: string) => queueMicrotask(() => deviceLink.signaled?.(data)),
      forward: (packet: Uint8Array) => {
        relayFrames++;
        queueMicrotask(() => deviceLink.receive?.(packet.slice()));
      },
      useRelay: (want: boolean) => queueMicrotask(() => hostLink.relayed?.(want)),
    } as Parameters<typeof encryptedChannel>[1];

    const devicePaths: Array<string> = [];
    const device = encryptedChannel({ ...baseRoute, side: "device" }, deviceLink, {
      Peer: FakePeer,
      onpath: (path) => devicePaths.push(path),
    });
    const host = encryptedChannel({ ...baseRoute, side: "host" }, hostLink, {
      Peer: FakePeer,
    });

    const receivedAtHost: Array<unknown> = [];
    host.onmessage = (msg) => receivedAtHost.push(msg);

    deviceLink.connected?.(hostLink.nonce);
    hostLink.connected?.(deviceLink.nonce);

    await vi.waitFor(() => expect(device.path).toBe("direct"));
    expect(configs[0]).toEqual({
      iceServers: [{ urls: "stun:ai.nos.re:3478" }],
      iceUseDefaultStunServer: false,
    });

    const relayBeforeDirectSend = relayFrames;
    await device.send({ id: 1, text: "over-direct" });
    await vi.waitFor(() => expect(receivedAtHost).toEqual([{ id: 1, text: "over-direct" }]));
    expect(directFrames).toBeGreaterThan(0);
    expect(relayFrames).toBe(relayBeforeDirectSend);

    // Dropping direct (e.g. background or Wi-Fi -> cellular) falls back to relay without losing messages.
    device.relayOnly(true);
    await vi.waitFor(() => expect(device.path).toBe("relay"));
    const directBeforeRelaySend = directFrames;
    await device.send({ id: 2, text: "over-relay" });
    await vi.waitFor(() =>
      expect(receivedAtHost).toEqual([
        { id: 1, text: "over-direct" },
        { id: 2, text: "over-relay" },
      ]),
    );
    expect(directFrames).toBe(directBeforeRelaySend);
    expect(relayFrames).toBeGreaterThan(relayBeforeDirectSend);

    // Re-enabling direct upgrades the same channel back to direct.
    device.relayOnly(false);
    await vi.waitFor(() => expect(device.path).toBe("direct"));
    expect(devicePaths).toEqual(["relay", "direct", "relay", "direct"]);

    device.close();
  });
});
