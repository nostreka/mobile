import {
  nostrekaConnectSession,
  type ConnectSessionSnapshot,
  type NostrekaConnectSession,
} from "./connectSession";
import { createSandboxJsonStore, type SandboxJsonStore } from "./sandboxStore";

/** How long cached content stays readable offline after the last verified connection. */
export const OFFLINE_READING_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface OfflineWindowState {
  /** Wall-clock time of the last verified connection; null when there is none. */
  readonly lastVerifiedAtMs: number | null;
  readonly ageMs: number | null;
  /** Hide cached content and disable stale actions; never delete drafts or the outbox. */
  readonly expired: boolean;
  readonly windowMs: number;
}

export interface OfflineWindowSnapshot {
  /** The Connect session as a whole. */
  readonly session: OfflineWindowState;
  /** Per environment that was verified at least once. Ages are as of this snapshot. */
  readonly environments: ReadonlyMap<string, OfflineWindowState>;
}

export interface OfflineWindowClock {
  readonly wallNow: () => number;
  /** Elapsed time that a wall-clock change cannot move. It may pause while the device sleeps. */
  readonly monotonicNow: () => number;
}

export interface NostrekaOfflineWindowOptions {
  readonly session?: Pick<NostrekaConnectSession, "getSnapshot" | "subscribe">;
  readonly storage?: SandboxJsonStore;
  readonly clock?: OfflineWindowClock;
  readonly windowMs?: number;
}

interface Verification {
  readonly wallMs: number;
  /** On this process's monotonic timeline. */
  readonly monotonicMs: number;
}

const SESSION_KEY = "";
export function confirmedHost(connected: boolean, unconfirmed: boolean) {
  return connected && !unconfirmed;
}
const DIRECT_PREFIX = "\0direct:";
export function verificationKey(id: string, connectionId: string | undefined) {
  return connectionId && !connectionId.startsWith("nostreka-connect:") ? DIRECT_PREFIX + id : id;
}
export const TET_CONTACT_KEY = "\0tet-contact";

const defaultClock: OfflineWindowClock = {
  wallNow: () => Date.now(),
  monotonicNow: () => performance.now(),
};

function storedVerifications(value: unknown): Array<[string, number]> {
  if (typeof value !== "object" || value === null) return [];
  const { version, verifiedAt } = value as { version?: unknown; verifiedAt?: unknown };
  if (version !== 1 || typeof verifiedAt !== "object" || verifiedAt === null) return [];
  return Object.entries(verifiedAt).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]),
  );
}

/**
 * Time since the last verified Connect resume, per environment. The age is the larger of wall and
 * monotonic elapsed time: setting the clock back cannot extend access, and a sleeping device still
 * ages through the wall clock. Only the wall clock spans a restart.
 */
export class NostrekaOfflineWindow {
  readonly windowMs: number;
  readonly #session: Pick<NostrekaConnectSession, "getSnapshot" | "subscribe">;
  readonly #storage: SandboxJsonStore;
  readonly #clock: OfflineWindowClock;
  readonly #listeners = new Set<() => void>();
  #verifications = new Map<string, Verification>();
  #snapshot: OfflineWindowSnapshot;
  #started = false;
  #confirmed = new Set<string>();
  // A load that started before a clear must not restore what the clear removed.
  #generation = 0;
  #expiryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: NostrekaOfflineWindowOptions = {}) {
    this.windowMs = options.windowMs ?? OFFLINE_READING_WINDOW_MS;
    this.#session = options.session ?? nostrekaConnectSession;
    this.#storage = options.storage ?? createSandboxJsonStore("nostreka-offline-window.v1.json");
    this.#clock = options.clock ?? defaultClock;
    this.#snapshot = this.#buildSnapshot();
  }

  /** Loads the last verifications and follows the Connect session. Safe to call repeatedly. */
  start(): void {
    if (this.#started) return;
    this.#started = true;
    void this.#load();
    this.#observe(this.#session.getSnapshot());
    this.#session.subscribe((snapshot) => this.#observe(snapshot));
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.start();
    // Runs before adding the listener: React reads the snapshot again right after subscribing.
    this.refresh();
    this.#listeners.add(listener);
    this.#scheduleExpiry();
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) this.#clearExpiryTimer();
    };
  };

  readonly getSnapshot = (): OfflineWindowSnapshot => this.#snapshot;

  /** Publishes an expiry no timer caught, as while the app slept. Call when it returns to the foreground. */
  refresh(): void {
    if (this.#expiryChanged()) this.#changed();
    else this.#scheduleExpiry();
  }

  recordVerifiedResume(environmentId?: string): void {
    this.#record([environmentId ?? SESSION_KEY]);
  }

  /** Exact as of now; the snapshot's ages are as of its last change. */
  getOfflineWindowState(environmentId?: string): OfflineWindowState {
    return this.#state(this.#verifications.get(environmentId ?? SESSION_KEY));
  }

  updateConfirmedHosts(keys: ReadonlySet<string>) {
    const session = this.#session.getSnapshot();
    const verified = [...keys].filter(
      (key) =>
        !this.#confirmed.has(key) &&
        (key.startsWith(DIRECT_PREFIX) ||
          (session.phase === "connected" &&
            session.authorizedHosts.some((host) => host.environmentId === key && host.online))),
    );
    this.#confirmed = new Set(keys);
    if (verified.length) this.#record(verified);
  }

  #clearConnect(): void {
    this.#generation++;
    for (const key of this.#verifications.keys()) {
      if (!key.startsWith(DIRECT_PREFIX)) this.#verifications.delete(key);
    }
    if (this.#verifications.size) this.#persist();
    else void this.#storage.delete().catch(() => undefined);
    this.#changed();
  }

  #observe(snapshot: ConnectSessionSnapshot): void {
    if (snapshot.phase === "signed-out" || snapshot.phase === "revoked") {
      this.#clearConnect();
      return;
    }
    if (snapshot.phase !== "connected") return;
    this.#forgetRevokedHosts(snapshot);
    // A connected snapshot follows fresh evidence: a resume, a directory update or a host hello.
    this.#record([
      SESSION_KEY,
      ...snapshot.authorizedHosts.flatMap((host) =>
        host.online && host.environmentId !== null && this.#confirmed.has(host.environmentId)
          ? [host.environmentId]
          : [],
      ),
    ]);
  }

  #forgetRevokedHosts(snapshot: ConnectSessionSnapshot) {
    if (snapshot.phase !== "connected") return;
    const authorized = new Set<string | null>(
      snapshot.authorizedHosts.map((host) => host.environmentId),
    );
    for (const key of this.#verifications.keys()) {
      if (
        key !== SESSION_KEY &&
        key !== TET_CONTACT_KEY &&
        !key.startsWith(DIRECT_PREFIX) &&
        !authorized.has(key)
      )
        this.#verifications.delete(key);
    }
  }

  #record(keys: ReadonlyArray<string>): void {
    const verification = {
      wallMs: this.#clock.wallNow(),
      monotonicMs: this.#clock.monotonicNow(),
    };
    for (const key of keys) this.#verifications.set(key, verification);
    this.#changed();
    this.#persist();
  }

  #persist(): void {
    void this.#storage
      .save({
        version: 1,
        verifiedAt: Object.fromEntries(
          Array.from(this.#verifications, ([key, value]) => [key, value.wallMs]),
        ),
      })
      .catch(() => undefined);
  }

  async #load(): Promise<void> {
    const generation = this.#generation;
    const stored = await this.#storage.load().catch(() => null);
    const signedOut = generation !== this.#generation;
    const wallMs = this.#clock.wallNow();
    const monotonicMs = this.#clock.monotonicNow();
    const recordedBeforeLoad = this.#verifications.size > 0;
    let loaded = false;
    for (const [key, recordedAt] of storedVerifications(stored)) {
      // Dated after now: the wall clock moved back, so the record proves nothing.
      if (signedOut && !key.startsWith(DIRECT_PREFIX)) continue;
      if (recordedAt > wallMs || this.#verifications.has(key)) continue;
      this.#verifications.set(key, {
        wallMs: recordedAt,
        monotonicMs: monotonicMs - (wallMs - recordedAt),
      });
      loaded = true;
    }
    if (!loaded) return;
    this.#forgetRevokedHosts(this.#session.getSnapshot());
    this.#changed();
    // A verification recorded while loading was saved without the loaded ones.
    if (signedOut || recordedBeforeLoad) this.#persist();
  }

  #ageMs(verification: Verification): number {
    return Math.max(
      this.#clock.wallNow() - verification.wallMs,
      this.#clock.monotonicNow() - verification.monotonicMs,
    );
  }

  #state(verification: Verification | undefined): OfflineWindowState {
    if (verification === undefined) {
      return { lastVerifiedAtMs: null, ageMs: null, expired: true, windowMs: this.windowMs };
    }
    const ageMs = this.#ageMs(verification);
    return {
      lastVerifiedAtMs: verification.wallMs,
      ageMs,
      expired: ageMs >= this.windowMs,
      windowMs: this.windowMs,
    };
  }

  #buildSnapshot(): OfflineWindowSnapshot {
    const environments = new Map<string, OfflineWindowState>();
    for (const [key, verification] of this.#verifications) {
      if (key !== SESSION_KEY) environments.set(key, this.#state(verification));
    }
    return { session: this.#state(this.#verifications.get(SESSION_KEY)), environments };
  }

  #expiryChanged(): boolean {
    for (const [key, verification] of this.#verifications) {
      const published =
        key === SESSION_KEY ? this.#snapshot.session : this.#snapshot.environments.get(key);
      if (published?.expired !== this.#ageMs(verification) >= this.windowMs) return true;
    }
    return false;
  }

  #changed(): void {
    this.#snapshot = this.#buildSnapshot();
    for (const listener of this.#listeners) listener();
    this.#scheduleExpiry();
  }

  // Publishes a new snapshot when the next verification expires, while anyone is listening.
  #scheduleExpiry(): void {
    this.#clearExpiryTimer();
    if (this.#listeners.size === 0) return;
    let soonest = Number.POSITIVE_INFINITY;
    for (const verification of this.#verifications.values()) {
      const remaining = this.windowMs - this.#ageMs(verification);
      if (remaining > 0) soonest = Math.min(soonest, remaining);
    }
    if (!Number.isFinite(soonest)) return;
    this.#expiryTimer = setTimeout(() => {
      this.#expiryTimer = null;
      this.#changed();
    }, soonest);
  }

  #clearExpiryTimer(): void {
    if (this.#expiryTimer === null) return;
    clearTimeout(this.#expiryTimer);
    this.#expiryTimer = null;
  }
}

export const nostrekaOfflineWindow = new NostrekaOfflineWindow();
