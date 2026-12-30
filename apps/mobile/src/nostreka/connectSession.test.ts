import { AcpRegistryAcceptUrlAuthResult, ProviderInstanceId } from "@t3tools/contracts";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { describe, expect, vi } from "vite-plus/test";

import type { PlatformConnectionRegistration } from "@t3tools/client-runtime/connection";

import { BrowserTabs } from "./browserTabs";
import type { AttachControlOptions, ConnectAttachInfo } from "./connect/control.d.mts";
import {
  Connect,
  type ConnectMobileProfile,
  type ConnectStatusResponse,
  type OfflineFleet,
} from "./connect/NostrekaConnect.mjs";
import type { ExportedPhoneKey, PassphraseChange } from "./connect/NostrekaConnect.d.mts";
import { decode as decodeBase64Url, encode as encodeBase64Url } from "./connect/transport.mjs";
import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectControlLike,
  ConnectRouteRecord,
} from "./connect/transport.d.mts";
import {
  createNostrekaConnectSession,
  type ConnectClientLike,
  type InstallSentinelStore,
  type NostrekaConnectSession,
  type PersistedMobileProfileRecord,
  type SecureProfileStore,
} from "./connectSession";
import { ComputerManagement } from "./computerManagement";
import {
  createProviderAccount,
  followRegistrySignIn,
  pollProviderProgress,
  providerForAuth,
  registryLinkState,
} from "./providerAccounts";
import { createNativeSubtleCrypto, type NativeCryptoBackend } from "./crypto";
import type { OwnerBlockStore, PendingOwnerBlock } from "./ownerBlocks";
import { PushRegistration } from "./pushRegistration";
import { createNostrekaHostRouter } from "./hostRouter";
import { StorageRoutes } from "./storageRoutes";

function makeMemoryProfileStore(initial: PersistedMobileProfileRecord | null = null) {
  let value = initial;
  const saves: Array<PersistedMobileProfileRecord> = [];
  let deletes = 0;
  const store: SecureProfileStore = {
    async load() {
      return value;
    },
    async save(record) {
      value = structuredClone(record);
      saves.push(structuredClone(record));
    },
    async delete() {
      deletes++;
      value = null;
    },
  };
  return {
    store,
    get current() {
      return value;
    },
    get deleteCount() {
      return deletes;
    },
    saves,
  };
}

function makeMemorySentinelStore(initialPresent: boolean) {
  let present = initialPresent;
  const store: InstallSentinelStore = {
    async exists() {
      return present;
    },
    async write() {
      present = true;
    },
  };
  return {
    store,
    get present() {
      return present;
    },
  };
}

function sampleMobileProfile(): ConnectMobileProfile {
  return {
    credentials: {
      origin: "https://connect.nos.re",
      publicKey: encodeBase64Url(crypto.getRandomValues(new Uint8Array(65))),
      privateKey: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
      name: "Kacper iPhone",
      access: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
      instance: "inst-1",
      salt: "https://connect.nos.re",
      pinnedOrigin: "https://connect.nos.re",
      owner: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
      sealed: true,
      mobile: true,
    },
    hosts: [{ id: "host-draugr", name: "Draugr", services: ["host", "tet"] }],
  };
}

function sampleRoute(overrides: Partial<ConnectRouteRecord> = {}): ConnectRouteRecord {
  return {
    id: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
    host: "host-draugr",
    device: "mobile-1",
    service: "host",
    side: "device",
    mode: "control",
    origin: "https://connect.nos.re",
    secret: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
    token: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
    ...overrides,
  };
}

function makeFakeHelloChannel(helloReply: Record<string, unknown>): ConnectChannelLike {
  let active = true;
  const channel: ConnectChannelLike = {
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
      if (!active) return;
      active = false;
      channel.onclose?.();
    },
    relayOnly() {},
    async send(message) {
      const msg = message as {
        readonly id?: number;
        readonly hello?: boolean;
        readonly action?: string;
      };
      if ((msg.hello === true || msg.action === "hello") && typeof msg.id === "number") {
        queueMicrotask(() => channel.onmessage?.({ id: msg.id, ...helloReply }));
      }
    },
    async sendBinary() {},
  };
  return channel;
}

async function startApproval(store: SecureProfileStore) {
  const profile = sampleMobileProfile();
  const status = {
    status: "connected",
    fleet: 1,
    wire: 2,
    instance: "test",
    salt: "test",
  } as const;
  let mobile = false;
  const client = {
    signIn: { id: "phone", url: "https://connect.example.org/sign-in", phrase: "test" },
    id: "phone",
    name: "Phone",
    origin: "https://connect.example.org",
    unlocked: true,
    resumeMobile: vi.fn(),
    leaveTab: vi.fn(async () => {}),
    status: vi.fn(async () => status),
    unlockFleet: async () => ({
      hosts: profile.hosts,
      unlistedHosts: [],
      devices: {},
      owner: "owner",
      recipient: "phone",
      syncAvailable: false,
    }),
    credentials: () => ({ ...profile.credentials, mobile }),
    authorized: false,
    managementProof: vi.fn(),
    confirmMobile: vi.fn(),
    mobilePeer: vi.fn(),
    changeMobilePeer: vi.fn(),
    allowFleet: vi.fn(async () => {
      mobile = true;
      return client.status();
    }),
    mobileProfile: () => profile,
    attach: vi.fn(async () => ({ wire: 2, ticket: "ticket", relay: "wss://connect.example.org" })),
    routes: async () => [],
    lock: vi.fn(),
    cancel: async () => {},
  };
  const session = createNostrekaConnectSession({
    router: createNostrekaHostRouter(),
    profileStore: store,
    sentinelStore: makeMemorySentinelStore(true).store,
    connectFactory: { begin: async () => client, restore: vi.fn() },
    attachControlFn: async () => ({
      active: true,
      version: 1,
      open: vi.fn(),
      close: vi.fn(),
      hint: vi.fn(),
      probe: vi.fn(),
      subscribe: vi.fn(),
    }),
  });
  await session.initialize();
  await session.beginPairing({ serverUrl: "https://connect.example.org", deviceName: "Phone" });
  await session.checkSignInStatus();
  await session.unlockFleet("test");
  return { session, client };
}

async function mobileFleet() {
  const origin = "https://connect.example.org";
  const identity = async (name: string, owner?: string) => {
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    return Connect.restore(
      {
        origin,
        name,
        salt: origin,
        pinnedOrigin: origin,
        instance: "test",
        publicKey: encodeBase64Url(
          new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
        ),
        privateKey: encodeBase64Url(
          new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)),
        ),
        access: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
        ...(owner && { owner, mobile: true, sealed: true }),
      },
      { originalOwner: !owner },
    );
  };
  const owner = await identity("Owner");
  const phone = await identity("Phone", owner.id);
  const computers = await Promise.all([identity("First"), identity("Second")]);
  const hosts = computers.map(({ id, name }) => ({ id, name, services: ["host" as const] }));
  const devices = [owner, phone, ...computers].map((c) => ({
    blocked: false,
    pending: false,
    id: c.id,
    publicKey: c.credentials().publicKey,
    approvedBy: owner.id,
    manager: c === owner,
    sidebar: false,
    session: c === phone,
    operator: computers.includes(c),
    services: ["host"],
  }));
  const routes: Record<string, unknown>[] = [];
  const contactOnly: string[] = [];
  const faults = { offline: false, revoke: false, loseWriteReply: false };
  // What a phone gets from a Connect with signed blocks: its own row and a word about the owner's key.
  const connect = {
    ownerVaulted: false,
    blockStatus: 204,
    vault: "",
    vaultHash: "",
    vaultReads: 0,
  };
  const blocks: Array<{ readonly body: unknown; readonly authorization: string | null }> = [];
  let writes = 0;
  let box: string | undefined;
  const relay = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (faults.offline) throw new Error("Offline");
    const body = JSON.parse(String(init?.body)) as Record<string, string>;
    switch (String(url)) {
      case `${origin}/v1/vault`:
        if (body.box) writes++;
        else connect.vaultReads++;
        box = body.box ?? box;
        if (body.box && faults.loseWriteReply) throw new Error("Lost vault reply");
        return Response.json({ box: body.box ? box : connect.vault || box });
      case `${origin}/v1/owner-block`:
        blocks.push({ body, authorization: new Headers(init?.headers).get("Authorization") });
        return new Response(null, { status: connect.blockStatus });
      case `${origin}/v1/revoke`: {
        if (faults.revoke) return new Response(null, { status: 503 });
        const index = routes.findIndex((r) => r.id === body.id);
        if (index < 0) return new Response(null, { status: 404 });
        routes.splice(index, 1);
        return new Response(null, { status: 204 });
      }
      case `${origin}/v1/grant`:
        routes.push({
          ...body,
          box: body.deviceBox,
          issuer: owner.id,
          sender: owner.credentials().publicKey,
          mode: "control",
        });
        return new Response(null, { status: 204 });
      case `${origin}/v1/status`: {
        const manager =
          new Headers(init?.headers).get("Authorization") ===
          `Bearer ${owner.credentials().access}`;
        const narrow = connect.ownerVaulted && !manager;
        return Response.json({
          status: "connected",
          fleet: 1,
          wire: 2,
          peer: 1,
          sessionManage: 1,
          instance: "test",
          salt: origin,
          manager,
          ...(narrow && { ownerVaulted: true }),
          ...(connect.vaultHash && { vaultHash: connect.vaultHash }),
          devices: narrow ? devices.filter((device) => device.id === phone.id) : devices,
          contactOnly,
          routes: routes.filter(
            (r) =>
              Number(body.contactOnly) !== 1 ||
              r.service !== "manage" ||
              !contactOnly.some((id) => id === r.host),
          ),
        });
      }
      default:
        throw new Error("Unexpected relay request");
    }
  });
  const phrase = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const signal = new AbortController().signal;
  await owner.createFleetVault(phrase, hosts, {
    [phone.id]: { name: phone.name, kind: "mobile" },
  });
  return {
    phone,
    owner,
    hosts,
    routes,
    devices,
    contactOnly,
    faults,
    connect,
    blocks,
    signal,
    phrase,
    get writes() {
      return writes;
    },
    [Symbol.dispose]() {
      relay.mockRestore();
      phone.lock();
      owner.lock();
    },
  };
}

it("resumes only the saved computers after a refresh granted routes before saving its pins", async () => {
  using lab = await mobileFleet();
  const { phone, hosts, routes, signal, phrase } = lab;
  const saved = { credentials: phone.credentials(), hosts: hosts.slice(0, 1) };
  await phone.resumeMobile(saved.hosts);
  await phone.confirmMobile(phrase, signal);
  phone.lock();
  const resumed = await Connect.restore(saved.credentials);
  const status = await resumed.resumeMobile(saved.hosts);
  const before = await resumed.routes(status);
  expect(before.map((r) => [r.host, r.service])).toEqual([[hosts[0]!.id, "host"]]);
  const swapped = routes.map((route) =>
    route.host === hosts[1]!.id && route.service === "host"
      ? { ...route, box: routes[0]!.box }
      : route,
  );
  await expect(resumed.routes({ ...status, routes: swapped })).rejects.toThrow();
  const after = await resumed.routes(await resumed.confirmMobile(phrase, signal));
  expect(after.filter((r) => r.service === "manage").map((r) => r.host)).toEqual(
    hosts.map((h) => h.id),
  );
  // The saved management pin of a computer that became contact-only must not end the session.
  const paired = resumed.mobileProfile();
  resumed.lock();
  lab.contactOnly.push(hosts[0]!.id);
  const narrowed = await Connect.restore(paired.credentials);
  const kept = await narrowed.routes(await narrowed.resumeMobile(paired.hosts));
  expect(kept.filter((r) => r.service === "host").map((r) => r.host)).toEqual(
    hosts.map((h) => h.id),
  );
  expect(kept.filter((r) => r.service === "manage").map((r) => r.host)).toEqual([hosts[1]!.id]);
  await narrowed.confirmMobile(phrase, signal);
  expect(narrowed.mobileProfile().hosts.map((h) => [h.services, !!h.manage])).toEqual([
    [["host"], false],
    [["host"], true],
  ]);
  narrowed.lock();
});

it("asks for the passphrase while a computer offers what this phone was never granted", async () => {
  using lab = await mobileFleet();
  const { phone, hosts, routes, signal, phrase } = lab;
  await phone.resumeMobile(hosts);
  await phone.confirmMobile(phrase, signal);
  const saved = phone.mobileProfile();
  const resumed = await Connect.restore(saved.credentials);
  expect(resumed.phraseNeeds(await resumed.resumeMobile(saved.hosts))).toEqual([]);
  routes.splice(
    routes.findIndex((route) => route.host === hosts[0]!.id && route.service === "host"),
    1,
  );
  expect(resumed.phraseNeeds(await resumed.resumeMobile(saved.hosts))).toEqual(["access"]);
  expect(resumed.phraseNeeds(await resumed.confirmMobile(phrase, signal))).toEqual([]);
  resumed.lock();
});

it("signs a block from the saved vault without Connect, but only with the passphrase and the owner's separate key", async () => {
  using lab = await mobileFleet();
  const { phone, owner, hosts, signal, phrase, faults, connect, blocks } = lab;
  const copies = () => {
    const { offlineVault, pendingVault } = phone.credentials();
    return { verified: offlineVault, candidate: pendingVault };
  };
  await phone.resumeMobile(hosts);
  await phone.refreshOfflineVault();
  expect(copies()).toEqual({});
  connect.ownerVaulted = true;
  await phone.status();
  await phone.refreshOfflineVault();
  const first = copies().candidate!;
  expect(copies()).toEqual({ candidate: first });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(first));
  connect.vaultHash = encodeBase64Url(new Uint8Array(digest));
  await phone.status();
  const reads = connect.vaultReads;
  await phone.refreshOfflineVault();
  expect(connect.vaultReads).toBe(reads);
  // The manager's list names the owner's own row, which decides.
  Object.assign(lab.devices[0]!, { vaulted: true });
  await phone.changeMobilePeer(hosts[0]!.id, phrase, undefined, async () => true, signal);
  const latest = copies().verified!;
  expect(latest).not.toBe(first);
  expect(copies()).toEqual({ verified: latest });
  // Connect rolls back to a vault from before that change.
  connect.vault = first;
  connect.vaultHash = "";
  await phone.status();
  await phone.refreshOfflineVault();
  expect(copies()).toEqual({ verified: latest, candidate: first });

  faults.offline = true;
  const offline = await Connect.restore(phone.credentials());
  await expect(offline.openOfflineFleet("not the right passphrase")).rejects.toMatchObject({
    status: 403,
  });
  const { offlineVault: _, ...candidateOnly } = phone.credentials();
  const older = await Connect.restore(candidateOnly);
  await expect(older.openOfflineFleet(phrase)).rejects.toMatchObject({ code: "stale-fleet" });
  const shared = await Connect.restore({ ...phone.credentials(), separateOwner: false });
  await expect(shared.openOfflineFleet(phrase)).rejects.toMatchObject({ status: 403 });
  const newer = await Connect.restore({
    ...phone.credentials(),
    offlineVault: first,
    pendingVault: latest,
  });
  await newer.openOfflineFleet(phrase);
  expect(newer.credentials().offlineVault).toBe(latest);
  expect(newer.credentials().pendingVault).toBeUndefined();

  const fleet = await offline.openOfflineFleet(phrase);
  expect(offline.credentials().offlineVault).toBe(latest);
  expect(offline.credentials().pendingVault).toBeUndefined();
  const target = hosts[1]!.id;
  await expect(fleet.sign(owner.id)).rejects.toThrow();
  await expect(fleet.sign(phone.id)).rejects.toThrow();
  const block = await fleet.sign(target);
  const { publicKey, instance } = owner.credentials();
  expect(block).toMatchObject({ instance, owner: owner.id, target, publicKey });
  const verifier = await crypto.subtle.importKey(
    "raw",
    decodeBase64Url(publicKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const signed = `["nostreka/owner-block/1","${instance}","${owner.id}","${target}"]`;
  expect(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifier,
      decodeBase64Url(block.signature),
      new TextEncoder().encode(signed),
    ),
  ).toBe(true);

  faults.offline = false;
  await phone.forwardBlock(block);
  expect(blocks).toEqual([{ body: block, authorization: null }]);
  // An older Connect or a proxy gives this answer too.
  connect.blockStatus = 404;
  await expect(phone.forwardBlock(block)).rejects.toMatchObject({ status: 404 });
});

it("reads fresh phraseKind and adopts new vault keys on an already-open phone after passphrase change", async () => {
  using lab = await mobileFleet();
  const { phone, owner, hosts, signal, phrase } = lab;
  let ownerCreds = owner.credentials();
  const rekeyVault = async (nextPhrase: string, kind: "own" | "words") => {
    const rekeyer = await Connect.restore(
      { ...ownerCreds, sealed: false },
      { originalOwner: true },
    );
    try {
      await rekeyer.createFleetVault(
        nextPhrase,
        hosts,
        { [phone.id]: { name: phone.name, kind: "mobile" } },
        kind,
      );
      ownerCreds = rekeyer.credentials();
    } finally {
      rekeyer.lock();
    }
  };
  await phone.resumeMobile(hosts);
  await phone.confirmMobile(phrase, signal);
  expect(phone.canManageFleet).toBe(true);
  expect(await phone.phraseKind(signal)).toBe("own");

  // Rekey to suggested words on another computer.
  const words = "amber cedar frost maple river stone";
  await rekeyVault(words, "words");

  // Existing mobile routes still work before re-entering the passphrase.
  const status = await phone.status(signal);
  expect(status).not.toBeNull();
  const kept = await phone.routes(status!);
  expect(kept.filter((r) => r.service === "host").map((r) => r.host)).toEqual(
    hosts.map((h) => h.id),
  );
  // Stale in-memory key cannot refresh the rekeyed vault, and phraseKind reads /v1/vault fresh.
  await expect(phone.refreshFleet(signal)).rejects.toMatchObject({ status: 403 });
  expect(await phone.phraseKind(signal)).toBe("words");

  // confirmFleet opens with the new words and adopts the new vault keys.
  await phone.confirmFleet("  AMBER, cedar-frost\nmaple  river stone ", signal);
  const refreshed = await phone.refreshFleet(signal);
  expect(refreshed.hosts.map((h) => h.id)).toEqual(hosts.map((h) => h.id));

  // Rekey back to an own passphrase on another computer; phraseKind must reflect the switch.
  const ownNext = "my-custom-passphrase-after-words";
  await rekeyVault(ownNext, "own");
  expect(await phone.phraseKind(signal)).toBe("own");
  await expect(phone.confirmFleet(words, signal)).rejects.toMatchObject({ status: 403 });
  await phone.confirmFleet(ownNext, signal);
  await phone.setFleetDevice(hosts[0]!.id, { name: "Renamed on phone", kind: "host" });
  const verified = await owner.unlockFleet(ownNext);
  expect(verified.devices[hosts[0]!.id]?.name).toBe("Renamed on phone");
});

it("sets a new passphrase with the phone's key and keeps the new key only once Connect confirms the change", async () => {
  using lab = await mobileFleet();
  const { phone, owner, hosts, signal, phrase, faults } = lab;
  await phone.resumeMobile(hosts);
  const old = await phone.exportPhoneKey(phrase, signal);
  await phone.unlockFleetWithPhoneKey(old, signal);
  expect(phone.authorized).toBe(true);

  const words = "amber cedar frost maple river stone";
  const saved: Array<{ change: PassphraseChange; key: ExportedPhoneKey }> = [];
  const pending = (change: PassphraseChange, key: ExportedPhoneKey) => {
    saved.push({ change, key });
    // The write arrives, but neither its answer nor the check does.
    faults.offline = true;
  };
  expect(await phone.changeFleetPassphrase(words, words, "words", signal, { pending })).toBe(
    "unsure",
  );
  expect(phone.authorized).toBe(false);
  faults.offline = false;
  const { change, key } = saved[0]!;
  expect(await phone.checkFleetPassphraseChange(change, signal)).toBe("unchanged");
  await owner.unlockFleet(phrase);

  await phone.unlockFleetWithPhoneKey(old, signal);
  faults.loseWriteReply = true;
  const retry = vi.fn();
  expect(await phone.changeFleetPassphrase(words, words, "words", signal, { pending: retry })).toBe(
    "changed",
  );
  faults.loseWriteReply = false;
  await expect(phone.unlockFleetWithPhoneKey(old, signal)).rejects.toMatchObject({
    code: "passphrase-changed",
  });
  await expect(phone.unlockFleetWithPhoneKey(key, signal)).rejects.toMatchObject({
    code: "passphrase-changed",
  });
  await phone.unlockFleetWithPhoneKey(retry.mock.calls[0]![1], signal);
  await owner.unlockFleet(words);
});

it("checks a saved choice against the current vault and reviews stale intent before writing", async () => {
  using lab = await mobileFleet();
  const { phone, owner, hosts, signal, phrase, faults } = lab;
  const id = hosts[0]!.id;
  await phone.resumeMobile(hosts);
  expect(await phone.mobilePeer(id, signal)).toBeUndefined();
  await phone.confirmMobile(phrase, signal);
  expect((await phone.mobilePeer(id, signal))?.choice).toBeNull();
  faults.offline = true;
  expect(await phone.mobilePeer(id, signal)).toBeUndefined();
  faults.offline = false;
  const before = await owner.unlockFleet(phrase);
  const writes = lab.writes;
  await phone.changeMobilePeer(
    id,
    phrase,
    undefined,
    async (choice) => {
      expect(choice).toBeNull();
      return false;
    },
    signal,
  );
  const saved = phone.mobileProfile();
  const after = await owner.unlockFleet(phrase);
  expect(after).toEqual({
    ...before,
    hosts: [{ ...before.hosts[0], roles: { peer: false } }, before.hosts[1]],
  });
  expect(phone.authorized).toBe(true);
  const toggle = { seen: false, enabled: true };
  await expect(phone.changeMobilePeer(id, "wrong", toggle, vi.fn(), signal)).rejects.toMatchObject({
    status: 403,
  });
  expect(lab.writes).toBe(writes + 1);
  await phone.changeMobilePeer(
    id,
    phrase,
    toggle,
    async () => {
      throw new Error("Unexpected review");
    },
    signal,
  );
  phone.lock();
  await phone.resumeMobile(saved.hosts);
  expect(await phone.mobilePeer(id, signal)).toBeUndefined();
  const review = vi.fn(async () => undefined);
  await phone.changeMobilePeer(id, phrase, toggle, review, signal);
  expect(review).toHaveBeenCalledWith(true, false);
  expect(lab.writes).toBe(writes + 2);
  expect((await phone.mobilePeer(id, signal))?.choice).toBe(true);
  expect(phone.authorized).toBe(false);
  expect(() => phone.unlockFleet(phrase)).toThrow();
});

it("retries a failed peer withdrawal in both directions with a new passphrase check", async () => {
  using lab = await mobileFleet();
  const { phone, hosts, signal, phrase, faults, routes } = lab;
  const id = hosts[0]!.id;
  await phone.resumeMobile(hosts);
  for (const host of hosts)
    await phone.changeMobilePeer(host.id, phrase, undefined, async () => true, signal);
  expect(routes.map((r) => [r.host, r.device])).toEqual([
    [hosts[1]!.id, id],
    [id, hosts[1]!.id],
  ]);
  faults.revoke = true;
  await expect(
    phone.changeMobilePeer(id, phrase, { seen: true, enabled: false }, vi.fn(), signal),
  ).rejects.toMatchObject({ code: "peer-retry" });
  const saved = phone.mobileProfile();
  phone.lock();
  await phone.resumeMobile(saved.hosts);
  expect(await phone.mobilePeer(id, signal)).toMatchObject({ choice: false, retry: true });
  const review = vi.fn(async () => undefined);
  await phone.changeMobilePeer(id, phrase, undefined, review, signal);
  expect(review).toHaveBeenCalledWith(false, true);
  expect(routes).toHaveLength(2);
  const retry = { seen: false, enabled: false };
  faults.revoke = false;
  await expect(phone.changeMobilePeer(id, "", retry, vi.fn(), signal)).rejects.toThrow();
  expect(routes).toHaveLength(2);
  await phone.changeMobilePeer(id, phrase, retry, vi.fn(), signal);
  expect(routes).toHaveLength(0);
  expect(lab.writes).toBe(4);
  expect(await phone.mobilePeer(id, signal)).toMatchObject({ choice: false, retry: false });
  expect(await phone.mobilePeer(hosts[1]!.id, signal)).toMatchObject({ choice: true, alone: true });
  expect(phone.authorized).toBe(false);
  const other = await Connect.restore(saved.credentials);
  try {
    await other.resumeMobile(saved.hosts);
    await other.changeMobilePeer(id, phrase, { seen: false, enabled: true }, vi.fn(), signal);
    phone.lock();
    await phone.resumeMobile(saved.hosts);
    expect(await phone.mobilePeer(id, signal)).toBeUndefined();
  } finally {
    other.lock();
  }
});

it("keeps retry visible while a withdrawal prevents one direction from linking again", async () => {
  using lab = await mobileFleet();
  const { phone, hosts, signal, phrase, routes } = lab;
  const id = hosts[0]!.id;
  const other = hosts[1]!.id;
  await phone.resumeMobile(hosts);
  await phone.changeMobilePeer(other, phrase, undefined, async () => true, signal);
  await phone.changeMobilePeer(id, phrase, undefined, async () => false, signal);
  routes.push({ service: "peer", host: other, device: id, pending: true });
  await phone.changeMobilePeer(id, phrase, { seen: false, enabled: true }, vi.fn(), signal);
  expect(routes).toHaveLength(2);
  expect(routes[1]).toMatchObject({ host: id, device: other });
  expect(await phone.mobilePeer(id, signal)).toMatchObject({ choice: true, retry: true });
  routes.shift();
  await phone.changeMobilePeer(id, phrase, { seen: true, enabled: true }, vi.fn(), signal);
  expect(routes).toHaveLength(2);
  expect(routes[1]).toMatchObject({ host: other, device: id });
  expect(await phone.mobilePeer(id, signal)).toMatchObject({ choice: true, retry: false });
  expect(lab.writes).toBe(4);
});

it("offers to finish both grants after losing the reply to a successful vault write", async () => {
  using lab = await mobileFleet();
  const { phone, hosts, signal, phrase, routes, faults } = lab;
  const id = hosts[0]!.id;
  await phone.resumeMobile(hosts);
  await phone.changeMobilePeer(hosts[1]!.id, phrase, undefined, async () => true, signal);
  faults.loseWriteReply = true;
  await expect(
    phone.changeMobilePeer(id, phrase, undefined, async () => true, signal),
  ).rejects.toThrow("Lost vault reply");
  expect(routes).toHaveLength(0);
  expect(await phone.mobilePeer(id, signal)).toBeUndefined();
  const review = vi.fn(async () => true);
  await phone.changeMobilePeer(id, phrase, undefined, review, signal);
  expect(review).toHaveBeenCalledWith(true, true);
  expect(routes).toHaveLength(2);
  expect(lab.writes).toBe(3);
  expect(await phone.mobilePeer(id, signal)).toMatchObject({ choice: true, retry: false });
});

it("rejects a host blocked during review, pending or no longer listed", async () => {
  using lab = await mobileFleet();
  const { phone, hosts, devices, phrase, signal } = lab;
  const id = hosts[0]!.id;
  const host = devices.find((d) => d.id === id)!;
  await phone.resumeMobile(hosts);
  await expect(
    phone.changeMobilePeer(
      id,
      phrase,
      undefined,
      async () => {
        host.blocked = true;
        return true;
      },
      signal,
    ),
  ).rejects.toMatchObject({ status: 409, code: "peer-blocked" });
  await phone.status();
  expect(await phone.mobilePeer(id, signal)).toMatchObject({ choice: "blocked", retry: false });
  host.blocked = false;
  host.pending = true;
  const review = vi.fn();
  await expect(phone.changeMobilePeer(id, phrase, undefined, review, signal)).rejects.toMatchObject(
    { status: 409 },
  );
  devices.splice(devices.indexOf(host), 1);
  await expect(phone.changeMobilePeer(id, phrase, undefined, review, signal)).rejects.toMatchObject(
    { status: 409 },
  );
  expect(review).not.toHaveBeenCalled();
  expect(lab.writes).toBe(1);
});

it("discards a pending choice on cancellation, lock and expiry even if the sheet answers later", async () => {
  using lab = await mobileFleet();
  const { phone, hosts, phrase } = lab;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    for (const exit of ["abort", "lock", "expiry"]) {
      await phone.resumeMobile(hosts);
      const request = new AbortController();
      const ready = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<boolean>();
      const operation = phone.changeMobilePeer(
        hosts[0]!.id,
        phrase,
        undefined,
        () => {
          ready.resolve();
          return answer.promise;
        },
        request.signal,
      );
      await ready.promise;
      if (exit === "lock") phone.lock();
      else if (exit === "abort") request.abort();
      else vi.advanceTimersByTime(120_000);
      await expect(operation).rejects.toThrow();
      answer.resolve(true);
      expect(phone.authorized).toBe(false);
      expect(lab.writes).toBe(1);
    }
  } finally {
    vi.useRealTimers();
  }
});

it("proves one channel only and keeps reads available after the fixed provider deadline", async () => {
  const channel = makeFakeHelloChannel({});
  const until = 30 * 60_000;
  const prove = vi.fn(async () => "proof");
  const sent: Array<{ method: string; proof?: string }> = [];
  channel.send = async (message) => {
    const { id, method, proof } = message as { id: number; method: string; proof?: string };
    sent.push({ method, proof });
    const methods = [
      "provider.auth.logout",
      "provider.auth.subscribe",
      "server.acceptAcpRegistryUrlAuth",
      "getHostSettings",
    ];
    channel.onmessage?.({
      id,
      value:
        method === "capabilities"
          ? { methods, ...(proof ? { criticalUntil: until } : { challenge: "nonce" }) }
          : true,
    });
  };
  const panel = new ComputerManagement(channel);
  const clock = vi.spyOn(Date, "now").mockReturnValue(0);
  try {
    await panel.start(prove);
    const provider = { instanceId: ProviderInstanceId.make("codex") };
    await panel.request("provider.auth.logout", provider);
    expect(prove).toHaveBeenCalledExactlyOnceWith("nonce");
    clock.mockReturnValue(until);
    await expect(panel.request("provider.auth.subscribe", provider)).rejects.toMatchObject({
      code: "passphrase",
    });
    await expect(
      panel.request("server.acceptAcpRegistryUrlAuth", {
        instanceId: ProviderInstanceId.make("acpRegistry_new"),
        elicitationId: "sign-in",
      }),
    ).rejects.toMatchObject({ code: "passphrase" });
    await expect(panel.request("provider.auth.logout", provider)).rejects.toMatchObject({
      code: "passphrase",
    });
    await panel.request("getHostSettings");
    expect(sent).toEqual([
      { method: "capabilities" },
      { method: "capabilities", proof: "proof" },
      { method: "provider.auth.logout" },
      { method: "getHostSettings" },
    ]);
  } finally {
    clock.mockRestore();
    panel.close();
  }
});

async function providerPanel(reply: (method: string, input: { refresh?: boolean }) => unknown) {
  const channel = makeFakeHelloChannel({});
  channel.send = async (message) => {
    const { id, method, input } = message as {
      id: number;
      method: string;
      input: { refresh?: boolean };
    };
    const value =
      method === "capabilities"
        ? { methods: ["listProviders", "createProviderInstance"], challenge: "nonce" }
        : await reply(method, input);
    channel.onmessage?.({ id, value });
  };
  const panel = new ComputerManagement(channel);
  await panel.start();
  return panel;
}

it("does not expire an accepted browser handoff while waiting or after an unknown-status sign-in", async () => {
  const last = { instanceId: "agent", elicitationId: "first", outcome: "accepted" } as const;
  const panel = await providerPanel(() =>
    [false, true].map((canLogout) => ({
      instanceId: last.instanceId,
      enabled: true,
      driver: "acpRegistry",
      auth: { status: "unknown", canAuthenticate: false, canLogout },
    })),
  );
  const [waiting, signedIn] = await panel.request("listProviders", {});
  const check = followRegistrySignIn(last.instanceId, last.elicitationId);
  expect(check.waiting([waiting!])).toBe(true);
  expect(check.waiting([signedIn!])).toBe(false);
  expect(registryLinkState(waiting!, last)).toEqual({});
  expect(registryLinkState(signedIn!, last)).toEqual({});
  expect(registryLinkState(waiting!, { ...last, outcome: "cancelled" }).problem).toBeUndefined();
  panel.close();
});

it("uses the host browser deadline without restarting a slow sign-in", async () => {
  vi.useFakeTimers({ now: 0 });
  try {
    const decode = Schema.decodeUnknownSync(AcpRegistryAcceptUrlAuthResult);
    const openUntil = "1970-01-01T00:10:00.000Z";
    const current = decode({ accepted: true, openUntil });
    const legacy = decode({ accepted: true });
    const follow = followRegistrySignIn("agent", "first", current.openUntil);
    const older = followRegistrySignIn("agent", "first", legacy.openUntil);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(follow.refresh()).toBe(false);
    expect(follow.until).toBeGreaterThan(180_000);
    expect(older.until).toBe(90_000);
    // Coming back to the page late still asks an older host once, and waits for its answer.
    expect(older.refresh()).toBe(true);
    expect(older.until).toBe(210_000);
    expect(older.refresh()).toBe(false);
    await vi.advanceTimersByTimeAsync(420_000);
    expect(follow.refresh()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("recovers an abandoned registry sign-in and stops checking on leaving the page", async () => {
  vi.useFakeTimers({ now: 0 });
  try {
    const last = { instanceId: "agent", elicitationId: "first", outcome: "accepted" } as const;
    let probes = 0;
    const panel = await providerPanel((_, input) => {
      if (input.refresh) probes++;
      return [
        {
          instanceId: last.instanceId,
          driver: "acpRegistry",
          enabled: true,
          auth: {
            status: "unknown",
            canAuthenticate: false,
            canLogout: false,
            action: probes ? { elicitationId: "next", url: "https://example.org/" } : undefined,
          },
        },
      ];
    });
    const check = followRegistrySignIn(last.instanceId, last.elicitationId);
    let rows = await panel.request("listProviders", {});
    const reload = async () => {
      rows = await panel.request("listProviders", { refresh: check.refresh() });
    };
    const read = vi.fn();
    const leave = pollProviderProgress(panel, false, check.until, read);
    await vi.advanceTimersByTimeAsync(4000);
    expect(read).toHaveBeenCalledOnce();
    leave?.();
    const stop = pollProviderProgress(panel, false, check.until, () => void reload());
    await vi.advanceTimersByTimeAsync(61_000);
    expect(read).toHaveBeenCalledOnce();
    expect(probes).toBe(1);
    expect(rows[0]?.auth.action?.elicitationId).toBe("next");
    expect(registryLinkState(rows[0]!, last).problem).toBeUndefined();
    expect(check.waiting(rows)).toBe(false);
    stop?.();
    panel.close();
  } finally {
    vi.useRealTimers();
  }
});

it("offers a replacement ACP link only on retry, still checking the original account", async () => {
  let step = "initial";
  const panel = await providerPanel((_, input) => {
    if (!step && input.refresh) step = "renewed";
    return [
      {
        instanceId: "agent",
        driver: "acpRegistry",
        enabled: true,
        auth: {
          action: step
            ? {
                elicitationId: step,
                url: `https://${step}.example.org/`,
                expiresAt: "2030-01-01T00:01:00Z",
              }
            : undefined,
        },
      },
    ];
  });
  const [original] = await panel.request("listProviders", {});
  const last = { instanceId: "agent", elicitationId: step, outcome: "expired" } as const;
  expect(registryLinkState(original!).deadline).toBe(Date.parse("2030-01-01T00:01:00Z"));
  expect(registryLinkState(original!, { ...last, outcome: "accepted" }).deadline).toBeUndefined();
  expect(registryLinkState(original!, { ...last, outcome: "failed" }).problem).toBe("failed");
  step = "replacement";
  expect(await providerForAuth(panel, original!, false)).toBeUndefined();
  const retry = await providerForAuth(panel, original!, true);
  expect(retry?.auth.action?.url).toBe("https://replacement.example.org/");
  expect(
    await providerForAuth(
      panel,
      { ...original!, instanceId: ProviderInstanceId.make("other") },
      true,
    ),
  ).toBeUndefined();
  step = "";
  const [expired] = await panel.request("listProviders", {});
  expect(registryLinkState(expired!, last).problem).toBe("expired");
  const renewed = await providerForAuth(panel, expired!, true);
  expect(renewed?.auth.action?.elicitationId).toBe("renewed");
  expect(registryLinkState(renewed!, last).problem).toBeUndefined();
  panel.close();
});

it("reloads an account created after dismissal without returning it for automatic sign-in", async () => {
  const created = Promise.withResolvers<{ instanceId: string }>();
  const input = { driver: "codex", displayName: "Work" } as const;
  const panel = await providerPanel((method) =>
    method === "createProviderInstance" ? created.promise : [{ ...input, instanceId: "new" }],
  );
  let open = true;
  const reload = vi.fn();
  const result = createProviderAccount(panel, input, reload, () => open);
  open = false;
  created.resolve({ instanceId: "new" });
  expect(await result).toBeUndefined();
  expect(reload).toHaveBeenCalledOnce();
  panel.close();
});

it("locks an empty Fleet and allows a fresh unlock without saving a partial profile", async () => {
  const store = makeMemoryProfileStore();
  const { session, client } = await startApproval(store.store);
  client.allowFleet.mockRejectedValueOnce(Object.assign(new Error(), { code: "no-fleet-host" }));
  await expect(session.approveMobileProfile()).rejects.toMatchObject({ code: "no-fleet-host" });
  expect(client.lock).toHaveBeenCalledOnce();
  expect(session.getSnapshot().phase).toBe("awaiting-unlock");
  expect(store.saves).toHaveLength(0);
  await session.unlockFleet("test");
  await session.approveMobileProfile();
  expect(session.getSnapshot().phase).toBe("connected");
});

it("keeps the previous Fleet and its credential until an empty replacement profile is saved", async () => {
  using lab = await mobileFleet();
  await lab.phone.resumeMobile([]);
  const store = makeMemoryProfileStore();
  const { session, client } = await startApproval(store.store);
  await session.approveMobileProfile();
  const previous = store.current;
  const restoreFleet: Connect["restoreFleet"] = async (_phrase, _id, options) => {
    await options.save(lab.phone);
    return lab.phone;
  };
  Object.assign(client, { restoreFleet });
  const save = vi
    .spyOn(store.store, "save")
    .mockRejectedValueOnce(new Error("Keychain unavailable"));
  await expect(session.switchFleet("old", { restore: "old" })).rejects.toThrow(
    "Keychain unavailable",
  );
  expect(store.current).toEqual(previous);
  expect(session.getSelfDeviceId()).toBe(client.id);
  expect(client.lock).not.toHaveBeenCalled();
  save.mockRestore();
  await session.switchFleet("old", { restore: "old" });
  expect(store.current?.profile.credentials.owner).toBe(lab.owner.id);
  expect(store.current?.profile.hosts).toEqual([]);
  expect(store.current?.profile.pairingId).not.toBe(previous?.profile.pairingId);
  expect(client.lock).toHaveBeenCalledOnce();
  await session.signOut();
});

it("returns to pairing when the final approval status confirms removal", async () => {
  const store = makeMemoryProfileStore();
  const { session, client } = await startApproval(store.store);
  client.status.mockRejectedValueOnce(Object.assign(new Error(), { code: "blocked" }));
  await expect(session.approveMobileProfile()).resolves.toMatchObject({ phase: "revoked" });
  expect(store.saves).toHaveLength(0);
  expect(client.attach).not.toHaveBeenCalled();
  await session.beginPairing({ serverUrl: client.origin, deviceName: client.name });
  expect(session.getSnapshot().phase).toBe("awaiting-sign-in");
});

it("retries status with the scoped device after losing the approval response", async () => {
  const store = makeMemoryProfileStore();
  const { session, client } = await startApproval(store.store);
  client.status.mockRejectedValueOnce(new Error("offline"));
  await expect(session.approveMobileProfile()).rejects.toThrow("offline");
  expect(store.current).toBeNull();
  client.status.mockClear();
  await expect(session.approveMobileProfile()).resolves.toMatchObject({ phase: "connected" });
  expect(client.status).toHaveBeenCalledOnce();
  expect(client.allowFleet).toHaveBeenCalledOnce();
  expect(store.current?.profile.credentials.mobile).toBe(true);
});

it("cancels an approval during a Keychain write without leaving a profile or connecting", async () => {
  const store = makeMemoryProfileStore();
  const { session, client } = await startApproval(store.store);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const save = store.store.save;
  store.store.save = async (record) => {
    started.resolve();
    await finish.promise;
    await save(record);
  };
  const approving = session.approveMobileProfile();
  await started.promise;
  const canceled = session.cancelPairing();
  finish.resolve();
  await expect(approving).rejects.toThrow("Pairing changed");
  await canceled;
  expect(store.current).toBeNull();
  expect(client.attach).not.toHaveBeenCalled();
  expect(client.leaveTab).toHaveBeenCalledOnce();
  expect(session.getSnapshot().phase).toBe("signed-out");
});

it("retries Keychain persistence without approving Fleet twice or restarting on Fast Refresh", async () => {
  const store = makeMemoryProfileStore();
  const { session, client } = await startApproval(store.store);
  vi.spyOn(store.store, "save").mockRejectedValueOnce(new Error("locked"));
  await expect(session.approveMobileProfile()).rejects.toThrow("locked");
  await session.initialize();
  expect(session.getSnapshot().phase).toBe("unlocked");
  await session.approveMobileProfile();
  await session.initialize();
  expect(session.getSnapshot().phase).toBe("connected");
  expect(client.allowFleet).toHaveBeenCalledExactlyOnceWith({ recipient: client.id, mobile: true });
  expect(store.current?.profile.credentials.mobile).toBe(true);
});

it("orders APNs rotation before sign-out and never reuses a key after both deletions fail", async () => {
  const store = makeMemoryProfileStore();
  const { session, client } = await startApproval(store.store);
  const sent = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const writes: unknown[] = [];
  const key = vi.fn(async () => "public");
  const publish = vi.fn();
  const removeKey = vi.fn(async () => {});
  let owner: unknown = null;
  const options: ConstructorParameters<typeof PushRegistration>[0] = {
    keyOwner: {
      load: async () => owner,
      save: async (value) => {
        owner = value;
      },
      delete: async () => {
        owner = null;
      },
    },
    bundleId: "com.nostreka.ai",
    environment: "production",
    publicKey: key,
    removeKey,
    publish,
    readToken: async () => "first",
    fetch: async (url, options) => {
      writes.push([
        String(url),
        options?.method,
        new Headers(options?.headers).get("Authorization") ===
          `Bearer ${client.credentials().access}`,
        options?.body ? JSON.parse(String(options.body)) : null,
      ]);
      sent.resolve();
      await release.promise;
      return new Response(null, { status: 204 });
    },
  };
  const push = new PushRegistration(options);
  session.installPush(push);
  push.setFinished(true);
  await session.approveMobileProfile();
  await sent.promise;
  push.setFinished(false);
  const rotated = push.refresh("rotated");
  await Promise.resolve();
  // Connect has not accepted the token yet, so no host may learn the key.
  expect(publish).not.toHaveBeenCalledWith(expect.objectContaining({ publicKey: "public" }));
  const firstOwner = owner;
  expect(firstOwner).toBeTruthy();
  expect(firstOwner).toBe(store.current?.profile.pairingId);
  removeKey.mockClear();
  using _warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(options.keyOwner, "delete").mockRejectedValueOnce(new Error("Sandbox unavailable"));
  removeKey.mockRejectedValueOnce(new Error("Keychain unavailable"));
  const signOut = session.signOut();
  release.resolve();
  await Promise.all([rotated, signOut]);
  await push.refresh("late");
  const endpoint = "https://connect.nos.re/v1/push";
  expect(writes).toEqual([
    [
      endpoint,
      "PUT",
      true,
      { token: "first", environment: "production", bundleId: "com.nostreka.ai" },
    ],
    [
      endpoint,
      "PUT",
      true,
      { token: "rotated", environment: "production", bundleId: "com.nostreka.ai" },
    ],
    [endpoint, "DELETE", true, null],
  ]);
  expect(key).toHaveBeenCalledOnce();
  expect(removeKey).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenLastCalledWith(null);
  expect(owner).toBe(firstOwner);
  expect(store.current).toBeNull();

  // Both deletes failed. A new approval on the same device must not inherit the old key.
  const next = await startApproval(store.store);
  expect(next.client.id).toBe(client.id);
  const restarted = new PushRegistration(options);
  next.session.installPush(restarted);
  restarted.setFinished(true);
  removeKey.mockRejectedValue(new Error("Keychain unavailable"));
  await next.session.approveMobileProfile();
  await restarted.refresh();
  expect(key).toHaveBeenCalledOnce();
  expect(writes).toHaveLength(3);
  expect(publish).toHaveBeenLastCalledWith(null);
  removeKey.mockImplementation(async () => {
    key.mockResolvedValue("fresh");
  });
  await restarted.refresh();
  expect(publish).toHaveBeenLastCalledWith({ publicKey: "fresh", finished: true });
  expect(owner).not.toBe(firstOwner);
  expect(owner).toBe(store.current?.profile.pairingId);

  // Reopening the same saved pairing keeps its key.
  removeKey.mockClear();
  const resumed = new PushRegistration(options);
  resumed.setFinished(true);
  next.session.installPush(resumed);
  await resumed.refresh();
  expect(removeKey).not.toHaveBeenCalled();
  expect(publish).toHaveBeenLastCalledWith({ publicKey: "fresh", finished: true });
});

it("reports a token held by another account and publishes the key only once Connect accepts it", async () => {
  const publish = vi.fn();
  let status = 409;
  const push = new PushRegistration({
    keyOwner: { load: async () => "pairing", save: async () => {}, delete: async () => {} },
    bundleId: "com.nostreka.ai",
    environment: "production",
    publicKey: async () => "public",
    removeKey: async () => {},
    publish,
    readToken: async () => "token",
    fetch: async () => new Response(null, { status }),
  });
  push.setFinished(true);
  push.connect({
    credentials: { origin: "https://connect.example.org", access: "access" },
    pairingId: "pairing",
  });
  await push.refresh();
  expect(push.getState()).toBe("conflict");
  expect(publish).toHaveBeenCalledExactlyOnceWith(null);

  status = 204;
  await push.refresh();
  expect(push.getState()).toBe("registered");
  expect(publish).toHaveBeenLastCalledWith({ publicKey: "public", finished: true });
});

describe("NostrekaConnectSession Keychain reinstall guard and revocation policy", () => {
  it("keeps Fleet locked on failed unlock and ignores a late sign-in poll after cancellation", async () => {
    const store = makeMemoryProfileStore();
    const status = Promise.withResolvers<ConnectStatusResponse>();
    const signedIn = {
      status: "pending",
      fleet: 1,
      wire: 2,
      instance: "example",
      salt: "example",
    } as const;
    const signIn = {
      id: "device",
      phrase: "test phrase",
      url: "https://connect.example.org/sign-in",
    };
    const client = {
      signIn,
      status: vi.fn().mockReturnValueOnce(status.promise).mockResolvedValue(signedIn),
      unlockFleet: vi.fn().mockRejectedValue(new Error("locked")),
      lock: vi.fn(),
      credentials: () => ({}),
      cancel: async () => {},
    } as unknown as ConnectClientLike;
    const session = createNostrekaConnectSession({
      profileStore: store.store,
      sentinelStore: makeMemorySentinelStore(true).store,
      connectFactory: { begin: async () => client, restore: vi.fn() },
    });
    await session.beginPairing({ serverUrl: "https://connect.example.org", deviceName: "Test" });
    expect(session.getSnapshot()).toMatchObject({ phase: "awaiting-sign-in", signIn });
    const waiting = session.waitForSignIn();
    await session.checkSignInStatus();
    await expect(session.unlockFleet("test")).rejects.toThrow("locked");
    expect(session.getSnapshot()).toMatchObject({ phase: "awaiting-unlock" });
    await session.cancelPairing();
    status.resolve(signedIn);
    await expect(waiting).rejects.toThrow("Pairing changed");
    expect(session.getSnapshot()).toMatchObject({ phase: "signed-out", signIn: null });
    expect(store.current).toBeNull();
  });

  it("wipes leftover Keychain profile on fresh install / reinstall when sentinel is missing", async () => {
    const profileStore = makeMemoryProfileStore({ profile: sampleMobileProfile() });
    const sentinelStore = makeMemorySentinelStore(false);
    const restoreSpy = vi.fn();

    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      profileStore: profileStore.store,
      sentinelStore: sentinelStore.store,
      autoReconnect: false,
      connectFactory: {
        begin: vi.fn(),
        restore: restoreSpy,
      },
    });

    const result = await session.initialize();
    expect(result).toEqual({
      resumed: false,
      wipedStaleKeychain: true,
      phase: "signed-out",
    });
    expect(profileStore.deleteCount).toBe(1);
    expect(profileStore.current).toBeNull();
    expect(sentinelStore.present).toBe(true);
    expect(restoreSpy).not.toHaveBeenCalled();
  });

  it.each([
    { status: 401, instance: "inst-1", phase: "revoked" },
    { status: 401, instance: "inst-1", phase: "revoked", unusedDays: 29 },
    { status: 401, instance: "inst-1", phase: "revoked", unusedDays: 31, idle: true },
    { status: 401, instance: "other", phase: "offline" },
    { status: 401, instance: null, phase: "offline" },
    { status: 403, instance: "inst-1", phase: "offline" },
  ])(
    "resuming after $unusedDays unused days with HTTP $status and revocation instance $instance leaves the session $phase",
    async ({ status, instance, phase, unusedDays, idle }) => {
      const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
        "deriveBits",
      ]);
      const sample = sampleMobileProfile();
      const profile = {
        credentials: {
          ...sample.credentials,
          publicKey: encodeBase64Url(
            new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)),
          ),
          privateKey: encodeBase64Url(
            new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey)),
          ),
        },
        hosts: [
          {
            id: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
            name: "Storage",
            services: ["storage" as const],
          },
        ],
      };
      const now = Date.UTC(2026, 11, 26);
      using _now = vi.spyOn(Date, "now").mockReturnValue(now);
      const record = {
        profile,
        ...(unusedDays && { lastUsed: now - unusedDays * 24 * 60 * 60 * 1000 }),
      };
      const store = makeMemoryProfileStore(record);
      const response = new Response(
        instance ? JSON.stringify({ code: "revoked", instance }) : null,
        { status },
      );
      // React Native has arrayBuffer() but no response stream.
      Object.defineProperty(response, "body", { value: undefined });
      using fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
      const session = createNostrekaConnectSession({
        router: createNostrekaHostRouter(),
        profileStore: store.store,
        sentinelStore: makeMemorySentinelStore(true).store,
        autoReconnect: false,
      });
      const result = await session.initialize();
      expect(fetch).toHaveBeenCalledExactlyOnceWith(
        "https://connect.nos.re/v1/status",
        expect.anything(),
      );
      expect(result).toMatchObject({ resumed: false, phase });
      expect(session.getSnapshot().idle).toBe(idle);
      expect(store.current).toEqual(phase === "revoked" ? null : record);
    },
  );

  it.effect(
    "registers only conversation hosts and keeps the session when only storage remains",
    () =>
      Effect.gen(function* () {
        const profile = sampleMobileProfile();
        const manage = sampleRoute({
          service: "manage",
          sessionManage: 1,
          session: true,
          web: false,
          host: "tet-only",
        });
        profile.hosts.push({ id: manage.host, name: "Home", services: ["tet"], manage: manage.id });
        profile.hosts[0] = { ...profile.hosts[0]!, manage: "draugr-management" };
        const profileStore = makeMemoryProfileStore({ profile });
        const sentinelStore = makeMemorySentinelStore(true);
        const hostRoute = sampleRoute({ service: "host", host: "host-draugr" });
        const tetRoute = sampleRoute({ service: "tet", host: "host-draugr" });

        const storage = sampleRoute({ service: "storage", host: "storage-only", mode: "offline" });
        let currentRoutes: Array<ConnectRouteRecord> = [
          hostRoute,
          manage,
          tetRoute,
          sampleRoute({ service: "storage" }),
          storage,
        ];
        let controlOptions: AttachControlOptions | undefined;
        const opened: Array<{ service: string; background: boolean }> = [];

        let statusResponse: ConnectStatusResponse = {
          status: "connected",
          sessionManage: 1,
          fleet: 1,
          wire: 2,
          instance: "inst-1",
          salt: "https://connect.nos.re",
        };

        const storageRoutes = new StorageRoutes();
        const session = createNostrekaConnectSession({
          router: createNostrekaHostRouter(),
          storage: storageRoutes,
          profileStore: profileStore.store,
          sentinelStore: sentinelStore.store,
          autoReconnect: false,
          connectFactory: {
            begin: vi.fn(),
            restore: async () =>
              ({
                origin: "https://connect.nos.re",
                id: "mobile-1",
                name: "Kacper iPhone",
                signIn: {
                  id: "mobile-1",
                  url: "https://connect.nos.re/sign-in#mobile-1",
                  phrase: "a b c d 00001",
                },
                unlocked: false,
                attach: async (): Promise<ConnectAttachInfo> => ({
                  wire: 2,
                  ticket: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
                  relay: "wss://connect.nos.re/v2/relay",
                }),
                status: async () => statusResponse,
                resumeMobile: async () => statusResponse,
                routes: async () => currentRoutes,
                lock: () => {},
                unlockFleet: vi.fn(),
                credentials: () => profile.credentials,
                authorized: false,
                managementProof: vi.fn(),
                confirmMobile: vi.fn(),
                mobilePeer: vi.fn(),
                changeMobilePeer: vi.fn(),
                allowFleet: vi.fn(),
                mobileProfile: () => profile,
                cancel: vi.fn(),
                leaveTab: vi.fn(),
              }) satisfies ConnectClientLike,
          },
          attachControlFn: async (_origin, _info, options) => {
            controlOptions = options;
            return {
              active: true,
              version: "1",
              open: vi.fn(),
              close: vi.fn(),
              hint: vi.fn(),
              probe: vi.fn(),
              subscribe: vi.fn(),
            } satisfies ConnectControlLike;
          },
          connectRouteFn: (route: ConnectRouteRecord, options?: ConnectChannelOpenOptions) => {
            const ch = makeFakeHelloChannel(
              route.service === "host"
                ? { host: { environmentId: "env-draugr", name: "Draugr" } }
                : route.service === "storage"
                  ? { ok: true, value: { storage: 1, hostId: "env-nas" } }
                  : { tet: { owner: "kacper", homeEnvironmentId: "env-athena" } },
            );
            if (route.service === "manage")
              ch.send = async (message) => {
                const { id } = message as { id: number };
                ch.onmessage?.({ id, value: { challenge: "nonce", methods: ["getHostSettings"] } });
              };
            opened.push({ service: route.service, background: options?.background === true });
            queueMicrotask(() => options?.onopen?.(ch));
            return ch;
          },
        });

        // Subscribe to reactive Effect registrationsStream before initialize()
        const emissions: Array<ReadonlyArray<PlatformConnectionRegistration>> = [];
        const fiber = yield* Effect.forkChild(
          session.registrationsStream.pipe(
            Stream.take(2),
            Stream.runForEach((batch) =>
              Effect.sync(() => {
                emissions.push(batch);
              }),
            ),
          ),
        );

        const init = yield* Effect.promise(() => session.initialize());
        expect(init.resumed).toBe(true);
        expect(init.phase).toBe("connected");

        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(session.getRegistrations()).toHaveLength(1);
          }),
        );
        const reg = session.getRegistrations()[0]!;
        expect(reg._tag).toBe("BearerConnectionRegistration");
        if (reg._tag === "BearerConnectionRegistration") {
          expect(reg.target.environmentId).toBe("env-draugr");
          expect(reg.profile.httpBaseUrl).toBe("https://host-draugr.remote.invalid");
          expect(reg.profile.wsBaseUrl).toBe("wss://host-draugr.remote.invalid");
        }
        expect(session.getSnapshot().tetGrant).toMatchObject({
          hostId: "host-draugr",
          routeId: tetRoute.id,
          online: true,
        });

        expect(controlOptions?.sessionManage).toBe(1);
        expect(session.getSnapshot().computers).toContainEqual({
          runsAgents: false,
          hostId: manage.host,
          name: "Home",
          routeId: manage.id,
          status: "online",
        });
        const panel = yield* Effect.promise(() =>
          session.openManagement(manage.host, manage.id, new AbortController().signal),
        );
        expect(panel.active).toBe(true);
        expect(panel.criticalUntil).toBe(0);
        yield* Effect.promise(async () => {
          const limits = new AbortController();
          const pushed = await session.openManagement(manage.host, manage.id, limits.signal);
          expect(pushed).toBe(panel);
          limits.abort();
        });
        expect(panel.active).toBe(true);
        // Transient control disconnect (4000) must NOT wipe profile
        controlOptions?.onlost?.(4000, {} as ConnectControlLike);
        yield* Effect.promise(() =>
          vi.waitFor(() => expect(session.getSnapshot().phase).toBe("offline")),
        );
        expect(panel.active).toBe(false);
        expect(profileStore.deleteCount).toBe(0);
        expect(profileStore.current).not.toBeNull();

        yield* Effect.promise(() => session.reconnect());
        expect(opened).toEqual([
          { service: "host", background: true },
          { service: "manage", background: true },
          { service: "host", background: true },
        ]);
        currentRoutes = [{ ...storage, mode: "control" }];
        statusResponse = {
          ...statusResponse,
          devices: [
            { id: hostRoute.host, name: "Draugr", publicKey: "key", phrase: "test", blocked: true },
          ],
        };
        const removed = Promise.withResolvers<void>();
        // React calls subscribe without the session as its receiver in useSyncExternalStore.
        const { subscribe } = session;
        const unsubscribe = subscribe((snapshot) => {
          if (!snapshot.tetGrant && !snapshot.authorizedHosts.length) removed.resolve();
        });
        controlOptions?.onchange?.({} as ConnectControlLike);
        yield* Effect.promise(() => removed.promise);
        unsubscribe();
        expect(session.getSnapshot().phase).toBe("connected");
        expect(profileStore.deleteCount).toBe(0);
        expect(session.getRegistrations()).toHaveLength(0);
        expect(session.getSnapshot().computers).toMatchObject([
          { hostId: hostRoute.host, runsAgents: false, status: "blocked" },
          { hostId: manage.host, status: "withdrawn" },
        ]);
        const homeTet = sampleRoute({ service: "tet", host: manage.host });
        currentRoutes = [...currentRoutes, homeTet];
        statusResponse = { ...statusResponse, contactOnly: [manage.host] };
        const listed = () => session.getSnapshot().computers?.map((c) => c.hostId);
        controlOptions?.onchange?.({} as ConnectControlLike);
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(listed()).toEqual([hostRoute.host]);
            expect(profileStore.current?.contactOnly).toEqual([manage.host]);
          }),
        );
        expect(session.getSnapshot().tetGrant?.routeId).toBe(homeTet.id);
        yield* Effect.promise(() => session.reconnect());
        expect(listed()).toEqual([hostRoute.host]);
        expect(
          yield* Effect.promise(() => storageRoutes.use("env-nas", async () => "reachable")),
        ).toBe("reachable");

        yield* Fiber.interrupt(fiber);
        expect(emissions.length).toBeGreaterThanOrEqual(1);
      }),
  );

  it("wipes saved profile when control socket closes with explicit 4003 revocation", async () => {
    const profile = sampleMobileProfile();
    const profileStore = makeMemoryProfileStore({ profile });
    const sentinelStore = makeMemorySentinelStore(true);
    let controlOptions: AttachControlOptions | undefined;

    const statusResponse: ConnectStatusResponse = {
      status: "connected",
      fleet: 1,
      wire: 2,
      instance: "inst-1",
      salt: "https://connect.nos.re",
    };

    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      profileStore: profileStore.store,
      sentinelStore: sentinelStore.store,
      autoReconnect: false,
      connectFactory: {
        begin: vi.fn(),
        restore: async () =>
          ({
            origin: "https://connect.nos.re",
            id: "mobile-1",
            name: "Kacper iPhone",
            signIn: {
              id: "mobile-1",
              url: "https://connect.nos.re/sign-in#mobile-1",
              phrase: "a b c d 00001",
            },
            unlocked: false,
            attach: async () => ({
              wire: 2,
              ticket: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
              relay: "wss://connect.nos.re/v2/relay",
            }),
            status: async () => statusResponse,
            resumeMobile: async () => statusResponse,
            routes: async () => [sampleRoute()],
            lock: () => {},
            unlockFleet: vi.fn(),
            credentials: () => profile.credentials,
            authorized: false,
            managementProof: vi.fn(),
            confirmMobile: vi.fn(),
            mobilePeer: vi.fn(),
            changeMobilePeer: vi.fn(),
            allowFleet: vi.fn(),
            mobileProfile: () => profile,
            cancel: vi.fn(),
            leaveTab: vi.fn(),
          }) satisfies ConnectClientLike,
      },
      attachControlFn: async (_origin, _info, options) => {
        controlOptions = options;
        return {
          active: true,
          version: "1",
          open: vi.fn(),
          close: vi.fn(),
          hint: vi.fn(),
          probe: vi.fn(),
          subscribe: vi.fn(),
        };
      },
      connectRouteFn: (_route, options) => {
        const ch = makeFakeHelloChannel({ host: { environmentId: "env-draugr", name: "Draugr" } });
        queueMicrotask(() => options?.onopen?.(ch));
        return ch;
      },
    });

    const push = { connect: vi.fn(), clear: vi.fn(async () => {}) };
    session.installPush(push);
    await session.initialize();
    controlOptions?.onuse?.();
    await vi.waitFor(() => expect(profileStore.current?.lastUsed).toBeGreaterThan(0));
    controlOptions?.onlost?.(4003, {} as ConnectControlLike);
    await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("revoked"));
    expect(session.getSnapshot().idle).toBeUndefined();
    expect(push.clear).toHaveBeenCalledOnce();
    expect(profileStore.deleteCount).toBe(1);
    expect(profileStore.current).toBeNull();
  });

  it("preserves live host and Tet channels without rotating tokens across unrelated directory changes, serializes refreshes, and drops stale versions", async () => {
    const profile = sampleMobileProfile();
    const profileStore = makeMemoryProfileStore({ profile });
    const sentinelStore = makeMemorySentinelStore(true);
    const hostRoute = sampleRoute({ service: "host", host: "host-draugr" });
    const tetRoute = sampleRoute({ service: "tet", host: "host-draugr" });

    let controlOptions: AttachControlOptions | undefined;
    const openedHostChannels: Array<ConnectChannelLike> = [];
    const openedTetChannels: Array<ConnectChannelLike> = [];
    let hostOptions: ConnectChannelOpenOptions | undefined;
    let hostCloseCalls = 0;
    let tetCloseCalls = 0;

    const statusGate1 = Promise.withResolvers<ConnectStatusResponse>();
    let statusCallCount = 0;
    const statusVersions: Array<number> = [2, 1, 3];

    const initialStatus: ConnectStatusResponse = {
      status: "connected",
      fleet: 1,
      wire: 2,
      version: 2,
      instance: "inst-1",
      salt: "https://connect.nos.re",
    };

    const router = createNostrekaHostRouter();
    const session = createNostrekaConnectSession({
      router,
      profileStore: profileStore.store,
      sentinelStore: sentinelStore.store,
      autoReconnect: false,
      connectFactory: {
        begin: vi.fn(),
        restore: async () =>
          ({
            origin: "https://connect.nos.re",
            id: "mobile-1",
            name: "Kacper iPhone",
            signIn: {
              id: "mobile-1",
              url: "https://connect.nos.re/sign-in#mobile-1",
              phrase: "a b c d 00001",
            },
            unlocked: false,
            attach: async () => ({
              wire: 2,
              ticket: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
              relay: "wss://connect.nos.re/v2/relay",
            }),
            status: async () => {
              const callIndex = statusCallCount++;
              if (callIndex === 0) return statusGate1.promise;
              return {
                ...initialStatus,
                version: statusVersions[callIndex] ?? 3,
              };
            },
            resumeMobile: async () => initialStatus,
            routes: async () => [hostRoute, tetRoute],
            lock: () => {},
            unlockFleet: vi.fn(),
            credentials: () => profile.credentials,
            authorized: false,
            managementProof: vi.fn(),
            confirmMobile: vi.fn(),
            mobilePeer: vi.fn(),
            changeMobilePeer: vi.fn(),
            allowFleet: vi.fn(),
            mobileProfile: () => profile,
            cancel: vi.fn(),
            leaveTab: vi.fn(),
          }) satisfies ConnectClientLike,
      },
      attachControlFn: async (_origin, _info, options) => {
        controlOptions = options;
        return {
          active: true,
          version: 2,
          open: vi.fn(),
          close: vi.fn(),
          hint: vi.fn(),
          probe: vi.fn(),
          subscribe: vi.fn(),
        };
      },
      connectRouteFn: (route, options) => {
        const ch = makeFakeHelloChannel(
          route.service === "host"
            ? { host: { environmentId: "env-draugr", name: "Draugr" } }
            : { tet: { owner: "kacper", homeEnvironmentId: "env-athena" } },
        );
        const rawClose = ch.close.bind(ch);
        ch.close = () => {
          if (route.service === "host") hostCloseCalls++;
          else tetCloseCalls++;
          rawClose();
        };
        if (route.service === "host") {
          hostOptions = options;
          openedHostChannels.push(ch);
        } else openedTetChannels.push(ch);
        queueMicrotask(() => {
          options?.onpath?.("relay");
          void options?.onopen?.(ch);
        });
        return ch;
      },
    });

    await session.initialize();
    await vi.waitFor(() => expect(session.getRegistrations()).toHaveLength(1));
    // Also open the Tet channel so we verify Tet stays live too.
    void router.tetCall("identity", "space-1").catch(() => {});
    await vi.waitFor(() => expect(openedTetChannels).toHaveLength(1));

    const initialReg = session.getRegistrations()[0]!;
    expect(initialReg._tag).toBe("BearerConnectionRegistration");
    const initialToken =
      initialReg._tag === "BearerConnectionRegistration" &&
      initialReg.credential._tag === "BearerConnectionCredential"
        ? initialReg.credential.token
        : null;
    expect(initialToken).toBeTruthy();

    // Trigger two overlapping directory changes while the first status() is in flight.
    controlOptions?.onchange?.({} as ConnectControlLike);
    controlOptions?.onchange?.({} as ConnectControlLike);
    expect(statusCallCount).toBe(1);

    // Resolve first refresh with stale version 1 (older than applied version 2), then dirty rerun returns version 3.
    statusGate1.resolve({ ...initialStatus, version: 1 });
    await vi.waitFor(() => expect(statusCallCount).toBe(2));
    // Trigger one more directory change (version 3) with identical routes.
    controlOptions?.onchange?.({} as ConnectControlLike);
    await vi.waitFor(() => expect(statusCallCount).toBe(3));

    // Live channels must never have been closed or reopened, and placeholder token must not rotate.
    expect(hostCloseCalls).toBe(0);
    expect(tetCloseCalls).toBe(0);
    expect(openedHostChannels).toHaveLength(1);
    expect(openedTetChannels).toHaveLength(1);
    const afterReg = session.getRegistrations()[0]!;
    const afterToken =
      afterReg._tag === "BearerConnectionRegistration" &&
      afterReg.credential._tag === "BearerConnectionCredential"
        ? afterReg.credential.token
        : null;
    expect(afterToken).toBe(initialToken);

    // A relay limit stays visible with its end until a retry gets through.
    const connection = () => session.getSnapshot().authorizedHosts[0];
    expect(connection()).toMatchObject({ path: "relay", relayLimit: null });
    openedHostChannels[0]!.close();
    hostOptions?.onclose?.(4008, "relay_limited", 1_000);
    expect(connection()).toMatchObject({ path: null, relayLimit: { until: 1_000 } });
    await session.retryHost("host-draugr");
    expect(openedHostChannels).toHaveLength(2);
    expect(connection()).toMatchObject({ path: "relay", relayLimit: null });
  });

  it("decouples control socket lifetime from caller AbortSignal after initialize and reconnects immediately on handleAppForeground", async () => {
    const profile = sampleMobileProfile();
    const profileStore = makeMemoryProfileStore({ profile });
    const sentinelStore = makeMemorySentinelStore(true);
    let capturedControlSignal: AbortSignal | undefined;
    let peerSignal: AbortSignal | undefined;
    let controlOptions: AttachControlOptions | undefined;
    let attachCalls = 0;

    const statusResponse: ConnectStatusResponse = {
      status: "connected",
      fleet: 1,
      wire: 2,
      version: 1,
      instance: "inst-1",
      salt: "https://connect.nos.re",
    };

    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      profileStore: profileStore.store,
      sentinelStore: sentinelStore.store,
      autoReconnect: true,
      connectFactory: {
        begin: vi.fn(),
        restore: async () =>
          ({
            origin: "https://connect.nos.re",
            id: "mobile-1",
            name: "Kacper iPhone",
            signIn: {
              id: "mobile-1",
              url: "https://connect.nos.re/sign-in#mobile-1",
              phrase: "a b c d 00001",
            },
            unlocked: false,
            attach: async () => {
              attachCalls++;
              return {
                wire: 2,
                ticket: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
                relay: "wss://connect.nos.re/v2/relay",
              };
            },
            status: async () => statusResponse,
            resumeMobile: async () => statusResponse,
            routes: async () => [sampleRoute()],
            lock: () => {},
            unlockFleet: vi.fn(),
            credentials: () => profile.credentials,
            authorized: false,
            managementProof: vi.fn(),
            confirmMobile: vi.fn(),
            mobilePeer: vi.fn(),
            changeMobilePeer: async (_id, _passphrase, _intent, _review, signal) => {
              peerSignal = signal;
              await new Promise<void>((resolve) =>
                signal.addEventListener("abort", () => resolve(), { once: true }),
              );
            },
            allowFleet: vi.fn(),
            mobileProfile: () => profile,
            cancel: vi.fn(async () => {}),
            leaveTab: vi.fn(async () => {}),
          }) satisfies ConnectClientLike,
      },
      attachControlFn: async (_origin, _info, options) => {
        capturedControlSignal = options?.signal;
        controlOptions = options;
        return {
          active: true,
          version: 1,
          open: vi.fn(),
          close: vi.fn(),
          hint: vi.fn(),
          probe: vi.fn(),
          subscribe: vi.fn(),
        };
      },
      connectRouteFn: (_route, options) => {
        const ch = makeFakeHelloChannel({ host: { environmentId: "env-draugr", name: "Draugr" } });
        queueMicrotask(() => options?.onopen?.(ch));
        return ch;
      },
    });

    const initAbort = new AbortController();
    await session.initialize(initAbort.signal);
    expect(capturedControlSignal).toBeDefined();
    expect(capturedControlSignal?.aborted).toBe(false);

    // Aborting caller signal after initialize() completes must NOT abort the control socket signal.
    initAbort.abort(new Error("screen unmounted"));
    expect(capturedControlSignal?.aborted).toBe(false);
    expect(session.getSnapshot().phase).toBe("connected");

    // Simulate transient control drop (schedules reconnect backoff), then wake via handleAppForeground().
    controlOptions?.onlost?.(4000, {} as ConnectControlLike);
    await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("offline"));
    const resumed = await session.handleAppForeground();
    expect(resumed).toBe(true);
    expect(session.getSnapshot().phase).toBe("connected");
    expect(attachCalls).toBe(2);

    // Explicit signOut() must abort the session-owned control signal.
    const latestControlSignal = capturedControlSignal;
    const pending = session.changeMobilePeer(
      "host-draugr",
      "test",
      undefined,
      vi.fn(),
      new AbortController().signal,
    );
    await session.signOut();
    expect(latestControlSignal?.aborted).toBe(true);
    expect(peerSignal?.aborted).toBe(true);
    await pending;
    expect(profileStore.current).toBeNull();
  });

  it("passes the configured WebRTC Peer, re-registers on STUN changes, and pauses or resets direct paths across background and network switches", async () => {
    class FakePeer {
      readonly kind = "fake-webrtc-peer";
    }
    const profile = sampleMobileProfile();
    const profileStore = makeMemoryProfileStore({ profile });
    const sentinelStore = makeMemorySentinelStore(true);
    let controlOptions: AttachControlOptions | undefined;
    let currentStun: string | undefined = "stun:ai.nos.re:3478";
    let statusVersion = 1;
    const probe = vi.fn();
    const opened: Array<{
      readonly route: ConnectRouteRecord;
      readonly options: ConnectChannelOpenOptions | undefined;
      readonly relayOnlyCalls: Array<boolean>;
      readonly channel: ConnectChannelLike;
    }> = [];

    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      profileStore: profileStore.store,
      sentinelStore: sentinelStore.store,
      peerConstructor: FakePeer,
      connectFactory: {
        begin: vi.fn(),
        restore: async () =>
          ({
            origin: "https://connect.nos.re",
            id: "mobile-1",
            name: "Kacper iPhone",
            signIn: {
              id: "mobile-1",
              url: "https://connect.nos.re/sign-in#mobile-1",
              phrase: "a b c d 00001",
            },
            unlocked: false,
            attach: async () => ({
              wire: 2,
              ticket: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
              relay: "wss://connect.nos.re/v2/relay",
            }),
            status: async () => ({
              status: "connected",
              fleet: 1,
              wire: 2,
              version: statusVersion,
              instance: "inst-1",
              salt: "https://connect.nos.re",
              ...(currentStun ? { stun: currentStun } : { stunOff: true }),
            }),
            resumeMobile: async () => ({
              status: "connected",
              fleet: 1,
              wire: 2,
              version: statusVersion,
              instance: "inst-1",
              salt: "https://connect.nos.re",
              ...(currentStun ? { stun: currentStun } : { stunOff: true }),
            }),
            routes: async () => [
              sampleRoute(currentStun ? { stun: currentStun } : { stun: undefined }),
            ],
            lock: () => {},
            unlockFleet: vi.fn(),
            credentials: () => profile.credentials,
            authorized: false,
            managementProof: vi.fn(),
            confirmMobile: vi.fn(),
            mobilePeer: vi.fn(),
            changeMobilePeer: vi.fn(),
            allowFleet: vi.fn(),
            mobileProfile: () => profile,
            cancel: vi.fn(async () => {}),
            leaveTab: vi.fn(async () => {}),
          }) satisfies ConnectClientLike,
      },
      attachControlFn: async (_origin, _info, options) => {
        controlOptions = options;
        return {
          active: true,
          version: 1,
          open: vi.fn(),
          close: vi.fn(),
          hint: vi.fn(),
          probe,
          subscribe: vi.fn(),
        };
      },
      connectRouteFn: (route, options) => {
        const relayOnlyCalls: Array<boolean> = [];
        const ch = makeFakeHelloChannel({ host: { environmentId: "env-draugr", name: "Draugr" } });
        ch.relayOnly = (value: boolean) => {
          relayOnlyCalls.push(value);
        };
        opened.push({ route, options, relayOnlyCalls, channel: ch });
        queueMicrotask(() => {
          options?.onpath?.("relay");
          void options?.onopen?.(ch);
        });
        return ch;
      },
    });

    await session.initialize();
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0]!.options?.Peer).toBe(FakePeer);
    expect(opened[0]!.route.stun).toBe("stun:ai.nos.re:3478");

    opened[0]!.options?.onpath?.("direct");
    expect(session.getSnapshot().authorizedHosts[0]?.path).toBe("direct");

    // Switching networks in foreground drops direct immediately and re-enables negotiation.
    await session.handleNetworkChange();
    expect(opened[0]!.relayOnlyCalls).toEqual([true, false]);
    expect(probe).toHaveBeenCalledTimes(1);

    // Backgrounding pauses direct paths; a network change while backgrounded keeps them paused.
    session.setForeground(false);
    expect(opened[0]!.relayOnlyCalls).toEqual([true, false, true]);
    await session.handleNetworkChange();
    expect(opened[0]!.relayOnlyCalls).toEqual([true, false, true, true]);

    // Returning to foreground resumes direct negotiation.
    session.setForeground(true);
    expect(opened[0]!.relayOnlyCalls).toEqual([true, false, true, true, false]);

    // Disabling STUN in Fleet updates the directory and re-registers the route without STUN.
    currentStun = undefined;
    statusVersion = 2;
    controlOptions?.onchange?.({} as ConnectControlLike);
    await vi.waitFor(() => expect(opened).toHaveLength(2));
    expect(opened[1]!.route.stun).toBeUndefined();
    expect(opened[1]!.options?.Peer).toBe(FakePeer);

    await session.signOut();
  });

  it("keeps a direct channel through an outage of Connect until its grant is withdrawn or the phone signs out", async () => {
    const profile = sampleMobileProfile();
    const routes = ["host-draugr", "host-relayed"].map((host) => sampleRoute({ host }));
    let granted = routes;
    let mode: "control" | "offline" = "control";
    let reachable = true;
    let controlOptions: AttachControlOptions | undefined;
    const opened: Array<{ readonly host: string; readonly channel: ConnectChannelLike }> = [];
    const status = async (): Promise<ConnectStatusResponse> => {
      if (!reachable) throw new TypeError("fetch failed");
      return {
        status: "connected",
        fleet: 1,
        wire: 2,
        version: 1,
        instance: "inst-1",
        salt: "https://connect.nos.re",
      };
    };
    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      profileStore: makeMemoryProfileStore({ profile }).store,
      sentinelStore: makeMemorySentinelStore(true).store,
      autoReconnect: false,
      connectFactory: {
        begin: vi.fn(),
        restore: async () =>
          ({
            origin: "https://connect.nos.re",
            id: "mobile-1",
            name: "Phone",
            signIn: { id: "mobile-1", url: "https://connect.nos.re/sign-in", phrase: "test" },
            unlocked: true,
            attach: async () => ({
              wire: 2,
              ticket: "ticket",
              relay: "wss://connect.nos.re/v2/relay",
            }),
            status,
            resumeMobile: status,
            routes: async () => granted.map((route) => ({ ...route, mode })),
            lock: () => {},
            unlockFleet: vi.fn(),
            credentials: () => profile.credentials,
            authorized: false,
            managementProof: vi.fn(),
            confirmMobile: vi.fn(),
            mobilePeer: vi.fn(),
            changeMobilePeer: vi.fn(),
            allowFleet: vi.fn(),
            mobileProfile: () => profile,
            cancel: vi.fn(async () => {}),
            leaveTab: vi.fn(async () => {}),
          }) satisfies ConnectClientLike,
      },
      attachControlFn: async (_origin, _info, options) => {
        controlOptions = options;
        return {
          active: true,
          version: 1,
          open: vi.fn(),
          close: vi.fn(),
          hint: vi.fn(),
          probe: vi.fn(),
          subscribe: vi.fn(),
        };
      },
      connectRouteFn: (route, options) => {
        const channel = makeFakeHelloChannel({
          host: { environmentId: `env-${route.host}`, name: route.host },
        });
        const close = channel.close;
        channel.close = () => {
          if (!channel.active) return;
          close();
          options?.onclose?.(4000);
        };
        if (route.host === "host-draugr")
          Object.defineProperty(channel, "independent", { get: () => channel.active });
        opened.push({ host: route.host, channel });
        queueMicrotask(() => void options?.onopen?.(channel));
        return channel;
      },
    });
    const online = () => session.getSnapshot().authorizedHosts.map((host) => host.online);

    await session.initialize();
    await vi.waitFor(() =>
      expect(session.getSnapshot().authorizedHosts.map((host) => host.environmentId)).toEqual([
        "env-host-draugr",
        "env-host-relayed",
      ]),
    );
    const direct = opened.find(({ host }) => host === "host-draugr")!.channel;
    const directOpens = () => opened.filter(({ host }) => host === "host-draugr").length;

    // A computer missing from one published list loses its drafts and unsent messages. Here the
    // directory says that a computer stopped before its relayed channel has closed.
    const published: Array<ReadonlyArray<string>> = [];
    const registrations = Stream.toReadableStream(session.registrationsStream).getReader();
    const listening = (async () => {
      for (let next = await registrations.read(); !next.done; next = await registrations.read())
        published.push(next.value.map(({ target }) => target.environmentId));
    })();
    await vi.waitFor(() => expect(published).toHaveLength(1));
    granted = routes.toReversed();
    mode = "offline";
    controlOptions?.onchange?.({} as ConnectControlLike);
    await vi.waitFor(() => expect(online()).toEqual([false, true]));
    granted = routes;
    mode = "control";
    controlOptions?.onchange?.({} as ConnectControlLike);
    await vi.waitFor(() => expect(online()).toEqual([true, true]));
    await vi.waitFor(() => expect(published.at(-1)?.[0]).toBe("env-host-draugr"));
    for (const list of published)
      expect(list.toSorted()).toEqual(["env-host-draugr", "env-host-relayed"]);
    await registrations.cancel();
    await listening;

    reachable = false;
    controlOptions?.onlost?.(1006, {} as ConnectControlLike);
    expect(online()).toEqual([true, false]);
    // Every failed attempt used to end the channels that still worked.
    expect(await session.reconnect()).toBe(false);
    session.setForeground(false);
    session.setForeground(true);
    expect([direct.active, directOpens()]).toEqual([true, 1]);

    // Connect returns before the computer does.
    reachable = true;
    mode = "offline";
    expect(await session.reconnect()).toBe(true);
    expect([direct.active, directOpens(), ...online()]).toEqual([true, 1, true, false]);

    // The computer stopped, and WebRTC notices that later than Connect.
    direct.close();
    expect(online()).toEqual([false, false]);
    mode = "control";
    expect(await session.reconnect()).toBe(true);
    await vi.waitFor(() => expect(online()).toEqual([true, true]));
    const again = opened.findLast(({ host }) => host === "host-draugr")!.channel;

    // A grant withdrawn during an outage ends with the first directory after it.
    controlOptions?.onlost?.(1006, {} as ConnectControlLike);
    granted = [routes[1]!];
    expect(again.active).toBe(true);
    expect(await session.reconnect()).toBe(true);
    expect(again.active).toBe(false);

    granted = routes;
    expect(await session.reconnect()).toBe(true);
    await vi.waitFor(() => expect(directOpens()).toBe(3));
    const second = opened.findLast(({ host }) => host === "host-draugr")!.channel;
    await vi.waitFor(() => expect(online()).toEqual([true, true]));
    controlOptions?.onlost?.(1006, {} as ConnectControlLike);
    expect(second.active).toBe(true);
    await session.signOut();
    expect(second.active).toBe(false);
  });

  it("asks a saved session for the passphrase, but not while this phone adds a computer", async () => {
    const profile = sampleMobileProfile();
    const control = {
      active: true,
      open: vi.fn(),
      close: vi.fn(),
      hint: vi.fn(),
      probe: vi.fn(),
      subscribe: vi.fn(),
    } as unknown as ConnectControlLike;
    let callbacks: AttachControlOptions | undefined;
    let version = 1;
    let missing = true;
    const access = { canManageFleet: false, authorized: false };
    const status = vi.fn(async () => ({ status: "connected", sessionManage: 1, version }));
    const changeDirectory = async () => {
      version++;
      const reads = status.mock.calls.length;
      callbacks?.onchange?.(control);
      await vi.waitFor(() => {
        expect(status.mock.calls.length).toBeGreaterThan(reads);
        expect(session.getSnapshot().directoryVersion).toBe(version);
      });
    };
    const client = Object.assign(access, {
      origin: "https://connect.nos.re",
      id: "mobile-1",
      attach: async () => ({ wire: 2, ticket: "t", relay: "wss://connect.nos.re/v2/relay" }),
      resumeMobile: status,
      status,
      routes: async () => [],
      lock: vi.fn(),
      credentials: () => profile.credentials,
      mobileProfile: () => profile,
      phraseNeeds: () => (missing ? ["access"] : []),
      addFleetHost: async () => {
        missing = true;
        return [];
      },
      // Each grant for another computer changes the directory before this phone has its own.
      grantComputers: changeDirectory,
      syncSessionRoutes: async () => {
        missing = false;
        version++;
        return [];
      },
    });
    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      profileStore: makeMemoryProfileStore({ profile }).store,
      sentinelStore: makeMemorySentinelStore(true).store,
      autoReconnect: false,
      connectFactory: {
        begin: vi.fn(),
        restore: async () => client as unknown as ConnectClientLike,
      },
      attachControlFn: async (_origin, _info, options) => {
        callbacks = options;
        return control;
      },
    });
    await session.initialize();
    expect(session.getSnapshot().phraseNeeds).toEqual(["access"]);

    missing = false;
    await changeDirectory();
    Object.assign(access, { canManageFleet: true, authorized: true });
    const asked: Array<readonly string[] | undefined> = [];
    session.subscribe(() => asked.push(session.getSnapshot().phraseNeeds));
    await session.addFleetHost({ id: "new", name: "New", services: ["host"] });
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.flat()).toEqual([]);

    // A need that is still real shows up once the owner's access has ended.
    missing = true;
    access.authorized = false;
    await changeDirectory();
    expect(session.getSnapshot().phraseNeeds).toEqual(["access"]);
  });

  it("keeps the vault verified during a control outage when the live client refreshes", async () => {
    const base = sampleMobileProfile();
    const credentials = {
      ...base.credentials,
      separateOwner: true,
      offlineVault: "old",
      pendingVault: "new",
      vaultRevision: 1,
    };
    const saved = makeMemoryProfileStore({ profile: { ...base, credentials } });
    const control: ConnectControlLike & { waiting: number | null } = {
      active: true,
      version: 1,
      waiting: null,
      open: vi.fn(),
      close: vi.fn(),
      hint: vi.fn(),
      probe: vi.fn(),
      subscribe: vi.fn(),
    };
    let callbacks: AttachControlOptions | undefined;
    const status = async () => ({
      status: "connected",
      fleet: 1,
      wire: 2,
      version: 1,
      instance: "inst-1",
      salt: "https://connect.nos.re",
    });
    const refreshOfflineVault = vi.fn(async () => {});
    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      profileStore: saved.store,
      sentinelStore: makeMemorySentinelStore(true).store,
      autoReconnect: false,
      connectFactory: {
        begin: vi.fn(),
        restore: async (initial) => {
          let current = initial;
          return {
            origin: "https://connect.nos.re",
            id: "mobile-1",
            attach: async () => ({ wire: 2, ticket: "t", relay: "wss://connect.nos.re/v2/relay" }),
            resumeMobile: status,
            status,
            routes: async () => [],
            lock: vi.fn(),
            credentials: () => current,
            refreshOfflineVault,
            openOfflineFleet: async () => {
              const { pendingVault, ...previous } = current;
              const verified = { ...previous, offlineVault: pendingVault, vaultRevision: 2 };
              current = verified;
              return { hosts: [], devices: {}, sign: vi.fn() };
            },
          } as unknown as ConnectClientLike;
        },
      },
      attachControlFn: async (_origin, _info, options) => {
        callbacks = options;
        return control;
      },
    });
    await session.initialize();
    control.waiting = 1000;
    callbacks?.onwaiting?.(true, control);
    await session.openOfflineFleet("phrase");
    const verified = { offlineVault: "new", vaultRevision: 2 };
    expect(saved.current?.profile.credentials).toMatchObject(verified);
    refreshOfflineVault.mockClear();
    control.waiting = null;
    callbacks?.onwaiting?.(false, control);
    callbacks?.onchange?.(control);
    await vi.waitFor(() => expect(refreshOfflineVault).toHaveBeenCalled());
    expect(saved.current?.profile.credentials).toMatchObject(verified);
    expect(saved.current?.profile.credentials.pendingVault).toBeUndefined();
  });

  it("saves a signed block before sending it, cuts the lost computer off and forwards it once Connect takes it", async () => {
    const base = sampleMobileProfile();
    const profile = {
      ...base,
      credentials: { ...base.credentials, separateOwner: true, offlineVault: "saved" },
    };
    const routes = ["host-draugr", "host-lost"].map((host) => sampleRoute({ host }));
    const status: ConnectStatusResponse = {
      status: "connected",
      fleet: 1,
      wire: 2,
      version: 1,
      instance: "inst-1",
      salt: "https://connect.nos.re",
    };
    let saved: ReadonlyArray<PendingOwnerBlock> = [];
    let full = false;
    const ownerBlockStore: OwnerBlockStore = {
      load: async () => saved,
      save: async (blocks) => {
        if (full) throw new Error("Keychain unavailable");
        saved = structuredClone(blocks);
      },
    };
    const channels = new Map<string, ConnectChannelLike>();
    const sent: Array<string> = [];
    const forwardBlock = vi.fn(async () => {});
    let roster = [{ id: "host-draugr" }, { id: "host-lost" }];
    let controlOptions: AttachControlOptions | undefined;
    const start = async () => {
      const client = {
        origin: "https://connect.nos.re",
        id: "mobile-1",
        attach: async () => ({ wire: 2, ticket: "t", relay: "wss://connect.nos.re/v2/relay" }),
        resumeMobile: async () => status,
        routes: async () => routes,
        lock: () => {},
        credentials: () => profile.credentials,
        forwardBlock,
        refreshFleet: async () => ({ roster }),
        leaveTab: async () => {},
      } as unknown as ConnectClientLike;
      const session = createNostrekaConnectSession({
        router: createNostrekaHostRouter(),
        profileStore: makeMemoryProfileStore({ profile }).store,
        sentinelStore: makeMemorySentinelStore(true).store,
        ownerBlockStore,
        autoReconnect: false,
        connectFactory: { begin: vi.fn(), restore: async () => client },
        attachControlFn: async (_origin, _info, options) => {
          controlOptions = options;
          return {
            active: true,
            version: 1,
            open: vi.fn(),
            close: vi.fn(),
            hint: vi.fn(),
            probe: vi.fn(),
            subscribe: vi.fn(),
          };
        },
        connectRouteFn: (route, options) => {
          const channel = makeFakeHelloChannel({
            host: { environmentId: `env-${route.host}`, name: route.host },
          });
          Object.defineProperty(channel, "independent", { get: () => channel.active });
          channel.blockDevice = async ({ target }) => {
            expect(saved.map(({ block }) => block.target)).toContain(target);
            sent.push(route.host);
            return true;
          };
          channels.set(route.host, channel);
          queueMicrotask(() => void options?.onopen?.(channel));
          return channel;
        },
      });
      await session.initialize();
      return session;
    };
    const fleet: OfflineFleet = {
      hosts: [],
      devices: {},
      sign: async (target) => ({
        instance: "inst-1",
        owner: profile.credentials.owner!,
        target,
        publicKey: "key",
        signature: `signature-${target}`,
      }),
    };
    const lost = [{ id: "host-lost", name: "Lost laptop" }];
    const listed = (session: NostrekaConnectSession) =>
      session.getSnapshot().authorizedHosts.map((host) => host.hostId);

    const session = await start();
    await vi.waitFor(() => expect(channels.size).toBe(2));
    controlOptions?.onlost?.(1006, {} as ConnectControlLike);
    full = true;
    await expect(session.blockWithoutConnect(fleet, lost)).rejects.toThrow("Keychain unavailable");
    expect(sent).toEqual([]);
    full = false;
    await session.blockWithoutConnect(fleet, lost);
    await vi.waitFor(() => expect(saved[0]?.confirmed).toEqual(["host-draugr"]));
    expect(sent).toEqual(["host-draugr"]);
    expect(channels.get("host-lost")!.active).toBe(false);
    expect(listed(session)).toEqual(["host-draugr"]);
    expect(forwardBlock).not.toHaveBeenCalled();

    // The app restarts. Connect is back but fails once, and still lists the lost computer.
    channels.clear();
    forwardBlock.mockRejectedValueOnce(Object.assign(new Error("Busy"), { status: 503 }));
    const restarted = await start();
    await vi.waitFor(() => expect(forwardBlock).toHaveBeenCalledTimes(1));
    expect(listed(restarted)).toEqual(["host-draugr"]);
    expect([...channels.keys()]).toEqual(["host-draugr"]);
    expect(saved).toHaveLength(1);
    await restarted.reconnect();
    await vi.waitFor(() => expect(saved).toEqual([]));

    // A refusal can come from an older Connect, so only the full list shows that the device is gone.
    forwardBlock.mockClear();
    forwardBlock.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));
    await restarted.blockWithoutConnect(fleet, lost);
    await vi.waitFor(() => expect(forwardBlock).toHaveBeenCalledTimes(1));
    await restarted.refreshFleet();
    expect(saved).toHaveLength(1);
    roster = [{ id: "host-draugr" }];
    await restarted.refreshFleet();
    expect(saved).toEqual([]);
    await restarted.signOut();
    await session.signOut();
  });

  it("defers WebRTC renegotiation across a network change while control is waiting and closes cached browser channels on STUN change", async () => {
    class FakePeer {
      readonly kind = "fake-webrtc-peer";
    }
    const profile = sampleMobileProfile();
    const profileStore = makeMemoryProfileStore({ profile });
    const sentinelStore = makeMemorySentinelStore(true);
    let controlOptions: AttachControlOptions | undefined;
    const control: ConnectControlLike & { waiting: number | null } = {
      active: true,
      version: 1,
      waiting: null,
      open: vi.fn(),
      close: vi.fn(),
      hint: vi.fn(),
      probe: vi.fn(),
      subscribe: vi.fn(),
    };
    const browserTabs = new BrowserTabs();
    let currentStun: string | undefined = "stun:ai.nos.re:3478";
    let statusVersion = 1;
    const hostRelayOnly: Array<boolean> = [];
    const browserOpened: Array<{
      readonly stun: string | undefined;
      readonly close: ReturnType<typeof vi.fn>;
    }> = [];

    const session = createNostrekaConnectSession({
      router: createNostrekaHostRouter(),
      browserTabs,
      profileStore: profileStore.store,
      sentinelStore: sentinelStore.store,
      peerConstructor: FakePeer,
      connectFactory: {
        begin: vi.fn(),
        restore: async () =>
          ({
            origin: "https://connect.nos.re",
            id: "mobile-1",
            name: "Kacper iPhone",
            signIn: {
              id: "mobile-1",
              url: "https://connect.nos.re/sign-in#mobile-1",
              phrase: "a b c d 00001",
            },
            unlocked: false,
            attach: async () => ({
              wire: 2,
              ticket: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
              relay: "wss://connect.nos.re/v2/relay",
            }),
            status: async () => ({
              status: "connected",
              fleet: 1,
              wire: 2,
              version: statusVersion,
              instance: "inst-1",
              salt: "https://connect.nos.re",
              browserSessions: 1,
              ...(currentStun ? { stun: currentStun } : { stunOff: true }),
            }),
            resumeMobile: async () => ({
              status: "connected",
              fleet: 1,
              wire: 2,
              version: statusVersion,
              instance: "inst-1",
              salt: "https://connect.nos.re",
              browserSessions: 1,
              ...(currentStun ? { stun: currentStun } : { stunOff: true }),
            }),
            routes: async () => [
              sampleRoute(currentStun ? { stun: currentStun } : { stun: undefined }),
              sampleRoute({
                id: "route-browser",
                host: "browser-1",
                service: "browser",
                browser: { scope: "owner", generation: 1 },
                ...(currentStun ? { stun: currentStun } : { stun: undefined }),
              }),
            ],
            lock: () => {},
            unlockFleet: vi.fn(),
            credentials: () => profile.credentials,
            authorized: false,
            managementProof: vi.fn(),
            confirmMobile: vi.fn(),
            mobilePeer: vi.fn(),
            changeMobilePeer: vi.fn(),
            allowFleet: vi.fn(),
            mobileProfile: () => profile,
            cancel: vi.fn(async () => {}),
            leaveTab: vi.fn(async () => {}),
          }) satisfies ConnectClientLike,
      },
      attachControlFn: async (_origin, _info, options) => {
        controlOptions = options;
        return control;
      },
      connectRouteFn: (route, options) => {
        if (route.service === "browser") {
          const ch = makeFakeHelloChannel({});
          let closed = false;
          const close = vi.fn(() => {
            if (closed) return;
            closed = true;
            options?.onclose?.(4000);
          });
          ch.close = close;
          ch.send = async (value: unknown) => {
            const req = value as {
              readonly id?: string;
              readonly body?: { readonly op?: string };
            };
            if (req.body?.op === "hello") {
              queueMicrotask(() =>
                ch.onmessage?.({
                  id: req.id,
                  meta: {
                    protocol: 2,
                    browser: "browser-1",
                    scope: "owner",
                    generation: 1,
                    worker: "w-1",
                  },
                }),
              );
            } else if (req.body?.op === "catalog") {
              queueMicrotask(() => ch.onmessage?.({ id: req.id, meta: { tabs: [] } }));
            }
          };
          browserOpened.push({ stun: route.stun, close });
          // Synchronous onopen exercises immediate lifecycle tracking.
          void options?.onopen?.(ch);
          return ch;
        }
        const ch = makeFakeHelloChannel({ host: { environmentId: "env-draugr", name: "Draugr" } });
        ch.relayOnly = (value: boolean) => {
          hostRelayOnly.push(value);
        };
        void options?.onopen?.(ch);
        return ch;
      },
    });

    await session.initialize();
    await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("connected"));

    // While control is waiting, a network change drops direct and waits for control to resume.
    control.waiting = 1_000;
    controlOptions?.onwaiting?.(true, control);
    await session.handleNetworkChange();
    expect(hostRelayOnly).toEqual([true]);

    control.waiting = null;
    controlOptions?.onwaiting?.(false, control);
    expect(hostRelayOnly).toEqual([true, false]);

    // Open a browser channel, then disable STUN: cached browser channel closes so next use reopens without STUN.
    await browserTabs.catalog("browser-1");
    expect(browserOpened).toHaveLength(1);
    expect(browserOpened[0]!.stun).toBe("stun:ai.nos.re:3478");

    currentStun = undefined;
    statusVersion = 2;
    controlOptions?.onchange?.(control);
    await vi.waitFor(() => expect(browserOpened[0]!.close).toHaveBeenCalled());

    await browserTabs.catalog("browser-1");
    expect(browserOpened).toHaveLength(2);
    expect(browserOpened[1]!.stun).toBeUndefined();

    await session.signOut();
  });
});

/** Connect's sockets. While not `alive` they look open and never answer, as after a long sleep. */
function makeConnectSockets() {
  const network = { alive: true };
  /** With `resume`, Connect keeps the endpoint and its channels until `forgotten`. */
  const connect = { resume: undefined as string | undefined, forgotten: false };
  const controls: Array<FakeSocket> = [];
  class FakeSocket {
    readyState = 1;
    bufferedAmount = 0;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    constructor(url: string) {
      if (!url.endsWith("/v2/control")) return;
      controls.push(this);
      queueMicrotask(() => this.onopen?.());
    }
    send(data: string) {
      if (!network.alive) return;
      const message = JSON.parse(data) as {
        ticket?: string;
        resume?: string;
        type?: string;
        challenge?: string;
      };
      if (message.resume && connect.forgotten) {
        queueMicrotask(() => this.onclose?.({ code: 4003 }));
        return;
      }
      const ready = { type: "ready", wire: 2, leaseMs: 15_000, maxFrame: 65_536, version: 1 };
      const answer = message.ticket
        ? { ...ready, resume: connect.resume, resumeMs: 180_000 }
        : message.resume
          ? { ...ready, channels: [] }
          : message.type === "lease"
            ? { type: "lease", channels: [], challenge: message.challenge }
            : null;
      if (answer) queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(answer) }));
    }
    close() {
      this.readyState = 3;
    }
  }
  return { network, connect, controls, WebSocket: FakeSocket as never };
}

describe("NostrekaConnectSession on a weak network", () => {
  it("lists saved hosts before Connect answers, retries on a new network and replaces a silent socket", async () => {
    vi.useFakeTimers();
    try {
      const profile = sampleMobileProfile();
      const status = { status: "connected", version: 1 } as unknown as ConnectStatusResponse;
      const sockets = makeConnectSockets();
      let answers: Array<PromiseWithResolvers<ConnectStatusResponse>> = [];
      const session = createNostrekaConnectSession({
        router: createNostrekaHostRouter(),
        profileStore: makeMemoryProfileStore({
          profile,
          hostHints: { "host-draugr": { environmentId: "env-draugr", name: "Draugr" } },
        }).store,
        sentinelStore: makeMemorySentinelStore(true).store,
        webSocketConstructor: sockets.WebSocket,
        connectFactory: {
          begin: vi.fn(),
          restore: async () =>
            ({
              origin: "https://connect.nos.re",
              attach: async () => ({
                wire: 2,
                ticket: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
                relay: "wss://connect.nos.re/v2/relay",
              }),
              resumeMobile: () => {
                const answer = Promise.withResolvers<ConnectStatusResponse>();
                answers.push(answer);
                return answer.promise;
              },
              routes: async () => [sampleRoute()],
              lock: () => {},
              leaveTab: async () => {},
            }) as unknown as ConnectClientLike,
        },
      });

      const launch = session.initialize();
      await vi.advanceTimersByTimeAsync(0);
      expect(session.getSnapshot()).toMatchObject({
        phase: "connecting",
        authorizedHosts: [{ environmentId: "env-draugr", online: false }],
        tetGrant: { online: false },
      });
      expect(session.getRegistrations()).toHaveLength(1);

      // The first request hangs on the network the phone has left.
      expect(answers).toHaveLength(1);
      const moved = session.retryNow();
      await vi.advanceTimersByTimeAsync(0);
      expect(answers).toHaveLength(2);
      answers[1]!.resolve(status);
      expect(await moved).toBe(true);
      expect(session.getSnapshot().phase).toBe("connected");
      answers[0]!.reject(new Error("Timed out."));
      expect((await launch).resumed).toBe(false);
      expect(session.getSnapshot().phase).toBe("connected");

      await session.handleAppForeground();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sockets.controls).toHaveLength(1);

      answers = [];
      sockets.network.alive = false;
      await session.handleAppForeground();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(answers).toHaveLength(1);
      sockets.network.alive = true;
      answers[0]!.resolve(status);
      await vi.advanceTimersByTimeAsync(0);
      expect(session.getSnapshot().phase).toBe("connected");
      expect(sockets.controls).toHaveLength(2);

      // A Connect that keeps channels gets its next socket without a new sign-in.
      sockets.connect.resume = "secret";
      const attached = session.reconnect();
      await vi.advanceTimersByTimeAsync(0);
      answers.at(-1)!.resolve(status);
      await attached;
      answers = [];
      sockets.network.alive = false;
      sockets.controls.at(-1)!.onclose?.({ code: 1006 });
      expect(session.getSnapshot()).toMatchObject({
        phase: "offline",
        authorizedHosts: [{ online: false }],
      });
      sockets.network.alive = true;
      await vi.advanceTimersByTimeAsync(3_000);
      expect(session.getSnapshot()).toMatchObject({
        phase: "connected",
        authorizedHosts: [{ online: true }],
      });
      expect(answers).toHaveLength(0);

      // Once Connect has forgotten them, only a full reconnect helps.
      sockets.connect.forgotten = true;
      sockets.controls.at(-1)!.onclose?.({ code: 1006 });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(answers).toHaveLength(1);
      answers[0]!.resolve(status);
      await vi.advanceTimersByTimeAsync(0);
      expect(session.getSnapshot().phase).toBe("connected");
      await session.signOut();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Browser tabs", () => {
  // A phone must not wait forever, or offer a tab it cannot open, after a switch in Fleet or with an old Browser.
  it("follows the owner's switch and tells an old Browser apart", async () => {
    const tabs = new BrowserTabs();
    const route = sampleRoute({ host: "browser", service: "browser" });
    const dialed: Array<string> = [];
    const outdated = (
      { id }: ConnectRouteRecord,
      options: ConnectChannelOpenOptions,
    ): ConnectChannelLike => {
      dialed.push(id);
      queueMicrotask(() => options.onclose?.(4000, "upgrade_required"));
      return makeFakeHelloChannel({});
    };
    const remote = {
      browser: "browser",
      worker: "w",
      peer: "host-draugr",
      thread: "t",
      tab: "tab",
    };
    const open = () =>
      new Promise<number>((resolve) => {
        tabs.open(remote as never, "work" as never, {
          open: () => {},
          message: () => {},
          close: resolve,
        });
      });
    expect(tabs.access("browser")).toBe("unsupported");
    expect(tabs.browsers()).toBeNull();
    tabs.sync([sampleRoute()], true, outdated);
    expect(tabs.access("browser")).toBe("denied");
    expect(tabs.browsers()).toEqual([]);
    tabs.sync([sampleRoute(), route], true, outdated);
    expect(tabs.access("browser")).toBe("ready");
    const browsers = tabs.browsers();
    expect(browsers).toEqual(["browser"]);
    // A new list on every update would render the screen that reads it without end.
    tabs.sync([sampleRoute(), route], true, outdated);
    expect(tabs.browsers()).toBe(browsers);
    // 1013 lets the viewer try again, 1006 would ask the work host for fresh access.
    expect(await open()).toBe(1013);
    expect(dialed).toEqual([route.id]);
    expect(tabs.access("browser")).toBe("unsupported");
    tabs.sync([{ ...route, mode: "offline" }], true, outdated);
    expect(tabs.access("browser")).toBe("ready");
    expect(await open()).toBe(1013);
    expect(dialed).toHaveLength(1);
    tabs.sync([sampleRoute()], true, outdated);
    expect(tabs.access("browser")).toBe("denied");
    tabs.clear();
    expect(tabs.access("browser")).toBe("unsupported");
  });
});

describe("createNativeSubtleCrypto WebCrypto compatibility", () => {
  it("copies PBKDF2 input bytes on importKey (safe against caller bytes.fill(0)) and matches Node SubtleCrypto", async () => {
    // Wire our SubtleCrypto wrapper to a backend powered by Node WebCrypto to verify wrapper semantics.
    const nodeSubtle = globalThis.crypto.subtle;
    const backend: NativeCryptoBackend = {
      sha256: async (data) =>
        new Uint8Array(await nodeSubtle.digest("SHA-256", data as BufferSource)),
      pbkdf2Sha256: async (password, salt, iterations, keyLength) => {
        const base = await nodeSubtle.importKey("raw", password as BufferSource, "PBKDF2", false, [
          "deriveBits",
        ]);
        const bits = await nodeSubtle.deriveBits(
          { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
          base,
          keyLength * 8,
        );
        return new Uint8Array(bits);
      },
      hkdfSha256: async (ikm, salt, info, keyLength) => {
        const base = await nodeSubtle.importKey("raw", ikm as BufferSource, "HKDF", false, [
          "deriveBits",
        ]);
        const bits = await nodeSubtle.deriveBits(
          { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource },
          base,
          keyLength * 8,
        );
        return new Uint8Array(bits);
      },
      aesGcmEncrypt: async (key, iv, plaintext, aad) => {
        const aes = await nodeSubtle.importKey("raw", key as BufferSource, "AES-GCM", false, [
          "encrypt",
        ]);
        const out = await nodeSubtle.encrypt(
          {
            name: "AES-GCM",
            iv: iv as BufferSource,
            ...(aad ? { additionalData: aad as BufferSource } : {}),
          },
          aes,
          plaintext as BufferSource,
        );
        return new Uint8Array(out);
      },
      aesGcmDecrypt: async (key, iv, ciphertextWithTag, aad) => {
        const aes = await nodeSubtle.importKey("raw", key as BufferSource, "AES-GCM", false, [
          "decrypt",
        ]);
        const out = await nodeSubtle.decrypt(
          {
            name: "AES-GCM",
            iv: iv as BufferSource,
            ...(aad ? { additionalData: aad as BufferSource } : {}),
          },
          aes,
          ciphertextWithTag as BufferSource,
        );
        return new Uint8Array(out);
      },
      ecdhGenerateKeyPair: async () => {
        const pair = await nodeSubtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
          "deriveBits",
        ]);
        return {
          publicKey: new Uint8Array(await nodeSubtle.exportKey("raw", pair.publicKey)),
          privateKeyPkcs8: new Uint8Array(await nodeSubtle.exportKey("pkcs8", pair.privateKey)),
        };
      },
      ecdhDeriveBits: async (privateKeyPkcs8, publicKeyRaw, bitLength) => {
        const priv = await nodeSubtle.importKey(
          "pkcs8",
          privateKeyPkcs8 as BufferSource,
          { name: "ECDH", namedCurve: "P-256" },
          false,
          ["deriveBits"],
        );
        const pub = await nodeSubtle.importKey(
          "raw",
          publicKeyRaw as BufferSource,
          { name: "ECDH", namedCurve: "P-256" },
          false,
          [],
        );
        return new Uint8Array(
          await nodeSubtle.deriveBits({ name: "ECDH", public: pub }, priv, bitLength),
        );
      },
      ecdsaSignSha256: async (privateKeyPkcs8, data) => {
        const key = await nodeSubtle.importKey(
          "pkcs8",
          privateKeyPkcs8 as BufferSource,
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["sign"],
        );
        return new Uint8Array(
          await nodeSubtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, data as BufferSource),
        );
      },
    };

    const subtle = createNativeSubtleCrypto(backend);
    const passwordBytes = new TextEncoder().encode("correct-horse-battery-staple");
    const salt = new Uint8Array(32).fill(7);
    const baseKey = await subtle.importKey("raw", passwordBytes, "PBKDF2", false, ["deriveKey"]);
    // Mirrors NostrekaConnect.mjs vaultKey(): caller zeroes passwordBytes right after importKey!
    passwordBytes.fill(0);
    const derived = await subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: 1000 },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    expect(derived.extractable).toBe(false);

    const iv = new Uint8Array(12).fill(3);
    const aad = new TextEncoder().encode("nostreka/fleet/1");
    const sealed = await subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      derived,
      new TextEncoder().encode("secret vault"),
    );
    const opened = await subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      derived,
      sealed,
    );
    expect(new TextDecoder().decode(opened)).toBe("secret vault");

    // ECDH P-256 + HKDF key agreement between our wrapper and Node WebCrypto
    const pairA = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    const pairB = await nodeSubtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ]);
    const pubBRaw = await nodeSubtle.exportKey("raw", pairB.publicKey);
    const pubARaw = await subtle.exportKey("raw", pairA.publicKey);

    const importedPubB = await subtle.importKey(
      "raw",
      pubBRaw,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
    const importedPubA = await nodeSubtle.importKey(
      "raw",
      pubARaw,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );

    const sharedA = new Uint8Array(
      await subtle.deriveBits({ name: "ECDH", public: importedPubB }, pairA.privateKey, 256),
    );
    const sharedB = new Uint8Array(
      await nodeSubtle.deriveBits({ name: "ECDH", public: importedPubA }, pairB.privateKey, 256),
    );
    expect(sharedA).toEqual(sharedB);

    // The owner's key was made for ECDH and also signs.
    const signingKey = await subtle.importKey(
      "pkcs8",
      await subtle.exportKey("pkcs8", pairA.privateKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const message = new TextEncoder().encode("block");
    const signature = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, message);
    const verifier = await nodeSubtle.importKey(
      "raw",
      pubARaw,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    expect(
      await nodeSubtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifier, signature, message),
    ).toBe(true);
  });
});
