import { describe, expect, it, vi } from "vite-plus/test";

import {
  createNostrekaConnectSession,
  type ConnectClientLike,
  type PersistedMobileProfileRecord,
} from "./connectSession";
import { LocalNetworkDeniedError } from "./connect/direct-tcp.mjs";
import type {
  DirectAddress,
  DirectOpenResult,
  DirectTcpTransport,
} from "./connect/direct-tcp.d.mts";
import { encode } from "./connect/transport.mjs";
import type { ConnectRouteRecord } from "./connect/transport.d.mts";
import { createNostrekaHostRouter } from "./hostRouter";
import { StorageRoutes } from "./storageRoutes";

function fakeRoute(service: "host" | "tet" | "storage", host = "host-alpha"): ConnectRouteRecord {
  return {
    id: encode(crypto.getRandomValues(new Uint8Array(32))),
    host,
    device: "device-phone",
    service,
    side: "device",
    mode: "offline",
    origin: "https://connect.nos.re",
    secret: encode(crypto.getRandomValues(new Uint8Array(32))),
    token: encode(crypto.getRandomValues(new Uint8Array(24))),
  };
}

async function makeFakeDirectOpenResult(
  kind: "lan" | "tailnet",
  addresses: ReadonlyArray<DirectAddress> = [],
): Promise<{
  readonly result: DirectOpenResult;
  readonly transport: DirectTcpTransport & { triggerClose(): void };
}> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  let open = true;
  let onpacket: ((p: Uint8Array) => void) | null = null;
  let onclose: (() => void) | null = null;
  const transport: DirectTcpTransport & { triggerClose(): void } = {
    kind,
    get open() {
      return open;
    },
    set onpacket(fn) {
      onpacket = fn;
    },
    get onpacket() {
      return onpacket;
    },
    set onclose(fn) {
      onclose = fn;
    },
    get onclose() {
      return onclose;
    },
    send() {
      return open;
    },
    close() {
      if (!open) return;
      open = false;
      onclose?.();
    },
    triggerClose() {
      if (!open) return;
      open = false;
      onclose?.();
    },
  };
  return {
    transport,
    result: {
      encrypt: key,
      decrypt: key,
      attachToken: "attach-token-1",
      peerHello: { hello: "host", window: 32, bulk: true, addresses },
      addresses,
      transport,
    },
  };
}

function makeStoredRecord(
  hostRoute: ConnectRouteRecord,
  tetRoute: ConnectRouteRecord,
  storageRoute: ConnectRouteRecord,
  learned: ReadonlyArray<DirectAddress>,
): PersistedMobileProfileRecord {
  return {
    profile: {
      credentials: {
        origin: "https://connect.nos.re",
        publicKey: "pub",
        privateKey: "priv",
        name: "Phone",
        access: "acc",
        mobile: true,
      },
      hosts: [
        {
          id: hostRoute.host,
          name: "Draugr",
          services: ["host", "tet", "storage"],
        },
      ],
      pairingId: "pair-1",
    },
    hostHints: {
      [hostRoute.host]: { environmentId: "env-draugr", name: "Draugr" },
    },
    directGrants: [hostRoute, tetRoute, storageRoute],
    directHosts: {
      [hostRoute.host]: { learned },
    },
  };
}

describe("NostrekaConnectSession direct LAN/tailnet without Connect", () => {
  it("opens host, tet, and storage over LAN on cold start when Connect is offline, and reconnects after background return", async () => {
    const hostRoute = fakeRoute("host");
    const tetRoute = fakeRoute("tet", hostRoute.host);
    const storageRoute = fakeRoute("storage", hostRoute.host);
    const lanAddr: DirectAddress = { host: "192.168.1.50", port: 4242, kind: "lan" };
    let stored: PersistedMobileProfileRecord | null = makeStoredRecord(
      hostRoute,
      tetRoute,
      storageRoute,
      [lanAddr],
    );

    const router = createNostrekaHostRouter();
    const storage = new StorageRoutes();
    const dialed: Array<{
      readonly service: string;
      readonly host: string;
      readonly port: number;
    }> = [];
    const transports: Array<DirectTcpTransport & { triggerClose(): void }> = [];

    const session = createNostrekaConnectSession({
      router,
      storage,
      autoReconnect: false,
      sentinelStore: { exists: async () => true, write: async () => {} },
      profileStore: {
        load: async () => stored,
        save: async (rec) => {
          stored = rec;
        },
        delete: async () => {
          stored = null;
        },
      },
      ownerBlockStore: { load: async () => [], save: async () => {} },
      connectFactory: {
        begin: async () => {
          throw new Error("Offline.");
        },
        restore: async () =>
          ({
            resumeMobile: async () => {
              throw new Error("Connect unreachable.");
            },
            lock: () => {},
          }) as unknown as ConnectClientLike,
      },
      dialDirectOpenFn: async (addr, route) => {
        dialed.push({ service: route.service, host: addr.host, port: addr.port });
        const fake = await makeFakeDirectOpenResult(addr.kind, [lanAddr]);
        transports.push(fake.transport);
        return fake.result;
      },
    });

    const init = await session.initialize();
    expect(init.phase).toBe("offline");
    expect(session.getSnapshot()).toMatchObject({
      phase: "offline",
      authorizedHosts: [{ hostId: hostRoute.host, environmentId: "env-draugr", online: true }],
      tetGrant: { hostId: hostRoute.host, online: true },
    });
    expect(session.getRegistrations()).toHaveLength(1);
    expect(dialed.some((d) => d.service === "host" && d.host === "192.168.1.50")).toBe(true);

    await vi.waitFor(() => expect(session.getSnapshot().authorizedHosts[0]?.path).toBe("lan"));

    // Storage also dials directly without Connect.
    void storage.use("storage-host-id", async () => "ok").catch(() => {});
    await vi.waitFor(() => expect(dialed.some((d) => d.service === "storage")).toBe(true));

    // Drop the LAN transport while backgrounded, then return to foreground without Connect.
    session.setForeground(false);
    transports[0]?.triggerClose();
    await vi.waitFor(() => expect(session.getSnapshot().authorizedHosts[0]?.path).toBeNull());
    // Flush microtasks so hostRouter's in-flight opening rejection clears slot.opening before wake.
    for (let i = 0; i < 4; i++) await Promise.resolve();
    const dialsBeforeWake = dialed.filter((d) => d.service === "host").length;
    session.setForeground(true);
    await session.handleAppForeground();
    await vi.waitFor(() =>
      expect(dialed.filter((d) => d.service === "host").length).toBeGreaterThan(dialsBeforeWake),
    );
  });

  it("records iOS LocalNetworkDeniedError, falls back to tailnet, and clears when LAN succeeds", async () => {
    const hostRoute = fakeRoute("host");
    const tetRoute = fakeRoute("tet", hostRoute.host);
    const storageRoute = fakeRoute("storage", hostRoute.host);
    const lanAddr: DirectAddress = { host: "192.168.1.50", port: 4242, kind: "lan" };
    const tailnetAddr: DirectAddress = { host: "100.80.1.2", port: 4242, kind: "tailnet" };
    let stored: PersistedMobileProfileRecord | null = makeStoredRecord(
      hostRoute,
      tetRoute,
      storageRoute,
      [lanAddr, tailnetAddr],
    );

    let denyLan = true;
    const dialedKinds: Array<string> = [];
    const router = createNostrekaHostRouter();

    const session = createNostrekaConnectSession({
      router,
      storage: new StorageRoutes(),
      autoReconnect: false,
      sentinelStore: { exists: async () => true, write: async () => {} },
      profileStore: {
        load: async () => stored,
        save: async (rec) => {
          stored = rec;
        },
        delete: async () => {
          stored = null;
        },
      },
      ownerBlockStore: { load: async () => [], save: async () => {} },
      connectFactory: {
        begin: async () => {
          throw new Error("Offline.");
        },
        restore: async () =>
          ({
            resumeMobile: async () => {
              throw new Error("Connect unreachable.");
            },
            lock: () => {},
          }) as unknown as ConnectClientLike,
      },
      dialDirectOpenFn: async (addr) => {
        dialedKinds.push(addr.kind);
        if (addr.kind === "lan" && denyLan) {
          throw new LocalNetworkDeniedError();
        }
        return (await makeFakeDirectOpenResult(addr.kind, [lanAddr, tailnetAddr])).result;
      },
      dialDirectAttachFn: async (addr) => {
        if (addr.kind === "lan" && denyLan) {
          throw new LocalNetworkDeniedError();
        }
        const fake = await makeFakeDirectOpenResult(addr.kind, [lanAddr, tailnetAddr]);
        return { transport: fake.transport, addresses: [lanAddr, tailnetAddr] };
      },
    });

    await session.initialize();
    await vi.waitFor(() => {
      expect(dialedKinds).toContain("lan");
      expect(dialedKinds).toContain("tailnet");
      expect(session.getSnapshot().authorizedHosts[0]?.path).toBe("tailnet");
    });
    expect(session.getSnapshot().localNetworkDenied).toBe(true);

    // Once user grants Local Network permission in iOS Settings and returns to foreground,
    // upgrade to LAN succeeds and clears localNetworkDenied.
    denyLan = false;
    await session.handleAppForeground();
    await vi.waitFor(() => {
      expect(session.getSnapshot().localNetworkDenied).toBe(false);
      expect(session.getSnapshot().authorizedHosts[0]?.path).toBe("lan");
    });
  });

  it("supports per-host direct toggle and custom address validation", async () => {
    const hostRoute = fakeRoute("host");
    const tetRoute = fakeRoute("tet", hostRoute.host);
    const storageRoute = fakeRoute("storage", hostRoute.host);
    const lanAddr: DirectAddress = { host: "192.168.1.50", port: 4242, kind: "lan" };
    let stored: PersistedMobileProfileRecord | null = makeStoredRecord(
      hostRoute,
      tetRoute,
      storageRoute,
      [lanAddr],
    );

    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      storage: new StorageRoutes(),
      autoReconnect: false,
      sentinelStore: { exists: async () => true, write: async () => {} },
      profileStore: {
        load: async () => stored,
        save: async (rec) => {
          stored = rec;
        },
        delete: async () => {
          stored = null;
        },
      },
      ownerBlockStore: { load: async () => [], save: async () => {} },
      connectFactory: {
        begin: async () => {
          throw new Error("Offline.");
        },
        restore: async () =>
          ({
            resumeMobile: async () => {
              throw new Error("Connect unreachable.");
            },
            lock: () => {},
          }) as unknown as ConnectClientLike,
      },
      dialDirectOpenFn: async (addr) => (await makeFakeDirectOpenResult(addr.kind)).result,
    });

    await session.initialize();
    expect(session.getDirectHostConfig(hostRoute.host).enabled).toBe(true);

    expect(await session.setDirectHostCustomAddress(hostRoute.host, "not-valid")).toBe(false);
    expect(await session.setDirectHostCustomAddress(hostRoute.host, "10.0.0.9:4242")).toBe(true);
    expect(session.getDirectHostConfig(hostRoute.host).custom).toBe("10.0.0.9:4242");

    await session.setDirectHostEnabled(hostRoute.host, false);
    expect(session.getDirectHostConfig(hostRoute.host).enabled).toBe(false);
    expect(session.getSnapshot().authorizedHosts[0]?.online).toBe(false);
  });

  it("keeps a live LAN channel when Connect returns with new stun, then falls back to Connect if LAN drops", async () => {
    const hostRoute = fakeRoute("host");
    const tetRoute = fakeRoute("tet", hostRoute.host);
    const storageRoute = fakeRoute("storage", hostRoute.host);
    const lanAddr: DirectAddress = { host: "192.168.1.50", port: 4242, kind: "lan" };
    let stored: PersistedMobileProfileRecord | null = makeStoredRecord(
      hostRoute,
      tetRoute,
      storageRoute,
      [lanAddr],
    );

    let connectOnline = false;
    let lanReachable = true;
    const transports: Array<DirectTcpTransport & { triggerClose(): void }> = [];
    let connectRouteCalls = 0;
    const router = createNostrekaHostRouter();

    const liveHostRoute = {
      ...hostRoute,
      mode: "control" as const,
      stun: "stun:new.nos.re:3478",
      online: true,
    };
    const fakeStatus = {
      status: "connected",
      fleet: 1,
      wire: 2,
      instance: "test",
      salt: "test",
    };

    const session = createNostrekaConnectSession({
      router,
      storage: new StorageRoutes(),
      autoReconnect: false,
      sentinelStore: { exists: async () => true, write: async () => {} },
      profileStore: {
        load: async () => stored,
        save: async (rec) => {
          stored = rec;
        },
        delete: async () => {
          stored = null;
        },
      },
      ownerBlockStore: { load: async () => [], save: async () => {} },
      connectFactory: {
        begin: async () => {
          throw new Error("Offline.");
        },
        restore: async () =>
          ({
            id: "device-phone",
            name: "Phone",
            origin: "https://connect.nos.re",
            unlocked: true,
            authorized: true,
            resumeMobile: async () => {
              if (!connectOnline) throw new Error("Connect unreachable.");
              return fakeStatus;
            },
            routes: async () => [liveHostRoute],
            attach: async () => ({
              wire: 2,
              ticket: "ticket",
              relay: "wss://connect.nos.re",
            }),
            mobileProfile: () => stored!.profile,
            credentials: () => stored!.profile.credentials,
            lock: () => {},
          }) as unknown as ConnectClientLike,
      },
      attachControlFn: async () => ({
        active: true,
        waiting: 0,
        version: 1,
        open: () => {
          throw new Error("Unused.");
        },
        close: () => {},
        hint: () => {},
        probe: () => {},
        subscribe: () => () => {},
      }),
      connectRouteFn: (_route, options) => {
        connectRouteCalls++;
        let active = true;
        const ch = {
          get active() {
            return active;
          },
          binary: false,
          expires: 0,
          path: "relay" as const,
          independent: false,
          attachToken: null,
          onmessage: null,
          onbinary: null,
          onclose: null,
          relayOnly: () => {},
          send: async () => {},
          sendBinary: async () => {},
          close: () => {
            if (!active) return;
            active = false;
            options?.onclose?.(1000, "closed");
          },
        };
        queueMicrotask(() => {
          options?.onopen?.(ch);
          options?.onpath?.("relay");
        });
        return ch;
      },
      dialDirectOpenFn: async (addr) => {
        if (!lanReachable) throw new Error("LAN unreachable.");
        const fake = await makeFakeDirectOpenResult(addr.kind, [lanAddr]);
        transports.push(fake.transport);
        return fake.result;
      },
    });

    await session.initialize();
    await vi.waitFor(() => expect(session.getSnapshot().authorizedHosts[0]?.path).toBe("lan"));
    expect(transports).toHaveLength(1);
    expect(transports[0]?.open).toBe(true);

    // Connect comes back with a new STUN URL while the LAN channel is open.
    connectOnline = true;
    await session.reconnect();
    expect(session.getSnapshot().phase).toBe("connected");
    // Live LAN channel must not have been torn down.
    expect(transports[0]?.open).toBe(true);
    expect(session.getSnapshot().authorizedHosts[0]?.path).toBe("lan");

    // Leave home: LAN drops and is no longer reachable. Re-open must fall back to Connect.
    lanReachable = false;
    transports[0]?.triggerClose();
    await vi.waitFor(() => expect(session.getSnapshot().authorizedHosts[0]?.path).toBeNull());
    for (let i = 0; i < 4; i++) await Promise.resolve();

    void session.retryHost(hostRoute.host).catch(() => {});
    await vi.waitFor(() => expect(connectRouteCalls).toBeGreaterThan(0));
    await vi.waitFor(() => expect(session.getSnapshot().authorizedHosts[0]?.path).toBe("relay"));
  });

  it("races Connect against hanging direct dials when Connect is online", async () => {
    const hostRoute = fakeRoute("host");
    const tetRoute = fakeRoute("tet", hostRoute.host);
    const storageRoute = fakeRoute("storage", hostRoute.host);
    const lanAddr: DirectAddress = { host: "192.168.1.50", port: 4242, kind: "lan" };
    const tailnetAddr: DirectAddress = { host: "100.80.1.2", port: 4242, kind: "tailnet" };
    let stored: PersistedMobileProfileRecord | null = makeStoredRecord(
      hostRoute,
      tetRoute,
      storageRoute,
      [lanAddr, tailnetAddr],
    );

    const abortedDials: Array<string> = [];
    const liveHostRoute = { ...hostRoute, mode: "control" as const, online: true };
    const fakeStatus = {
      status: "connected",
      fleet: 1,
      wire: 2,
      instance: "test",
      salt: "test",
    };
    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      storage: new StorageRoutes(),
      autoReconnect: false,
      sentinelStore: { exists: async () => true, write: async () => {} },
      profileStore: {
        load: async () => stored,
        save: async (rec) => {
          stored = rec;
        },
        delete: async () => {
          stored = null;
        },
      },
      ownerBlockStore: { load: async () => [], save: async () => {} },
      connectFactory: {
        begin: async () => {
          throw new Error("Offline.");
        },
        restore: async () =>
          ({
            id: "device-phone",
            name: "Phone",
            origin: "https://connect.nos.re",
            unlocked: true,
            authorized: true,
            resumeMobile: async () => fakeStatus,
            routes: async () => [liveHostRoute],
            attach: async () => ({
              wire: 2,
              ticket: "ticket",
              relay: "wss://connect.nos.re",
            }),
            mobileProfile: () => stored!.profile,
            credentials: () => stored!.profile.credentials,
            lock: () => {},
          }) as unknown as ConnectClientLike,
      },
      attachControlFn: async () => ({
        active: true,
        waiting: 0,
        version: 1,
        open: () => {
          throw new Error("Unused.");
        },
        close: () => {},
        hint: () => {},
        probe: () => {},
        subscribe: () => () => {},
      }),
      connectRouteFn: (_route, options) => {
        let active = true;
        const ch = {
          get active() {
            return active;
          },
          binary: false,
          expires: 0,
          path: "relay" as const,
          independent: false,
          attachToken: null,
          onmessage: null,
          onbinary: null,
          onclose: null,
          relayOnly: () => {},
          send: async () => {},
          sendBinary: async () => {},
          close: () => {
            if (!active) return;
            active = false;
            options?.onclose?.(1000, "closed");
          },
        };
        queueMicrotask(() => {
          options?.onopen?.(ch);
          options?.onpath?.("relay");
        });
        return ch;
      },
      dialDirectOpenFn: (addr, _route, _hello, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => {
              abortedDials.push(addr.host);
              reject(new Error("Aborted."));
            },
            { once: true },
          );
        }),
    });

    await session.initialize();
    await vi.waitFor(() => expect(session.getSnapshot().authorizedHosts[0]?.path).toBe("relay"));
    expect([...new Set(abortedDials)].sort()).toEqual(["100.80.1.2", "192.168.1.50"]);
  });
});
