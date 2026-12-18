import { describe, expect, it, vi } from "vite-plus/test";

import type { ConnectSessionSnapshot } from "./connectSession";
import { hostReadingState } from "./shell";
import {
  confirmedHost,
  verificationKey,
  NostrekaOfflineWindow,
  TET_CONTACT_KEY,
} from "./offlineWindow";
import type { SandboxJsonStore } from "./sandboxStore";

const HOUR = 60 * 60 * 1000;
const WINDOW = 24 * HOUR;

function makeClock() {
  const clock = {
    wall: 1_000 * HOUR,
    monotonic: 5_000,
    wallNow: () => clock.wall,
    monotonicNow: () => clock.monotonic,
  };
  return clock;
}

function makeSession(phase: ConnectSessionSnapshot["phase"]) {
  let current: ConnectSessionSnapshot = {
    phase,
    signIn: null,
    availableHosts: [],
    authorizedHosts: [],
    tetGrant: null,
    lastError: null,
  };
  const listeners = new Set<(snapshot: ConnectSessionSnapshot) => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener: (snapshot: ConnectSessionSnapshot) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    emit(patch: Partial<ConnectSessionSnapshot>) {
      current = { ...current, ...patch };
      for (const listener of listeners) listener(current);
    },
  };
}

function makeMemoryStorage(initial: unknown = null) {
  let value = initial;
  const store: SandboxJsonStore = {
    load: async () => value,
    save: async (next) => {
      value = structuredClone(next);
    },
    delete: async () => {
      value = null;
    },
  };
  return {
    store,
    get value() {
      return value;
    },
  };
}

const nextChange = (offline: NostrekaOfflineWindow) =>
  new Promise<void>((resolve) => {
    const unsubscribe = offline.subscribe(() => {
      unsubscribe();
      resolve();
    });
  });

const hostGrant = (environmentId: string, online: boolean) =>
  ({
    hostId: environmentId,
    routeId: `route-${environmentId}`,
    name: environmentId,
    environmentId,
    httpBaseUrl: "https://host.remote.invalid",
    wsBaseUrl: "wss://host.remote.invalid",
    online,
  }) as ConnectSessionSnapshot["authorizedHosts"][number];

describe("NostrekaOfflineWindow", () => {
  it("expires a disconnected pair and a still-connected socket awaiting wake confirmation at 86400001 ms", async () => {
    const clock = makeClock();
    const session = makeSession("connected");
    const storage = makeMemoryStorage();
    const offline = new NostrekaOfflineWindow({ session, storage: storage.store, clock });
    const pair = verificationKey("a", "pair-1");
    const hosts = [hostGrant("b", true)];
    offline.start();
    session.emit({ authorizedHosts: hosts });
    offline.updateConfirmedHosts(new Set([pair, "b"]));
    expect(offline.getOfflineWindowState("b").expired).toBe(false);
    const confirmed = confirmedHost(true, true);
    offline.updateConfirmedHosts(new Set(confirmed ? ["b"] : []));
    clock.wall += 86_400_001;
    session.emit({ authorizedHosts: hosts });
    const snapshot = offline.getSnapshot();
    expect(hostReadingState(snapshot, false, "a", "pair-1", false, undefined)).toBe("expired");
    expect(hostReadingState(snapshot, true, "b", "nostreka-connect:b", confirmed, true)).toBe(
      "expired",
    );
    offline.updateConfirmedHosts(new Set([pair, "b"]));
    session.emit({ phase: "signed-out", authorizedHosts: [] });
    const restored = new NostrekaOfflineWindow({ session, storage: storage.store, clock });
    await nextChange(restored);
    expect(hostReadingState(restored.getSnapshot(), false, "a", "pair-1", false, undefined)).toBe(
      "cached",
    );
    expect(restored.getOfflineWindowState("b").expired).toBe(true);
    clock.wall += 86_400_001;
    restored.refresh();
    expect(hostReadingState(restored.getSnapshot(), false, "a", "pair-1", false, undefined)).toBe(
      "expired",
    );
  });

  it("expires the Tet contact even as the work host keeps verifying the session", () => {
    const clock = makeClock();
    const session = makeSession("connected");
    const offline = new NostrekaOfflineWindow({
      session,
      storage: makeMemoryStorage().store,
      clock,
    });
    offline.start();
    offline.recordVerifiedResume(TET_CONTACT_KEY);
    clock.wall += WINDOW + 1;
    session.emit({ authorizedHosts: [hostGrant("host", true)] });
    expect(offline.getSnapshot().session.expired).toBe(false);
    expect(offline.getSnapshot().environments.get(TET_CONTACT_KEY)?.expired).toBe(true);
    offline.recordVerifiedResume(TET_CONTACT_KEY);
    expect(offline.getSnapshot().environments.get(TET_CONTACT_KEY)?.expired).toBe(false);
  });

  it("does not restore access to a revoked host when the remaining host goes offline", () => {
    const session = makeSession("connected");
    const offline = new NostrekaOfflineWindow({
      session,
      storage: makeMemoryStorage().store,
      clock: makeClock(),
    });
    offline.start();
    offline.updateConfirmedHosts(new Set(["a", "b"]));
    session.emit({ authorizedHosts: [hostGrant("a", true), hostGrant("b", true)] });
    session.emit({ authorizedHosts: [hostGrant("a", false)] });
    session.emit({ phase: "offline" });
    expect(offline.getOfflineWindowState("a").expired).toBe(false);
    expect(offline.getOfflineWindowState("b").expired).toBe(true);
  });

  it("ages by the longer of wall and monotonic time, so moving the clock cannot extend access", () => {
    const clock = makeClock();
    const session = makeSession("connecting");
    const storage = makeMemoryStorage();
    const offline = new NostrekaOfflineWindow({ session, storage: storage.store, clock });
    offline.start();

    offline.updateConfirmedHosts(new Set(["env-a"]));
    session.emit({
      phase: "connected",
      authorizedHosts: [hostGrant("env-a", true), hostGrant("env-b", false)],
    });
    const verifiedAt = clock.wall;
    expect(storage.value).toEqual({
      version: 1,
      verifiedAt: { "": verifiedAt, "env-a": verifiedAt },
    });
    expect(offline.getOfflineWindowState("env-b")).toEqual({
      lastVerifiedAtMs: null,
      ageMs: null,
      expired: true,
      windowMs: WINDOW,
    });

    session.emit({ phase: "offline" });
    // 23 hours pass while the device clock is set 10 hours back.
    clock.monotonic += 23 * HOUR;
    clock.wall -= 10 * HOUR;
    expect(offline.getOfflineWindowState("env-a")).toEqual({
      lastVerifiedAtMs: verifiedAt,
      ageMs: 23 * HOUR,
      expired: false,
      windowMs: WINDOW,
    });
    clock.monotonic += HOUR;
    expect(offline.getOfflineWindowState("env-a").expired).toBe(true);
    expect(offline.getOfflineWindowState().expired).toBe(true);

    // A sleeping device pauses the monotonic clock; the wall clock still ages the record.
    offline.recordVerifiedResume("env-a");
    clock.wall += 25 * HOUR;
    clock.monotonic += 1_000;
    expect(offline.getOfflineWindowState("env-a")).toMatchObject({
      ageMs: 25 * HOUR,
      expired: true,
    });
  });

  it("publishes an expiry that passed with no timer running on refresh and on subscribe", () => {
    const clock = makeClock();
    const offline = new NostrekaOfflineWindow({
      session: makeSession("offline"),
      storage: makeMemoryStorage().store,
      clock,
    });
    offline.start();

    // No listener, so no expiry timer: as when the app slept through the expiry.
    offline.recordVerifiedResume();
    clock.wall += 25 * HOUR;
    offline.refresh();
    expect(offline.getSnapshot().session.expired).toBe(true);

    offline.recordVerifiedResume();
    clock.wall += 25 * HOUR;
    const listener = vi.fn();
    const unsubscribe = offline.subscribe(listener);
    expect(offline.getSnapshot().session.expired).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("restores a stored verification only if it predates the wall clock, and clears on sign-out", async () => {
    const clock = makeClock();
    const storage = makeMemoryStorage({
      version: 1,
      verifiedAt: { "": clock.wall - 2 * HOUR, "env-a": clock.wall + HOUR },
    });
    const session = makeSession("offline");
    const offline = new NostrekaOfflineWindow({ session, storage: storage.store, clock });

    await nextChange(offline);
    expect(offline.getSnapshot().session).toMatchObject({ ageMs: 2 * HOUR, expired: false });
    // Recorded after "now": the clock was moved back since, so it proves nothing.
    expect(offline.getOfflineWindowState("env-a")).toMatchObject({
      lastVerifiedAtMs: null,
      expired: true,
    });

    // After the restart the monotonic clock keeps counting even if the wall clock stands still.
    clock.monotonic += 22 * HOUR;
    expect(offline.getOfflineWindowState().expired).toBe(true);

    session.emit({ phase: "signed-out" });
    expect(offline.getOfflineWindowState()).toMatchObject({
      lastVerifiedAtMs: null,
      expired: true,
    });
    expect(storage.value).toBeNull();
  });
});
