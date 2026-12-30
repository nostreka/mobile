import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  type PlatformConnectionRegistration,
} from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { nostrekaBrowserTabs, type BrowserTabs } from "./browserTabs";
import { ComputerManagement } from "./computerManagement";
import { directTcpChannel } from "./connect/channel.mjs";
import { attachControl } from "./connect/control.mjs";
import {
  dialDirectAttach,
  dialDirectOpen,
  isDirectTcpAvailable,
  isLocalNetworkDeniedError,
  parseCustomAddress,
} from "./connect/direct-tcp.mjs";
import type {
  DirectAddress,
  DirectAttachResult,
  DirectDialOptions,
  DirectOpenResult,
} from "./connect/direct-tcp.d.mts";
import { saveTraffic } from "./traffic";
import type {
  AttachControlOptions,
  ConnectAttachInfo,
  ControlWebSocketConstructor,
} from "./connect/control.d.mts";
import { Connect, phraseKind } from "./connect/NostrekaConnect.mjs";
import {
  canUseStrongBiometrics,
  clearPhoneKey,
  currentPhoneBiometry,
  loadPhoneKeyMetadata,
  readPhoneKey,
  savePhoneKey,
  type PhoneKeyBiometry,
  type PhoneKeyReadResult,
  type StoredPhoneKey,
} from "./fleetPhoneKey";
import type {
  AddFleetHostInput,
  ConnectCredentials,
  ConnectMobileProfile,
  ConnectSignInInfo,
  ConnectStatusResponse,
  ConnectUnlockResult,
  FleetDeviceMeta,
  FleetHostPin,
  FleetInspectHostResult,
  FleetPersonContact,
  FleetPhraseKind,
  FleetRolesState,
  FleetViewResult,
  MobileHostPin,
  OfflineFleet,
  PassphraseChange,
  PassphraseChangeResult,
  PhoneAddRequest,
  SaveBrowserAccessInput,
  SaveFleetRolesInput,
} from "./connect/NostrekaConnect.d.mts";
import { connectRoute, decode, encode as encodeBase64Url } from "./connect/transport.mjs";
import type {
  ConnectChannelLike,
  ConnectChannelOpenOptions,
  ConnectChannelPath,
  ConnectControlLike,
  ConnectRouteRecord,
} from "./connect/transport.d.mts";
import { getConnectPeerConnectionConstructor, type ConnectPeerConstructor } from "./connectPeer";
import { getConnectWebSocketConstructor } from "./connectWebSocket";
import { renewConnectConnection } from "./connectRequest";
import { installNostrekaWebCrypto } from "./crypto";
import {
  hostHttpBaseUrl,
  hostWsBaseUrl,
  nostrekaHostRouter,
  type NostrekaHostRouter,
} from "./hostRouter";
import {
  createExpoOwnerBlockStore,
  OwnerBlocks,
  type OwnerBlockStore,
  type PendingOwnerBlock,
} from "./ownerBlocks";
import { nostrekaStorageRoutes, type StorageRoutes } from "./storageRoutes";

const MOBILE_PROFILE_KEYCHAIN_KEY = "nostreka.connect.mobile-profile.v1";
const INSTALL_SENTINEL_FILENAME = "nostreka-connect-install-sentinel.v1";
const RECONNECT_BASE_DELAY_MS = 1_500;
// Short, because every attempt that falls into a moment of signal counts.
const RECONNECT_MAX_DELAY_MS = 5_000;
const RECONNECT_AFTER_LOSS_MS = 250;
/** A connection that lasted this long starts the retries over when it drops. */
const STABLE_CONNECTION_MS = 30_000;
const WAKE_PROBE_TIMEOUT_MS = 3_000;
/** The first limit for a retry's opening request. It doubles, so a slow network still gets through. */
const RETRY_REQUEST_TIMEOUT_MS = 6_000;
const OWNER_BLOCK_RETRY_MS = 30_000;

export type ConnectSessionPhase =
  | "idle"
  | "signed-out"
  | "awaiting-sign-in"
  | "awaiting-unlock"
  | "unlocked"
  | "connecting"
  | "connected"
  | "offline"
  | "revoked";

export interface AuthorizedConnectHost {
  readonly hostId: string;
  readonly routeId: string;
  readonly name: string;
  readonly environmentId: EnvironmentId | null;
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly online: boolean;
  /** How the open channel reaches the computer; null while there is none. */
  readonly path: ConnectChannelPath | null;
  /** Set while Connect refuses to relay; `until` is null when it gave no time. */
  readonly relayLimit: { readonly until: number | null } | null;
  /** Whether the computer takes dictation from this person, as it said when last connected. */
  readonly dictation: boolean;
  /** Whether the computer reads thread files and Git changes over Connect for this device. */
  readonly threadRead?: boolean;
}

export interface AuthorizedTetGrant {
  readonly hostId: string;
  readonly routeId: string;
  readonly name: string;
  readonly owner: string | null;
  readonly homeEnvironmentId: string | null;
  readonly online: boolean;
}

export interface ManagedComputer {
  readonly runsAgents: boolean;
  readonly hostId: string;
  readonly name: string;
  readonly routeId?: string;
  readonly status: "online" | "offline" | "confirm" | "withdrawn" | "blocked" | "update";
}

export interface ConnectSessionSnapshot {
  readonly computers?: readonly ManagedComputer[];
  /** Why this phone has to ask for the Fleet passphrase, see `phraseNeeds` in Connect. */
  readonly phraseNeeds?: readonly string[];
  readonly phase: ConnectSessionPhase;
  readonly signIn: ConnectSignInInfo | null;
  readonly canStartNewFleet?: boolean;
  readonly authorizedHosts: ReadonlyArray<AuthorizedConnectHost>;
  readonly tetGrant: AuthorizedTetGrant | null;
  /** After a revocation, a `msg()` reason to show; otherwise a diagnostic in English. */
  readonly lastError: string | null;
  /** Set with the phase "revoked" when the session ended from lack of use. */
  readonly idle?: true;
  readonly directoryVersion?: number | string | null;
  /** True when iOS refused a local network direct connection; cleared once LAN succeeds. */
  readonly localNetworkDenied?: boolean;
}

export interface PersistedDirectHostConfig {
  readonly enabled?: boolean;
  readonly custom?: string;
  readonly learned?: ReadonlyArray<DirectAddress>;
  readonly lastWorked?: DirectAddress | null;
}

export interface DirectHostView {
  readonly enabled: boolean;
  readonly custom: string;
  readonly learned: ReadonlyArray<DirectAddress>;
}

export interface PersistedHostEnvironmentHint {
  readonly environmentId: string;
  readonly name: string;
}

export interface PersistedMobileProfileRecord {
  readonly profile: ConnectMobileProfile & { readonly pairingId?: string };
  readonly hostHints?: Readonly<Record<string, PersistedHostEnvironmentHint>>;
  /** Unix ms of the last use that Connect counts. */
  readonly lastUsed?: number;
  /** Hosts without management, so a launch without a network does not list them. */
  readonly contactOnly?: ReadonlyArray<string>;
  /** Permanent device grants kept locally so LAN/tailnet connects without Connect. */
  readonly directGrants?: ReadonlyArray<ConnectRouteRecord>;
  /** Learned and custom direct addresses per host, plus per-host direct toggle. */
  readonly directHosts?: Readonly<Record<string, PersistedDirectHostConfig>>;
}

export interface SecureProfileStore {
  load(): Promise<PersistedMobileProfileRecord | null>;
  save(record: PersistedMobileProfileRecord): Promise<void>;
  delete(): Promise<void>;
}

export interface InstallSentinelStore {
  exists(): Promise<boolean>;
  write(): Promise<void>;
}

export interface PhoneKeyStatus {
  readonly enabled: boolean;
  readonly canUseBiometrics: boolean;
  readonly biometry: PhoneKeyBiometry;
}

export type PhoneKeyUnlock = PhoneKeyReadResult["status"] | "passphrase-changed";
/** `changed-key-off` means that the passphrase is new but this phone could not keep its key. */
export type PassphraseResetResult = PassphraseChangeResult | "changed-key-off";

export interface ConnectClientLike {
  readonly origin: string;
  readonly id: string;
  readonly name: string;
  readonly signIn: ConnectSignInInfo;
  readonly unlocked: boolean;
  attach(signal?: AbortSignal): Promise<ConnectAttachInfo>;
  status(
    signal?: AbortSignal,
    options?: { readonly version?: string | number; readonly wait?: boolean; readonly summary?: 1 },
  ): Promise<ConnectStatusResponse | null>;
  lock(): void;
  unlockFleet(passphrase: string, signal?: AbortSignal): Promise<ConnectUnlockResult>;
  readonly startNewFleet?: Connect["startNewFleet"];
  readonly restoreFleet?: Connect["restoreFleet"];
  readonly showMoveCode?: Connect["showMoveCode"];
  readonly nextMoveCode?: Connect["nextMoveCode"];
  readonly checkMoves?: Connect["checkMoves"];
  readonly hideMoveCode?: Connect["hideMoveCode"];
  readonly exportPhoneKey?: Connect["exportPhoneKey"];
  readonly unlockFleetWithPhoneKey?: Connect["unlockFleetWithPhoneKey"];
  readonly setPhoneKeyStatus?: Connect["setPhoneKeyStatus"];
  readonly approveScannedDevice?: Connect["approveScannedDevice"];
  readonly changeFleetPassphrase?: Connect["changeFleetPassphrase"];
  readonly checkFleetPassphraseChange?: Connect["checkFleetPassphraseChange"];
  readonly phraseKind?: Connect["phraseKind"];
  readonly authorized: boolean;
  readonly canManageFleet?: boolean;
  readonly managementProof: Connect["managementProof"];
  readonly confirmMobile: Connect["confirmMobile"];
  readonly confirmFleet?: Connect["confirmFleet"];
  readonly phraseNeeds?: Connect["phraseNeeds"];
  readonly refreshFleet?: Connect["refreshFleet"];
  readonly fleetView?: Connect["fleetView"];
  readonly syncSessionRoutes?: Connect["syncSessionRoutes"];
  readonly inspectFleetHost?: Connect["inspectFleetHost"];
  readonly addFleetHost?: Connect["addFleetHost"];
  readonly grantComputers?: Connect["grantComputers"];
  readonly setFleetDevice?: Connect["setFleetDevice"];
  readonly removeFleetDevice?: Connect["removeFleetDevice"];
  readonly removeComputer?: Connect["removeComputer"];
  readonly saveFleetRoles?: Connect["saveFleetRoles"];
  readonly reconcileFleetRoles?: Connect["reconcileFleetRoles"];
  readonly saveBrowserAccess?: Connect["saveBrowserAccess"];
  readonly personContacts?: Connect["personContacts"];
  readonly withdrawPerson?: Connect["withdrawPerson"];
  readonly mobilePeer: Connect["mobilePeer"];
  readonly changeMobilePeer: Connect["changeMobilePeer"];
  readonly allowFleet: Connect["allowFleet"];
  readonly refreshOfflineVault?: Connect["refreshOfflineVault"];
  readonly openOfflineFleet?: Connect["openOfflineFleet"];
  readonly forwardBlock?: Connect["forwardBlock"];
  credentials(): ConnectCredentials;
  mobileProfile(): ConnectMobileProfile;
  resumeMobile(
    hosts: ReadonlyArray<MobileHostPin>,
    signal?: AbortSignal,
  ): Promise<ConnectStatusResponse>;
  routes(status: ConnectStatusResponse): Promise<Array<ConnectRouteRecord>>;
  cancel(): Promise<unknown>;
  leaveTab(): Promise<unknown>;
}

export interface ConnectFactory {
  begin(server: string, name: string, signal?: AbortSignal): Promise<ConnectClientLike>;
  restore(credentials: ConnectCredentials): Promise<ConnectClientLike>;
}

export interface ConnectPush {
  connect(profile: { credentials: ConnectCredentials; pairingId: string }): void;
  clear(credentials?: ConnectCredentials): Promise<void>;
}

export interface NostrekaConnectSessionOptions {
  readonly router?: NostrekaHostRouter;
  readonly storage?: StorageRoutes;
  readonly browserTabs?: BrowserTabs;
  readonly profileStore?: SecureProfileStore;
  readonly sentinelStore?: InstallSentinelStore;
  readonly ownerBlockStore?: OwnerBlockStore;
  readonly connectFactory?: ConnectFactory;
  readonly attachControlFn?: (
    origin: string,
    info: ConnectAttachInfo,
    options?: AttachControlOptions,
  ) => Promise<ConnectControlLike>;
  readonly connectRouteFn?: (
    route: ConnectRouteRecord,
    options?: ConnectChannelOpenOptions,
  ) => ConnectChannelLike;
  readonly dialDirectOpenFn?: (
    addr: DirectAddress,
    route: ConnectRouteRecord,
    clientHello: Record<string, unknown>,
    options?: DirectDialOptions,
  ) => Promise<DirectOpenResult>;
  readonly dialDirectAttachFn?: (
    addr: DirectAddress,
    route: ConnectRouteRecord,
    token: string,
    options?: DirectDialOptions,
  ) => Promise<DirectAttachResult>;
  readonly webSocketConstructor?: ControlWebSocketConstructor;
  readonly peerConstructor?: ConnectPeerConstructor | null;
  readonly autoReconnect?: boolean;
}

export interface BeginPairingOptions {
  readonly serverUrl: string;
  readonly deviceName: string;
  readonly signal?: AbortSignal;
}

export interface InitializeResult {
  readonly resumed: boolean;
  readonly wipedStaleKeychain: boolean;
  readonly phase: ConnectSessionPhase;
}

// Connect deletes a session after 30 days without use and then answers as if it was revoked, so the
// phone tells the two apart. Connect notes use at most once an hour, so its clock can be that much ahead.
const IDLE_SIGN_OUT_MS = (30 * 24 - 1) * 60 * 60 * 1000;

function randomId(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(24)));
}

export function isEmptyFleetError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && error.code === "no-fleet-host"
  );
}

function isBlockedDeviceError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  return (error as { readonly code?: unknown }).code === "blocked";
}

function isExplicitRevocationClose(code?: number, reason?: string): boolean {
  return code === 4003 || reason === "revoked";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const PATH_RANK: Readonly<Record<ConnectChannelPath, number>> = {
  lan: 4,
  tailnet: 3,
  direct: 2,
  relay: 1,
};

function isDirectGrantEligible(route: ConnectRouteRecord): boolean {
  return (
    route.side === "device" &&
    route.web !== true &&
    route.expires === undefined &&
    (route.service === "host" || route.service === "tet" || route.service === "storage")
  );
}

function sanitizeDirectAddresses(list: unknown): Array<DirectAddress> {
  if (!Array.isArray(list)) return [];
  const out: Array<DirectAddress> = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof (item as { host?: unknown }).host !== "string" ||
      !(item as { host: string }).host ||
      typeof (item as { port?: unknown }).port !== "number" ||
      !Number.isInteger((item as { port: number }).port) ||
      (item as { port: number }).port < 1 ||
      (item as { port: number }).port > 65535 ||
      ((item as { kind?: unknown }).kind !== "lan" &&
        (item as { kind?: unknown }).kind !== "tailnet")
    ) {
      continue;
    }
    const addr = item as DirectAddress;
    const key = `${addr.host}:${String(addr.port)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ host: addr.host, port: addr.port, kind: addr.kind });
  }
  return out;
}

function sameDirectAddresses(
  a: ReadonlyArray<DirectAddress> | undefined,
  b: ReadonlyArray<DirectAddress>,
): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.host !== b[i]!.host || a[i]!.port !== b[i]!.port || a[i]!.kind !== b[i]!.kind) {
      return false;
    }
  }
  return true;
}

type DirectoryRoute = Pick<ConnectRouteRecord, "id" | "host" | "mode">;

interface RegisteredRouteSlot {
  readonly route: ConnectRouteRecord;
  readonly control: ConnectControlLike | null;
}

function sameRouteSlot(
  previous: RegisteredRouteSlot | undefined,
  route: ConnectRouteRecord,
  control: ConnectControlLike | null,
): boolean {
  return (
    previous !== undefined &&
    previous.control === control &&
    previous.route.id === route.id &&
    previous.route.token === route.token &&
    previous.route.secret === route.secret &&
    previous.route.mode === route.mode &&
    previous.route.stun === route.stun
  );
}

function isStaleDirectoryVersion(
  incoming: number | string | undefined,
  lastApplied: number | string | null,
): boolean {
  if (incoming === undefined || lastApplied === null) return false;
  const incomingNum = typeof incoming === "number" ? incoming : Number(incoming);
  const lastNum = typeof lastApplied === "number" ? lastApplied : Number(lastApplied);
  if (Number.isFinite(incomingNum) && Number.isFinite(lastNum)) {
    return incomingNum < lastNum;
  }
  return false;
}

function registrationSignature(registration: PlatformConnectionRegistration): string {
  if (registration._tag !== "BearerConnectionRegistration") {
    return `${registration._tag}:${registration.target.environmentId}`;
  }
  const token =
    registration.credential._tag === "BearerConnectionCredential"
      ? registration.credential.token
      : registration.credential.accessToken;
  return [
    registration._tag,
    registration.target.connectionId,
    registration.target.environmentId,
    registration.profile.label,
    registration.profile.httpBaseUrl,
    registration.profile.wsBaseUrl,
    token,
  ].join("|");
}

function sameRegistrations(
  a: ReadonlyArray<PlatformConnectionRegistration>,
  b: ReadonlyArray<PlatformConnectionRegistration>,
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (registrationSignature(a[i]!) !== registrationSignature(b[i]!)) return false;
  }
  return true;
}

function createExpoSecureProfileStore(): SecureProfileStore {
  return {
    async load() {
      const SecureStore = await import("expo-secure-store");
      const raw = await SecureStore.getItemAsync(MOBILE_PROFILE_KEYCHAIN_KEY, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw) as PersistedMobileProfileRecord;
        if (!parsed?.profile?.credentials || !Array.isArray(parsed.profile.hosts)) {
          return null;
        }
        return parsed;
      } catch {
        return null;
      }
    },
    async save(record) {
      const SecureStore = await import("expo-secure-store");
      await SecureStore.setItemAsync(MOBILE_PROFILE_KEYCHAIN_KEY, JSON.stringify(record), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    },
    async delete() {
      const SecureStore = await import("expo-secure-store");
      await SecureStore.deleteItemAsync(MOBILE_PROFILE_KEYCHAIN_KEY, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    },
  };
}

function createExpoInstallSentinelStore(): InstallSentinelStore {
  return {
    async exists() {
      const { File, Paths } = await import("expo-file-system");
      const file = new File(Paths.document, INSTALL_SENTINEL_FILENAME);
      return file.exists;
    },
    async write() {
      const { File, Paths } = await import("expo-file-system");
      const file = new File(Paths.document, INSTALL_SENTINEL_FILENAME);
      file.create({ overwrite: true });
      await file.write(JSON.stringify({ installedAt: Date.now() }));
    },
  };
}

const defaultConnectFactory: ConnectFactory = {
  begin: (server, name, signal) => Connect.begin(server, name, signal),
  restore: (credentials) => Connect.restore(credentials),
};

export class NostrekaConnectSession {
  readonly #router: NostrekaHostRouter;
  readonly #storage: StorageRoutes;
  readonly #browserTabs: BrowserTabs;
  readonly #profileStore: SecureProfileStore;
  readonly #sentinelStore: InstallSentinelStore;
  readonly ownerBlocks: OwnerBlocks;
  readonly #connectFactory: ConnectFactory;
  readonly #attachControl: (
    origin: string,
    info: ConnectAttachInfo,
    options?: AttachControlOptions,
  ) => Promise<ConnectControlLike>;
  readonly #connectRoute: (
    route: ConnectRouteRecord,
    options?: ConnectChannelOpenOptions,
  ) => ConnectChannelLike;
  readonly #dialDirectOpen: (
    addr: DirectAddress,
    route: ConnectRouteRecord,
    clientHello: Record<string, unknown>,
    options?: DirectDialOptions,
  ) => Promise<DirectOpenResult>;
  readonly #dialDirectAttach: (
    addr: DirectAddress,
    route: ConnectRouteRecord,
    token: string,
    options?: DirectDialOptions,
  ) => Promise<DirectAttachResult>;
  readonly #customDirectDialer: boolean;
  readonly #webSocketConstructor?: ControlWebSocketConstructor;
  readonly #peerConstructor?: ConnectPeerConstructor | null;
  readonly #autoReconnect: boolean;

  readonly #listeners = new Set<(snapshot: ConnectSessionSnapshot) => void>();
  readonly #registrationListeners = new Set<
    (registrations: ReadonlyArray<PlatformConnectionRegistration>) => void
  >();

  #snapshot: ConnectSessionSnapshot = {
    phase: "idle",
    signIn: null,
    authorizedHosts: [],
    tetGrant: null,
    lastError: null,
  };

  #registrations: ReadonlyArray<PlatformConnectionRegistration> = [];
  #initialization: Promise<InitializeResult> | undefined;
  #profileWrites = Promise.resolve();
  #pendingClient: ConnectClientLike | null = null;
  #passphraseReset: PassphraseChange | null = null;
  #approval: {
    profile: PersistedMobileProfileRecord["profile"];
    status: ConnectStatusResponse;
  } | null = null;
  #activeClient: ConnectClientLike | null = null;
  #activeProfile: PersistedMobileProfileRecord["profile"] | null = null;
  #hostHints = new Map<string, PersistedHostEnvironmentHint>();
  #hostTokens = new Map<string, string>();
  #supportsManagement = false;
  #phraseNeeds: readonly string[] = [];
  readonly #blockedComputers = new Set<string>();
  #contactOnly: ReadonlyArray<string> = [];
  readonly #management = new Map<
    string,
    RegisteredRouteSlot & {
      abort: AbortController;
      shared?: { panel: Promise<ComputerManagement>; controller: AbortController; readers: number };
    }
  >();
  #activeRoutes = new Map<string, ConnectRouteRecord>();
  #directGrants = new Map<string, ConnectRouteRecord>();
  #directHosts = new Map<string, PersistedDirectHostConfig>();
  #upgradingRoutes = new Set<string>();
  #localNetworkDenied = false;
  #openingChannels = new Set<ConnectChannelLike>();
  #openChannels = new Set<ConnectChannelLike>();
  readonly #channelHosts = new WeakMap<ConnectChannelLike, string>();
  #forwardingBlocks = false;
  #blockRetryTimer: ReturnType<typeof setTimeout> | null = null;
  #pausedDirectChannels = new WeakSet<ConnectChannelLike>();
  readonly #routeChannels = new Map<string, ConnectChannelLike>();
  #backgrounded = false;
  #hostPaths = new Map<string, ConnectChannelPath>();
  #dictationHosts = new Set<string>();
  #threadReadHosts = new Set<string>();
  #relayLimits = new Map<string, { readonly until: number | null }>();
  #registeredHostSlots = new Map<string, RegisteredRouteSlot>();
  #registeredTetSlot: RegisteredRouteSlot | null = null;
  #registeredStorageSlots = new Map<string, RegisteredRouteSlot>();
  #control: ConnectControlLike | null = null;
  #controlAbortController: AbortController | null = null;
  #lastAppliedVersion: number | string | null = null;
  #directoryRefreshInFlight = false;
  #directoryRefreshDirty = false;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #reconnectAttempt = 0;
  #connectedAt = 0;
  #lastUsed = 0;
  #generation = 0;
  /** Changes when every channel ends, unlike the generation of each connection to Connect. */
  #epoch = 0;

  readonly registrationsStream: Stream.Stream<ReadonlyArray<PlatformConnectionRegistration>>;

  constructor(options: NostrekaConnectSessionOptions = {}) {
    this.#router = options.router ?? nostrekaHostRouter;
    this.#storage = options.storage ?? nostrekaStorageRoutes;
    this.#browserTabs = options.browserTabs ?? nostrekaBrowserTabs;
    this.#profileStore = options.profileStore ?? createExpoSecureProfileStore();
    this.#sentinelStore = options.sentinelStore ?? createExpoInstallSentinelStore();
    this.ownerBlocks = new OwnerBlocks(options.ownerBlockStore ?? createExpoOwnerBlockStore());
    this.#connectFactory = options.connectFactory ?? defaultConnectFactory;
    this.#attachControl = options.attachControlFn ?? attachControl;
    this.#connectRoute = options.connectRouteFn ?? connectRoute;
    this.#dialDirectOpen = options.dialDirectOpenFn ?? dialDirectOpen;
    this.#dialDirectAttach = options.dialDirectAttachFn ?? dialDirectAttach;
    this.#customDirectDialer =
      options.dialDirectOpenFn !== undefined || options.dialDirectAttachFn !== undefined;
    if (options.webSocketConstructor !== undefined) {
      this.#webSocketConstructor = options.webSocketConstructor;
    }
    if (options.peerConstructor !== undefined) {
      this.#peerConstructor = options.peerConstructor;
    }
    this.#autoReconnect = options.autoReconnect !== false;

    this.registrationsStream = Stream.callback<ReadonlyArray<PlatformConnectionRegistration>>(
      (queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const listener = (registrations: ReadonlyArray<PlatformConnectionRegistration>) => {
              Queue.offerUnsafe(queue, registrations);
            };
            this.#registrationListeners.add(listener);
            if (this.#registrations.length > 0) {
              Queue.offerUnsafe(queue, this.#registrations);
            }
            return listener;
          }),
          (listener) =>
            Effect.sync(() => {
              this.#registrationListeners.delete(listener);
            }),
        ).pipe(Effect.asVoid),
    );
  }

  #push?: ConnectPush;

  installPush(push: ConnectPush) {
    this.#push = push;
    this.#connectPush();
  }

  #connectPush() {
    if (!this.#push || !this.#activeClient || !this.#activeProfile) return;
    // A device ID can survive re-pairing, even when both notification stores failed to clear.
    let { pairingId } = this.#activeProfile;
    if (typeof pairingId !== "string" || !pairingId) {
      pairingId = randomId();
      this.#activeProfile = { ...this.#activeProfile, pairingId };
      void this.#persistActiveProfile();
    }
    this.#push.connect({ credentials: this.#activeClient.credentials(), pairingId });
  }

  getSnapshot(): ConnectSessionSnapshot {
    return this.#snapshot;
  }

  getRegistrations(): ReadonlyArray<PlatformConnectionRegistration> {
    return this.#registrations;
  }

  readonly subscribe = (listener: (snapshot: ConnectSessionSnapshot) => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  initialize(signal?: AbortSignal): Promise<InitializeResult> {
    return (this.#initialization ??= this.#initialize(signal).catch((error) => {
      this.#initialization = undefined;
      this.#setSnapshot({ ...this.#snapshot, phase: "offline", lastError: errorMessage(error) });
      throw error;
    }));
  }

  // Keychain writes cannot be interrupted. A cancel must delete after the pending save, before any new pairing saves.
  #writeProfile(record: PersistedMobileProfileRecord | null, update = false) {
    const write = this.#profileWrites.then(() => {
      if (!record) return this.#profileStore.delete();
      // A late background update of the old Fleet must not overwrite a new pairing.
      if (update && record.profile.pairingId !== this.#activeProfile?.pairingId) return;
      return this.#profileStore.save(record);
    });
    this.#profileWrites = write.catch(() => {});
    return write;
  }

  async #initialize(signal?: AbortSignal): Promise<InitializeResult> {
    installNostrekaWebCrypto();
    this.#clearReconnectTimer();

    const sentinelPresent = await this.#sentinelStore.exists();
    if (!sentinelPresent) {
      // A missing local app-sandbox sentinel means a fresh install or reinstall; wipe any
      // Keychain item that survived uninstall before attempting resume.
      await Promise.all([
        this.#writeProfile(null),
        this.#push?.clear(),
        this.ownerBlocks.clear().catch(() => {}),
      ]);
      await this.#sentinelStore.write();
      this.#teardownLiveState();
      this.#setSnapshot({
        phase: "signed-out",
        signIn: null,
        authorizedHosts: [],
        tetGrant: null,
        lastError: null,
      });
      this.#publishRegistrations([]);
      return { resumed: false, wipedStaleKeychain: true, phase: "signed-out" };
    }

    await this.ownerBlocks.load().catch(() => {});
    const stored = await this.#profileStore.load();
    if (stored === null) {
      await this.#push?.clear();
      this.#teardownLiveState();
      this.#setSnapshot({
        phase: "signed-out",
        signIn: null,
        authorizedHosts: [],
        tetGrant: null,
        lastError: null,
      });
      this.#publishRegistrations([]);
      return { resumed: false, wipedStaleKeychain: false, phase: "signed-out" };
    }

    this.#hostHints.clear();
    if (stored.hostHints) {
      for (const [hostId, hint] of Object.entries(stored.hostHints)) {
        this.#hostHints.set(hostId, hint);
      }
    }

    this.#lastUsed = stored.lastUsed ?? 0;
    this.#contactOnly = stored.contactOnly ?? [];
    this.#directHosts.clear();
    if (stored.directHosts) {
      for (const [hostId, cfg] of Object.entries(stored.directHosts)) {
        if (!cfg || typeof cfg !== "object") continue;
        const learned = sanitizeDirectAddresses(cfg.learned);
        const lastWorked = cfg.lastWorked
          ? (sanitizeDirectAddresses([cfg.lastWorked])[0] ?? null)
          : null;
        this.#directHosts.set(hostId, {
          ...(cfg.enabled === false && { enabled: false }),
          ...(typeof cfg.custom === "string" && cfg.custom.trim() && { custom: cfg.custom.trim() }),
          ...(learned.length > 0 && { learned }),
          ...(lastWorked && { lastWorked }),
        });
      }
    }
    this.#directGrants.clear();
    if (Array.isArray(stored.directGrants)) {
      for (const route of stored.directGrants) {
        if (route && isDirectGrantEligible(route) && !this.#ownerBlocked(route.host)) {
          this.#directGrants.set(route.id, { ...route, mode: "offline" });
        }
      }
    }

    // Saved threads open before Connect answers. Its directory then replaces this list.
    this.#activeProfile = stored.profile;
    this.#installPersistedDirectRoutes();
    const saved = (service: "host" | "tet"): Array<DirectoryRoute> => {
      const fromGrants = [...this.#activeRoutes.values()].filter((r) => r.service === service);
      if (fromGrants.length > 0) return fromGrants;
      return stored.profile.hosts
        .filter((host) => host.services.includes(service) && !this.#ownerBlocked(host.id))
        .map(({ id }) => ({ id, host: id, mode: "offline" }));
    };
    this.#syncSnapshotAndRegistrations(
      saved("host").filter(({ host }) => this.#hostHints.has(host)),
      saved("tet")[0] ?? null,
    );
    const initGeneration = this.#generation;
    for (const route of this.#activeRoutes.values()) {
      if (route.service === "host" && this.#hasDirectCandidates(route)) {
        void this.#probeHostHello(route.host, initGeneration);
      }
    }

    const resumed = await this.#resumeProfile(stored.profile, signal);
    return { resumed, wipedStaleKeychain: false, phase: this.#snapshot.phase };
  }

  async beginPairing(options: BeginPairingOptions): Promise<ConnectSignInInfo> {
    installNostrekaWebCrypto();
    this.#clearReconnectTimer();
    if (this.#pendingClient) await this.cancelPairing();
    const generation = ++this.#generation;
    this.#lastUsed = 0;
    this.#teardownLiveState();

    const client = await this.#connectFactory.begin(
      options.serverUrl,
      options.deviceName,
      options.signal,
    );
    options.signal?.throwIfAborted();
    if (generation !== this.#generation) throw new Error("Pairing changed.");
    this.#pendingClient = client;
    this.#setSnapshot({
      phase: "awaiting-sign-in",
      signIn: client.signIn,
      authorizedHosts: [],
      tetGrant: null,
      lastError: null,
    });
    return client.signIn;
  }

  async checkSignInStatus(signal?: AbortSignal): Promise<ConnectStatusResponse | null> {
    const client = this.#pendingClient;
    if (client === null) {
      throw new Error("No pairing session is in progress.");
    }
    const status = await client.status(signal);
    signal?.throwIfAborted();
    if (
      this.#pendingClient === client &&
      this.#snapshot.phase === "awaiting-sign-in" &&
      status !== null &&
      status.status !== "sign-in"
    ) {
      this.#setSnapshot({
        ...this.#snapshot,
        phase: "awaiting-unlock",
        canStartNewFleet: status.status === "pending" && status.newFleet === 1,
        lastError: null,
      });
    }
    return status;
  }

  async waitForSignIn(signal?: AbortSignal): Promise<ConnectStatusResponse> {
    const client = this.#pendingClient;
    if (client === null) {
      throw new Error("No pairing session is in progress.");
    }
    let version: string | number | undefined;
    for (;;) {
      signal?.throwIfAborted();
      const status = await client.status(
        signal,
        version !== undefined ? { version, wait: true } : {},
      );
      signal?.throwIfAborted();
      if (this.#pendingClient !== client || this.#snapshot.phase !== "awaiting-sign-in")
        throw new Error("Pairing changed.");
      if (status === null) continue;
      version = status.version;
      if (status.status !== "sign-in") {
        this.#setSnapshot({
          ...this.#snapshot,
          phase: "awaiting-unlock",
          canStartNewFleet: status.status === "pending" && status.newFleet === 1,
          lastError: null,
        });
        return status;
      }
    }
  }

  async recoveryStatus(signal?: AbortSignal) {
    const client = this.#pendingClient;
    if (!client) throw new Error("No pairing session is in progress.");
    const status = await client.status(signal, { summary: 1 });
    if (!status || client !== this.#pendingClient) throw new Error("Pairing changed.");
    return {
      ...status,
      origin: client.origin,
      blockDevices: status.blockDevices?.filter((d) => d.id !== client.id),
    };
  }

  async switchFleet(
    passphrase: string,
    choice: { kind: FleetPhraseKind } | { restore: string },
    signal?: AbortSignal,
  ) {
    const client = this.#pendingClient ?? this.#activeClient;
    if (!client) throw new Error("Connect is not signed in.");
    const save = async (next: Connect) => {
      const profile = { ...next.mobileProfile(), pairingId: randomId() };
      await this.#sentinelStore.write();
      signal?.throwIfAborted();
      if (client !== (this.#pendingClient ?? this.#activeClient))
        throw new Error("Pairing changed.");
      const lastUsed = Date.now();
      await this.#writeProfile({ profile, hostHints: {}, lastUsed });
      if (client !== (this.#pendingClient ?? this.#activeClient))
        throw new Error("Pairing changed.");
      this.#generation++;
      this.#pendingClient?.lock();
      this.#pendingClient = null;
      this.#approval = null;
      this.#passphraseReset = null;
      this.#teardownLiveState();
      this.#directGrants.clear();
      this.#directHosts.clear();
      this.#hostHints.clear();
      this.#contactOnly = [];
      this.#localNetworkDenied = false;
      this.#activeProfile = profile;
      this.#activeClient = next;
      this.#lastUsed = lastUsed;
      this.#setSnapshot({
        phase: "connecting",
        signIn: null,
        authorizedHosts: [],
        tetGrant: null,
        lastError: null,
      });
      this.#publishRegistrations([]);
      await clearPhoneKey().catch(() => {});
      if (this.#activeClient === next) await this.#resumeProfile(profile);
    };
    const options = { session: "mobile", save } as const;
    if ("restore" in choice && client.restoreFleet) {
      await client.restoreFleet(passphrase, choice.restore, options, signal);
    } else if ("kind" in choice && client === this.#pendingClient && client.startNewFleet) {
      await client.startNewFleet(passphrase, choice.kind, options, signal);
    } else throw new Error("Fleet management unavailable.");
  }

  async openMoveCode(passphrase: string, signal: AbortSignal) {
    const { connect, control, generation } = this.#requireFleetClient();
    if (!connect.showMoveCode || !connect.checkMoves || !connect.nextMoveCode)
      throw new Error("Fleet management unavailable.");
    if (!connect.canManageFleet) await this.unlockFleetForManagement(passphrase, signal);
    const check = connect.checkMoves.bind(connect);
    const code = await connect.showMoveCode(passphrase, signal);
    if (signal.aborted || generation !== this.#generation) {
      connect.hideMoveCode?.();
      throw new Error("Connection changed.");
    }
    signal.addEventListener("abort", () => connect.hideMoveCode?.(), { once: true });
    return {
      code,
      next: connect.nextMoveCode.bind(connect),
      check: async () => {
        if (generation !== this.#generation)
          throw Object.assign(new Error("Connection changed."), { code: "passphrase" });
        const result = await check(signal);
        if (result.moved.length && this.#activeClient === connect) {
          await this.#syncFleetSessionRoutes(connect, control, generation, signal);
        }
        return result;
      },
    };
  }

  /** Which fields to show. Without an answer the single field opens every Fleet. */
  async fleetPhraseKind(signal?: AbortSignal, fleet?: string): Promise<FleetPhraseKind> {
    const client = this.#pendingClient ?? this.#activeClient;
    if (fleet) return (await client?.phraseKind?.(signal, fleet).catch(() => undefined)) ?? "own";
    const credentials = this.#pendingClient ? undefined : this.#activeProfile?.credentials;
    const saved = credentials?.pendingVault ?? credentials?.offlineVault;
    const savedKind = saved ? phraseKind(decode(saved).slice(0, 32)) : undefined;
    if (savedKind && this.#snapshot.phase !== "connected") return savedKind;
    return (await client?.phraseKind?.(signal).catch(() => undefined)) ?? savedKind ?? "own";
  }

  async unlockFleet(passphrase: string, signal?: AbortSignal): Promise<ConnectUnlockResult> {
    const client = this.#pendingClient;
    if (client === null) {
      throw new Error("No pairing session is in progress.");
    }
    // Deliberately omit `remember`: mobile must never persist the Fleet vault key or passphrase.
    const result = await client.unlockFleet(passphrase, signal);
    signal?.throwIfAborted();
    this.#setSnapshot({
      ...this.#snapshot,
      phase: "unlocked",
      lastError: null,
    });
    return result;
  }

  /** Keeps the owner's key behind this phone's biometrics. The passphrase itself is never kept. */
  async enablePhoneKey(
    passphrase: string,
    authenticationPrompt: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const client = this.#activeClient;
    if (!client?.exportPhoneKey) throw new Error("Connect is not signed in.");
    const key = await client.exportPhoneKey(passphrase, signal);
    signal?.throwIfAborted();
    await savePhoneKey(key, authenticationPrompt);
    await this.syncPhoneKey(signal).catch(() => {});
  }

  async disablePhoneKey(signal?: AbortSignal): Promise<void> {
    await clearPhoneKey();
    await this.syncPhoneKey(signal).catch(() => {});
  }

  async getPhoneKeyStatus(): Promise<PhoneKeyStatus> {
    const [canUseBiometrics, meta, biometry] = await Promise.all([
      canUseStrongBiometrics(),
      loadPhoneKeyMetadata(),
      currentPhoneBiometry(),
    ]);
    // Offline the phone may not know its ID yet, and the key must still be possible to turn off.
    const id = this.getSelfDeviceId() ?? meta?.recipient;
    return {
      enabled: meta !== null && meta.recipient === id,
      canUseBiometrics,
      biometry,
    };
  }

  /**
   * Tells Connect whether this phone holds the key, which an earlier attempt may have failed to do.
   * Connect refuses a key that the current passphrase has replaced.
   */
  async syncPhoneKey(signal?: AbortSignal): Promise<"ok" | "passphrase-changed"> {
    const client = this.#activeClient;
    if (!client?.setPhoneKeyStatus) return "ok";
    const meta = await loadPhoneKeyMetadata();
    if (meta?.recipient !== client.id) {
      await client.setPhoneKeyStatus({ enabled: false }, signal);
      return "ok";
    }
    try {
      const { biometry, salt } = meta;
      await client.setPhoneKeyStatus({ enabled: true, biometry, salt }, signal);
      return "ok";
    } catch (error) {
      if ((error as { readonly status?: unknown }).status !== 409) throw error;
      await clearPhoneKey();
      return "passphrase-changed";
    }
  }

  async #unlockWithPhoneKey(
    authenticationPrompt: string,
    signal?: AbortSignal,
  ): Promise<PhoneKeyUnlock> {
    const client = this.#activeClient;
    if (!client?.unlockFleetWithPhoneKey) return "not-enabled";
    if ((await loadPhoneKeyMetadata())?.recipient !== client.id) return "not-enabled";
    const read = await readPhoneKey(authenticationPrompt);
    if (read.status !== "ok") {
      if (read.status === "biometric-changed") await this.syncPhoneKey(signal).catch(() => {});
      return read.status;
    }
    try {
      await client.unlockFleetWithPhoneKey(read.key, signal);
      return "ok";
    } catch (error) {
      if (isBlockedDeviceError(error)) {
        await this.#handleExplicitRevocation(msg("This device was blocked."));
      }
      if ((error as { readonly code?: unknown }).code !== "passphrase-changed") throw error;
      await clearPhoneKey();
      return "passphrase-changed";
    }
  }

  async approveScannedDevice(
    request: PhoneAddRequest,
    authenticationPrompt: string,
    signal?: AbortSignal,
  ): Promise<PhoneKeyUnlock> {
    const unlocked = await this.#unlockWithPhoneKey(authenticationPrompt, signal);
    if (unlocked === "ok") await this.#activeClient?.approveScannedDevice?.(request, signal);
    return unlocked;
  }

  openPassphraseReset(authenticationPrompt: string, signal?: AbortSignal): Promise<PhoneKeyUnlock> {
    return this.#unlockWithPhoneKey(authenticationPrompt, signal);
  }

  async resetPassphrase(
    next: string,
    repeated: string,
    authenticationPrompt: string,
    signal?: AbortSignal,
  ): Promise<PassphraseResetResult> {
    const client = this.#activeClient;
    if (!client?.changeFleetPassphrase) throw new Error("Connect is not signed in.");
    this.#passphraseReset = null;
    let key: StoredPhoneKey | undefined;
    const result = await client.changeFleetPassphrase(next, repeated, "words", signal, {
      pending: (change, nextKey) => {
        this.#passphraseReset = change;
        key = nextKey;
      },
    });
    return this.#finishPassphraseReset(result, key, authenticationPrompt);
  }

  /** Asks Connect which passphrase it holds after an answer got lost. */
  async checkPassphraseReset(signal?: AbortSignal): Promise<PassphraseResetResult> {
    const client = this.#activeClient;
    const change = this.#passphraseReset;
    if (!client?.checkFleetPassphraseChange || !change) throw new Error("No change to check.");
    return this.#finishPassphraseReset(await client.checkFleetPassphraseChange(change, signal));
  }

  // The new key is gone after an unclear answer, because the wait for another check has no end.
  // The new passphrase then turns the biometrics back on.
  async #finishPassphraseReset(
    result: PassphraseChangeResult,
    key?: StoredPhoneKey,
    authenticationPrompt = "",
  ): Promise<PassphraseResetResult> {
    if (result === "unsure") return result;
    this.#passphraseReset = null;
    if (result !== "changed") return result;
    const kept =
      key !== undefined &&
      (await savePhoneKey(key, authenticationPrompt, { verify: false }).then(
        () => true,
        () => false,
      ));
    // The old key no longer opens anything.
    if (!kept) await clearPhoneKey().catch(() => {});
    await this.syncPhoneKey().catch(() => {});
    return kept ? "changed" : "changed-key-off";
  }

  async approveMobileProfile(signal?: AbortSignal): Promise<ConnectSessionSnapshot> {
    const client = this.#pendingClient;
    if (client === null) {
      throw new Error("No unlocked pairing session is in progress.");
    }

    const generation = this.#generation;
    const check = () => {
      signal?.throwIfAborted();
      if (client !== this.#pendingClient || generation !== this.#generation)
        throw new Error("Pairing changed.");
    };
    check();
    const abort = () => {
      if (this.#pendingClient === client) void this.cancelPairing().catch(() => {});
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (!this.#approval) {
        // allowFleet switches credentials before fetching status. Only that last read can be retried once scoped.
        const status = client.credentials().mobile
          ? await client.status(signal)
          : await client.allowFleet({ recipient: client.id, mobile: true });
        check();
        if (status === null) {
          throw new Error("Connect did not return a connected status after approval.");
        }

        const profile = { ...client.mobileProfile(), pairingId: randomId() };
        check();
        this.#approval = { profile, status };
      }
      const { profile, status } = this.#approval;
      await this.#sentinelStore.write();
      check();
      this.#lastUsed = Date.now();
      await this.#writeProfile({
        profile,
        hostHints: Object.fromEntries(this.#hostHints),
        lastUsed: this.#lastUsed,
      });
      check();
      this.#activeClient = client;
      this.#activeProfile = profile;
      this.#reconnectAttempt = 0;
      try {
        await this.#attachAndSync(client, status, generation, signal);
      } catch (error) {
        check();
        if (isBlockedDeviceError(error)) throw error;
        this.#setSnapshot({
          ...this.#snapshot,
          phase: "offline",
          signIn: null,
          lastError: errorMessage(error),
        });
        this.#scheduleReconnect(generation);
      }
      check();
      this.#pendingClient = null;
      this.#approval = null;
      return this.#snapshot;
    } catch (error) {
      if (client === this.#pendingClient && isBlockedDeviceError(error)) {
        await this.#handleExplicitRevocation(msg("This device was blocked."));
        return this.#snapshot;
      }
      if (client === this.#pendingClient && isEmptyFleetError(error)) {
        client.lock();
        this.#setSnapshot({ ...this.#snapshot, phase: "awaiting-unlock" });
      }
      throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }

  async cancelPairing(): Promise<void> {
    const client = this.#pendingClient;
    if (!client) return;
    this.#generation++;
    this.#pendingClient = null;
    const approved = client.credentials().mobile === true;
    const cleanup = approved
      ? Promise.all([this.#writeProfile(null), this.#push?.clear(client.credentials())])
      : Promise.resolve();
    this.#approval = null;
    if (this.#activeClient === client) {
      this.#teardownLiveState();
      this.#activeProfile = null;
      this.#hostHints.clear();
      this.#directGrants.clear();
      this.#directHosts.clear();
      this.#localNetworkDenied = false;
      this.#publishRegistrations([]);
    } else client.lock();
    this.#setSnapshot({
      phase: "signed-out",
      signIn: null,
      authorizedHosts: [],
      tetGrant: null,
      lastError: null,
    });
    await cleanup;
    await (approved ? client.leaveTab() : client.cancel()).catch(() => {});
  }

  async reconnect(signal?: AbortSignal): Promise<boolean> {
    this.#clearReconnectTimer();
    const profile = this.#activeProfile ?? (await this.#profileStore.load())?.profile ?? null;
    if (profile === null) return false;
    return this.#resumeProfile(profile, signal);
  }

  /** Opens the computer's channel again now, for example once a relay limit has ended. */
  async retryHost(hostId: string): Promise<void> {
    await this.#router.ensureHostClient(hostId);
  }

  /** Whether the open channel of this grant works without Connect. */
  #independent(routeId: string): boolean {
    return this.#routeChannels.get(routeId)?.independent === true;
  }

  /** Without Connect there is no relay to fall back to, so a direct path must stay. */
  #keepsDirect(channel: ConnectChannelLike): boolean {
    return (!this.#control?.active || Boolean(this.#control.waiting)) && !!channel.independent;
  }

  setForeground(foreground: boolean): void {
    this.#backgrounded = !foreground;
    if (this.#backgrounded) {
      void saveTraffic();
      for (const channel of this.#openingChannels) {
        this.#pausedDirectChannels.add(channel);
        channel.relayOnly?.(true);
      }
      for (const channel of this.#openChannels) {
        if (this.#keepsDirect(channel)) continue;
        this.#pausedDirectChannels.add(channel);
        channel.relayOnly?.(true);
      }
      return;
    }
    for (const channel of this.#openChannels) {
      if (this.#pausedDirectChannels.delete(channel)) {
        channel.relayOnly?.(false);
      }
    }
    this.#probeBetterPaths();
  }

  async handleNetworkChange(): Promise<boolean> {
    // Drop stale direct UDP sockets immediately on Wi-Fi/cellular switches so traffic falls back
    // to relay without waiting for ICE timeouts. Defer renegotiation while the control socket is
    // still reconnecting so the first WebRTC offer is not dropped while `waiting`.
    const waiting = Boolean(this.#control?.waiting);
    for (const channel of this.#openChannels) {
      if (this.#keepsDirect(channel)) continue;
      channel.relayOnly?.(true);
      if (this.#backgrounded || waiting) {
        this.#pausedDirectChannels.add(channel);
      } else {
        this.#pausedDirectChannels.delete(channel);
        channel.relayOnly?.(false);
      }
    }
    this.#probeBetterPaths();
    return this.retryNow();
  }

  async handleAppForeground(signal?: AbortSignal): Promise<boolean> {
    if (
      this.#snapshot.phase === "idle" ||
      this.#snapshot.phase === "signed-out" ||
      this.#snapshot.phase === "revoked" ||
      this.#snapshot.phase === "awaiting-sign-in" ||
      this.#snapshot.phase === "awaiting-unlock" ||
      this.#snapshot.phase === "unlocked"
    ) {
      return false;
    }
    // Always re-verify and probe direct LAN/tailnet routes on foreground return,
    // even when Connect is offline or still reconnecting.
    this.#installPersistedDirectRoutes();
    this.#probeBetterPaths();
    for (const route of this.#activeRoutes.values()) {
      if (
        route.service === "host" &&
        this.#hasDirectCandidates(route) &&
        !this.#routeChannels.get(route.id)?.active
      ) {
        void this.#probeHostHello(route.host, this.#generation);
      }
    }
    if (this.#snapshot.phase !== "connecting" && this.#control?.active === true) {
      // The socket can have died while the app slept, without a close event. While its
      // channels already wait, this looks for a new connection at once.
      this.#reconnectAttempt = 0;
      this.#control.probe(WAKE_PROBE_TIMEOUT_MS);
      return true;
    }
    if (this.#snapshot.phase === "connecting" && this.#reconnectTimer === null) {
      return false;
    }
    const hasBackoff = this.#reconnectTimer !== null;
    const isDisconnected =
      this.#snapshot.phase === "offline" || this.#control === null || !this.#control.active;
    if (!hasBackoff && !isDisconnected) {
      return false;
    }
    this.#clearReconnectTimer();
    this.#reconnectAttempt = 0;
    return this.reconnect(signal);
  }

  /** For a return from the background or a changed network. */
  async retryNow(): Promise<boolean> {
    if (this.#snapshot.phase === "connecting" && this.#reconnectTimer === null) {
      // The attempt in flight can wait on a connection that is already gone.
      this.#reconnectAttempt = 0;
      return this.reconnect();
    }
    return this.handleAppForeground();
  }

  async signOut(): Promise<void> {
    this.#clearReconnectTimer();
    this.#generation++;
    const client = this.#activeClient ?? this.#pendingClient;
    const credentials = this.#activeProfile?.credentials;
    this.#pendingClient = null;
    this.#passphraseReset = null;
    this.#approval = null;
    this.#teardownLiveState();
    this.#activeProfile = null;
    this.#hostHints.clear();
    this.#directGrants.clear();
    this.#directHosts.clear();
    this.#localNetworkDenied = false;
    const cleanup = Promise.all([
      this.#writeProfile(null),
      this.#push?.clear(credentials),
      clearPhoneKey().catch(() => {}),
    ]);
    this.#setSnapshot({
      phase: "signed-out",
      signIn: null,
      authorizedHosts: [],
      tetGrant: null,
      lastError: null,
    });
    this.#publishRegistrations([]);
    await cleanup;
    // Local lock finishes at once, also offline. Telling Connect is best-effort.
    void client?.leaveTab().catch(() => {});
  }

  async #resumeProfile(
    profile: PersistedMobileProfileRecord["profile"],
    signal?: AbortSignal,
  ): Promise<boolean> {
    const generation = ++this.#generation;
    this.#clearReconnectTimer();
    // A transport reconnect keeps the decoded Fleet view and any active 30-min deadline, never extending it.
    const live =
      profile === this.#activeProfile &&
      (this.#activeClient?.authorized || this.#activeClient?.canManageFleet)
        ? this.#activeClient
        : null;
    if (profile === this.#activeProfile) {
      this.#releaseConnect();
      if (!live) this.#activeClient?.lock();
      this.#activeClient = live;
    } else this.#teardownLiveState();
    this.#activeProfile = profile;
    this.#setSnapshot({
      ...this.#snapshot,
      phase: "connecting",
      signIn: null,
      lastError: null,
    });

    try {
      const client = live ?? (await this.#connectFactory.restore(profile.credentials));
      const status = await this.#resumeClient(client, profile, signal);
      if (generation !== this.#generation) return false;
      this.#activeClient = client;
      await this.#attachAndSync(client, status, generation, signal);
      return true;
    } catch (error) {
      if (generation !== this.#generation) return false;
      if (isBlockedDeviceError(error)) {
        await this.#handleExplicitRevocation(msg("This device was blocked."));
        return false;
      }
      // Never wipe saved mobile profile on transient network or 401/403 failures.
      this.#setSnapshot({
        ...this.#snapshot,
        phase: "offline",
        lastError: errorMessage(error),
      });
      this.#scheduleReconnect(generation);
      return false;
    }
  }

  async #resumeClient(
    client: ConnectClientLike,
    profile: PersistedMobileProfileRecord["profile"],
    signal?: AbortSignal,
  ) {
    renewConnectConnection();
    if (!this.#connectedAt && !client.canManageFleet)
      return client.resumeMobile(profile.hosts, signal);
    const request = new AbortController();
    const cancel = () => request.abort();
    if (signal?.aborted) cancel();
    signal?.addEventListener("abort", cancel, { once: true });
    const retries = Math.min(2, Math.max(0, this.#reconnectAttempt - 1));
    const deadline = setTimeout(cancel, RETRY_REQUEST_TIMEOUT_MS * 2 ** retries);
    try {
      if (client === this.#activeClient && (client.authorized || client.canManageFleet)) {
        const status = await client.status(request.signal);
        if (status?.status !== "connected") throw new Error("Offline.");
        return status;
      }
      return await client.resumeMobile(profile.hosts, request.signal);
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener("abort", cancel);
    }
  }

  async #attachAndSync(
    client: ConnectClientLike,
    initialStatus: ConnectStatusResponse,
    generation: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const info = await client.attach(signal);
    if (generation !== this.#generation) return;

    // Decouple long-lived control socket lifetime from the caller's one-off AbortSignal.
    const controlAbort = new AbortController();
    const onCallerAbort = () => controlAbort.abort(signal?.reason);
    if (signal !== undefined) {
      if (signal.aborted) {
        throw signal.reason ?? new Error("Aborted.");
      }
      signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    this.#controlAbortController = controlAbort;
    const wsCtor = this.#webSocketConstructor ?? getConnectWebSocketConstructor();
    let control: ConnectControlLike;
    try {
      control = await this.#attachControl(client.origin, info, {
        WebSocket: wsCtor,
        sessionManage: 1,
        signal: controlAbort.signal,
        onchange: () => {
          if (generation !== this.#generation) return;
          void this.#handleDirectoryChange(client, generation);
        },
        onuse: () => {
          if (generation === this.#generation) this.#noteUse(Date.now());
        },
        onhint: (hostId) => {
          if (generation !== this.#generation) return;
          void this.#handleHostHint(client, hostId, generation);
        },
        onwaiting: () => {
          if (generation !== this.#generation) return;
          this.#handleWaiting(client, generation);
        },
        onlost: (code) => {
          if (generation !== this.#generation) return;
          void this.#handleControlLost(code, generation);
        },
      });
    } finally {
      signal?.removeEventListener("abort", onCallerAbort);
    }
    if (generation !== this.#generation) {
      controlAbort.abort();
      control.close();
      return;
    }

    this.#control = control;
    this.#lastAppliedVersion = initialStatus.version ?? null;
    const routes = await client.routes(initialStatus);
    if (generation !== this.#generation) return;

    this.#connectPush();
    this.#connectedAt = Date.now();
    this.#noteUse(initialStatus.devices?.find((device) => device.id === client.id)?.lastUsed ?? 0);
    this.#applyRoutes(routes, control, generation, initialStatus);
    this.#applyBrowserRoutes(initialStatus, routes, control);
    this.#setSnapshot({
      ...this.#snapshot,
      phase: control.waiting ? "offline" : "connected",
      signIn: null,
      lastError: null,
    });
    void this.#keepOfflineVault(client, generation);
    void this.#forwardBlocks();
  }

  /** Saves the encrypted Fleet, so its passphrase can block a device while Connect is down. */
  async #keepOfflineVault(client: ConnectClientLike, generation: number): Promise<void> {
    if (!client.refreshOfflineVault) return;
    await client.refreshOfflineVault().catch(() => {});
    if (generation !== this.#generation || client !== this.#activeClient || !this.#activeProfile)
      return;
    const credentials = client.credentials();
    const saved = this.#activeProfile.credentials;
    if (
      credentials.offlineVault === saved.offlineVault &&
      credentials.pendingVault === saved.pendingVault &&
      credentials.separateOwner === saved.separateOwner
    )
      return;
    this.#activeProfile = { ...this.#activeProfile, credentials };
    await this.#persistActiveProfile();
  }

  canBlockWithoutConnect(): boolean {
    const credentials = this.#activeProfile?.credentials;
    return Boolean(
      credentials?.separateOwner && (credentials.pendingVault ?? credentials.offlineVault),
    );
  }

  async openOfflineFleet(passphrase: string): Promise<OfflineFleet> {
    const profile = this.#activeProfile;
    if (!profile) throw new Error("Signed out.");
    const client = this.#activeClient ?? (await this.#connectFactory.restore(profile.credentials));
    if (!client.openOfflineFleet) throw new Error("Fleet management unavailable.");
    try {
      return await client.openOfflineFleet(passphrase);
    } finally {
      // The passphrase verified the candidate or showed that it is older.
      if (profile === this.#activeProfile) {
        this.#activeProfile = { ...profile, credentials: client.credentials() };
        await this.#persistActiveProfile();
      }
    }
  }

  /** Signs and saves the blocks, then sends them. Resolves once they can no longer get lost. */
  async blockWithoutConnect(
    fleet: OfflineFleet,
    devices: ReadonlyArray<{ readonly id: string; readonly name: string }>,
  ): Promise<void> {
    const blocks = await Promise.all(
      devices.map(async ({ id, name }) => ({ block: await fleet.sign(id), name, confirmed: [] })),
    );
    await this.ownerBlocks.add(blocks);
    for (const channel of [...this.#openingChannels, ...this.#openChannels]) {
      const host = this.#channelHosts.get(channel);
      if (host && this.#ownerBlocked(host)) channel.close();
    }
    for (const route of this.#activeRoutes.values())
      if (this.#ownerBlocked(route.host)) this.#handleRouteRevoked(route);
    this.#sendBlocks();
    void this.#forwardBlocks();
  }

  /** The blocks of the Fleet that this phone uses now. */
  pendingBlocks(saved: ReadonlyArray<PendingOwnerBlock> = this.ownerBlocks.getSnapshot()) {
    const credentials = this.#activeProfile?.credentials;
    return saved.filter(
      ({ block }) => block.owner === credentials?.owner && block.instance === credentials.instance,
    );
  }

  #ownerBlocked(hostId: string): boolean {
    return this.pendingBlocks().some(({ block }) => block.target === hostId);
  }

  /** Once per computer, over any channel that works without Connect. */
  #sendBlocks(): void {
    const blocks = this.pendingBlocks();
    if (blocks.length === 0) return;
    const channels = new Map<string, ConnectChannelLike>();
    for (const channel of this.#openChannels) {
      const host = this.#channelHosts.get(channel);
      if (host && channel.independent && !this.#ownerBlocked(host)) channels.set(host, channel);
    }
    for (const [host, channel] of channels) {
      for (const { block, confirmed } of blocks) {
        if (confirmed.includes(host)) continue;
        void channel
          .blockDevice?.(block)
          .then((saved) => (saved ? this.ownerBlocks.confirm(block, host) : undefined))
          .catch(() => {});
      }
    }
  }

  async #forwardBlocks(): Promise<void> {
    const client = this.#activeClient;
    if (this.#forwardingBlocks || !client?.forwardBlock) return;
    const connected = () =>
      client === this.#activeClient && this.#control?.active === true && !this.#control.waiting;
    let retry = false;
    this.#forwardingBlocks = true;
    try {
      for (const { block } of this.pendingBlocks()) {
        if (!connected()) break;
        await client
          .forwardBlock(block)
          .then(() => this.ownerBlocks.remove(block))
          .catch((error: { readonly status?: number }) => {
            // A refusal waits for the next connection. Asking again sooner changes nothing.
            retry ||= !error.status || error.status === 429 || error.status >= 500;
          });
      }
    } finally {
      this.#forwardingBlocks = false;
    }
    this.#clearBlockRetry();
    if (retry && connected())
      this.#blockRetryTimer = setTimeout(() => void this.#forwardBlocks(), OWNER_BLOCK_RETRY_MS);
  }

  #clearBlockRetry(): void {
    if (this.#blockRetryTimer !== null) clearTimeout(this.#blockRetryTimer);
    this.#blockRetryTimer = null;
  }

  /** Channels outlive a lost connection for a while. Only the state people see says offline. */
  #handleWaiting(client: ConnectClientLike, generation: number): void {
    const control = this.#control;
    // Still attaching, which reads the state when it is done.
    if (control === null || this.#snapshot.phase === "connecting") return;
    const waiting = Boolean(control.waiting);
    this.#snapshot = {
      ...this.#snapshot,
      phase: waiting ? "offline" : "connected",
      lastError: null,
    };
    this.#rebuildSnapshotFromActiveRoutes();
    if (waiting) return;
    renewConnectConnection();
    void this.#forwardBlocks();
    if (!this.#backgrounded) {
      for (const channel of this.#openChannels) {
        if (this.#pausedDirectChannels.delete(channel)) {
          channel.relayOnly?.(false);
        } else if (
          channel.path !== "direct" &&
          channel.path !== "lan" &&
          channel.path !== "tailnet"
        ) {
          channel.relayOnly?.(true);
          channel.relayOnly?.(false);
        }
      }
      this.#probeBetterPaths();
    }
    // The new HTTP session dropped a directory request that was still under way.
    if (this.#directoryRefreshInFlight || control.version !== this.#lastAppliedVersion)
      void this.#handleDirectoryChange(client, generation);
    for (const route of this.#activeRoutes.values()) {
      if (route.service === "host" && route.mode === "control")
        void this.#probeHostHello(route.host, generation);
    }
  }

  #reachable(route: DirectoryRoute): boolean {
    const fullRoute = this.#activeRoutes.get(route.id);
    return (
      this.#independent(route.id) ||
      (fullRoute !== undefined && this.#hasDirectCandidates(fullRoute)) ||
      (route.mode === "control" && this.#control !== null && !this.#control.waiting)
    );
  }

  async #handleDirectoryChange(client: ConnectClientLike, generation: number): Promise<void> {
    if (this.#directoryRefreshInFlight) {
      this.#directoryRefreshDirty = true;
      return;
    }
    this.#directoryRefreshInFlight = true;
    try {
      do {
        this.#directoryRefreshDirty = false;
        try {
          const status = await client.status();
          if (generation !== this.#generation || status === null) return;
          const control = this.#control;
          if (control === null || !control.active) return;
          if (isStaleDirectoryVersion(status.version, this.#lastAppliedVersion)) {
            continue;
          }
          const routes = await client.routes(status);
          if (generation !== this.#generation) return;
          if (this.#control !== control || !control.active) return;
          if (isStaleDirectoryVersion(status.version, this.#lastAppliedVersion)) {
            continue;
          }
          if (status.version !== undefined) {
            this.#lastAppliedVersion = status.version;
          }
          this.#applyRoutes(routes, control, generation, status);
          this.#applyBrowserRoutes(status, routes, control);
          void this.#keepOfflineVault(client, generation);
        } catch (error) {
          if (generation !== this.#generation) return;
          if (isBlockedDeviceError(error)) {
            await this.#handleExplicitRevocation(msg("This device was blocked."));
            return;
          }
          // Transient directory refresh errors keep the saved profile intact.
        }
      } while (this.#directoryRefreshDirty && generation === this.#generation);
    } finally {
      this.#directoryRefreshInFlight = false;
    }
  }

  async #handleHostHint(
    client: ConnectClientLike,
    hostId: string,
    generation: number,
  ): Promise<void> {
    const existing = [...this.#activeRoutes.values()].find(
      (route) => route.service === "host" && route.host === hostId,
    );
    if (existing !== undefined && existing.mode === "control") {
      void this.#probeHostHello(hostId, generation);
      return;
    }
    await this.#handleDirectoryChange(client, generation);
  }

  async #handleControlLost(code: number | undefined, generation: number): Promise<void> {
    this.#clearManagement();
    this.#control = null;
    this.#controlAbortController?.abort();
    this.#controlAbortController = null;
    if (code === 4003) {
      await this.#handleExplicitRevocation(msg("Access from this device was revoked."));
      return;
    }
    this.#setSnapshot({
      ...this.#snapshot,
      phase: "offline",
      computers: this.#snapshot.computers?.map((computer) => ({ ...computer, status: "offline" })),
      authorizedHosts: this.#snapshot.authorizedHosts.map((host) => {
        const route = this.#activeRoutes.get(host.routeId);
        return {
          ...host,
          online:
            this.#independent(host.routeId) ||
            (route !== undefined && this.#hasDirectCandidates(route)),
        };
      }),
      tetGrant: this.#snapshot.tetGrant
        ? {
            ...this.#snapshot.tetGrant,
            online:
              this.#independent(this.#snapshot.tetGrant.routeId) ||
              (() => {
                const route = this.#activeRoutes.get(this.#snapshot.tetGrant!.routeId);
                return route !== undefined && this.#hasDirectCandidates(route);
              })(),
          }
        : null,
      lastError: code !== undefined ? `Control channel disconnected (${String(code)}).` : null,
    });
    if (Date.now() - this.#connectedAt >= STABLE_CONNECTION_MS) this.#reconnectAttempt = 0;
    this.#scheduleReconnect(generation);
  }

  #applyRoutes(
    listed: ReadonlyArray<ConnectRouteRecord>,
    control: ConnectControlLike,
    generation: number,
    status: ConnectStatusResponse,
  ): void {
    // Connect may not know yet about a computer blocked without it.
    const routes = listed.filter((route) => !this.#ownerBlocked(route.host));
    this.#blockedComputers.clear();
    for (const device of status.devices ?? []) {
      if (device.blocked) this.#blockedComputers.add(device.id);
    }
    const contactOnly = status.contactOnly ?? [];
    const contactOnlyChanged = contactOnly.join() !== this.#contactOnly.join();
    this.#contactOnly = contactOnly;
    this.#supportsManagement = status.sessionManage === 1;
    // While the owner's access is open this phone grants itself what it lacks, for example right after it
    // adds a computer. Asking in between would be for nothing.
    this.#phraseNeeds =
      this.#supportsManagement && !this.isFleetAuthorized()
        ? (this.#activeClient?.phraseNeeds?.(status) ?? [])
        : [];
    const management = routes.filter(
      (route) =>
        this.#supportsManagement &&
        route.service === "manage" &&
        this.#activeProfile?.hosts.some(
          (pin) => pin.id === route.host && pin.manage === route.id,
        ) &&
        route.sessionManage === 1 &&
        route.session &&
        route.side === "device" &&
        route.web === false,
    );
    for (const [id, slot] of this.#management) {
      if (!management.some((route) => route.host === id && sameRouteSlot(slot, route, control))) {
        slot.abort.abort();
        this.#management.delete(id);
      }
    }
    for (const route of management) {
      if (!this.#management.has(route.host))
        this.#management.set(route.host, { route, control, abort: new AbortController() });
    }
    const hostRoutes = routes.filter((route) => route.service === "host");
    const tetRoute = routes.find((route) => route.service === "tet") ?? null;

    const nextHostIds = new Set(hostRoutes.map((route) => route.host));
    for (const hostId of Array.from(this.#registeredHostSlots.keys())) {
      if (!nextHostIds.has(hostId)) {
        this.#registeredHostSlots.delete(hostId);
        this.#router.unregisterHost(hostId);
        this.#hostTokens.delete(hostId);
      }
    }
    // A host that lost its grant must not come back on a launch without a network.
    const revoked = [...this.#hostHints.keys()].filter((hostId) => !nextHostIds.has(hostId));
    for (const hostId of revoked) this.#hostHints.delete(hostId);
    const grantsChanged = this.#syncDirectGrants(routes);
    if (revoked.length || contactOnlyChanged || grantsChanged) void this.#persistActiveProfile();

    const hostsToProbe: Array<string> = [];
    // Replacing a channel below can publish the computers. One missing there would lose its drafts.
    this.#activeRoutes.clear();
    this.#upgradingRoutes.clear();
    for (const route of routes)
      if (["host", "tet", "storage"].includes(route.service))
        this.#activeRoutes.set(route.id, route);
    for (const route of hostRoutes) {
      const previousSlot = this.#registeredHostSlots.get(route.host);
      if (this.#keepsSlot(previousSlot, route, control)) {
        // Keep the live channel and placeholder token intact across unrelated directory updates.
        this.#registeredHostSlots.set(route.host, { route, control });
        if (route.mode === "control" && !this.#hostHints.has(route.host)) {
          hostsToProbe.push(route.host);
        }
      } else {
        this.#registerHostRoute(route);
        this.#registeredHostSlots.set(route.host, { route, control });
        if (route.mode === "control") {
          hostsToProbe.push(route.host);
        }
      }
    }

    if (tetRoute !== null) {
      if (this.#keepsSlot(this.#registeredTetSlot ?? undefined, tetRoute, control)) {
        this.#registeredTetSlot = { route: tetRoute, control };
      } else {
        this.#registerTetRoute(tetRoute);
        this.#registeredTetSlot = { route: tetRoute, control };
      }
    } else if (this.#registeredTetSlot !== null) {
      this.#registeredTetSlot = null;
      this.#router.unregisterTet();
    }

    this.#applyStorageRoutes(
      routes.filter((route) => route.service === "storage"),
      control,
    );
    this.#syncSnapshotAndRegistrations(hostRoutes, tetRoute);

    for (const hostId of hostsToProbe) {
      void this.#probeHostHello(hostId, generation);
    }
  }

  #resolvePeer(): ConnectPeerConstructor | null {
    return this.#peerConstructor !== undefined
      ? this.#peerConstructor
      : getConnectPeerConnectionConstructor();
  }

  #trackChannelOpen(channel: ConnectChannelLike, hostId: string): void {
    this.#openingChannels.delete(channel);
    this.#openChannels.add(channel);
    this.#channelHosts.set(channel, hostId);
    this.#sendBlocks();
    if (this.#backgrounded) {
      this.#pausedDirectChannels.add(channel);
      channel.relayOnly?.(true);
    } else if (this.#pausedDirectChannels.delete(channel)) {
      channel.relayOnly?.(false);
    }
  }

  #trackChannelClose(channel: ConnectChannelLike | undefined): void {
    if (!channel) return;
    this.#openingChannels.delete(channel);
    this.#openChannels.delete(channel);
    this.#pausedDirectChannels.delete(channel);
  }

  #applyBrowserRoutes(
    status: ConnectStatusResponse,
    listed: ReadonlyArray<ConnectRouteRecord>,
    control: ConnectControlLike,
  ): void {
    const routes = listed.filter((route) => !this.#ownerBlocked(route.host));
    this.#browserTabs.sync(routes, status.browserSessions === 1, (route, options) => {
      let channel: ConnectChannelLike | undefined;
      let lifecycleSettled = false;
      channel = this.#connectRoute(route, {
        control,
        Peer: this.#resolvePeer(),
        ...options,
        onpath: (path) => {
          if (path === "direct") this.#sendBlocks();
          options?.onpath?.(path);
        },
        onopen: (opened) => {
          lifecycleSettled = true;
          this.#trackChannelOpen(opened, route.host);
          return options?.onopen?.(opened);
        },
        onclose: (code, reason, retryAt) => {
          lifecycleSettled = true;
          this.#trackChannelClose(channel);
          options?.onclose?.(code, reason, retryAt);
        },
      });
      if (!lifecycleSettled) {
        this.#openingChannels.add(channel);
        this.#channelHosts.set(channel, route.host);
        if (this.#backgrounded) {
          this.#pausedDirectChannels.add(channel);
          channel.relayOnly?.(true);
        }
      }
      return channel;
    });
  }

  #applyStorageRoutes(
    routes: ReadonlyArray<ConnectRouteRecord>,
    control: ConnectControlLike,
  ): void {
    const granted = new Set(routes.map((route) => route.id));
    for (const routeId of Array.from(this.#registeredStorageSlots.keys())) {
      if (granted.has(routeId)) continue;
      this.#registeredStorageSlots.delete(routeId);
      this.#storage.revoke(routeId);
    }
    for (const route of routes) {
      if (!this.#keepsSlot(this.#registeredStorageSlots.get(route.id), route, control)) {
        this.#storage.register(route.id, (signal) => this.#openRouteChannel(route, signal));
      }
      this.#registeredStorageSlots.set(route.id, { route, control });
    }
  }

  /** A new connection to Connect doesn't replace a channel that works without it. */
  #keepsSlot(
    previous: RegisteredRouteSlot | undefined,
    route: ConnectRouteRecord,
    control: ConnectControlLike,
  ): boolean {
    if (previous === undefined) return false;
    if (this.#independent(route.id)) {
      return sameRouteSlot(
        { control, route: { ...previous.route, mode: route.mode, stun: route.stun } },
        route,
        control,
      );
    }
    return sameRouteSlot(previous, route, control);
  }

  #hasDirectTcpSupport(): boolean {
    return this.#customDirectDialer || isDirectTcpAvailable();
  }

  #addressesFor(hostId: string): Array<DirectAddress> {
    const entry = this.#directHosts.get(hostId);
    if (entry?.enabled === false) return [];
    const custom = entry?.custom ? parseCustomAddress(entry.custom) : null;
    const learned = Array.isArray(entry?.learned) ? entry.learned : [];
    const combined: Array<DirectAddress> = [];
    const seen = new Set<string>();
    const push = (addr: DirectAddress) => {
      if (!addr?.host || !addr?.port) return;
      const key = `${addr.host}:${String(addr.port)}`;
      if (seen.has(key)) return;
      seen.add(key);
      combined.push(addr);
    };
    if (entry?.lastWorked) {
      const lwKey = `${entry.lastWorked.host}:${String(entry.lastWorked.port)}`;
      const stillValid =
        (custom && `${custom.host}:${String(custom.port)}` === lwKey) ||
        learned.some((a) => `${a.host}:${String(a.port)}` === lwKey);
      if (stillValid) push(entry.lastWorked);
    }
    if (custom?.kind === "lan") push(custom);
    for (const a of learned) if (a.kind === "lan") push(a);
    if (custom?.kind === "tailnet") push(custom);
    for (const a of learned) if (a.kind === "tailnet") push(a);
    return combined;
  }

  #directCandidatesFor(route: ConnectRouteRecord): Array<DirectAddress> {
    if (!isDirectGrantEligible(route) || !this.#hasDirectTcpSupport()) return [];
    return this.#addressesFor(route.host);
  }

  #hasDirectCandidates(route: ConnectRouteRecord): boolean {
    return this.#directCandidatesFor(route).length > 0;
  }

  #syncDirectGrants(routes: ReadonlyArray<ConnectRouteRecord>): boolean {
    const next = new Map<string, ConnectRouteRecord>();
    for (const route of routes) {
      if (!isDirectGrantEligible(route) || this.#ownerBlocked(route.host)) continue;
      next.set(route.id, { ...route, mode: "offline" });
    }
    let changed = next.size !== this.#directGrants.size;
    if (!changed) {
      for (const [id, route] of next) {
        const prev = this.#directGrants.get(id);
        if (
          !prev ||
          prev.secret !== route.secret ||
          prev.host !== route.host ||
          prev.device !== route.device ||
          prev.service !== route.service
        ) {
          changed = true;
          break;
        }
      }
    }
    if (changed) this.#directGrants = next;
    return changed;
  }

  #installPersistedDirectRoutes(): void {
    for (const route of this.#directGrants.values()) {
      if (this.#ownerBlocked(route.host)) continue;
      if (!this.#activeRoutes.has(route.id)) {
        this.#activeRoutes.set(route.id, route);
      }
      if (!this.#hasDirectCandidates(route)) continue;
      if (route.service === "host" && !this.#registeredHostSlots.has(route.host)) {
        this.#registerHostRoute(route);
        this.#registeredHostSlots.set(route.host, { route, control: null });
      } else if (route.service === "tet" && this.#registeredTetSlot === null) {
        this.#registerTetRoute(route);
        this.#registeredTetSlot = { route, control: null };
      } else if (route.service === "storage" && !this.#registeredStorageSlots.has(route.id)) {
        this.#storage.register(route.id, (signal) => this.#openRouteChannel(route, signal));
        this.#registeredStorageSlots.set(route.id, { route, control: null });
      }
    }
  }

  #recordLearnedAddresses(hostId: string, rawAddresses: ReadonlyArray<DirectAddress>): void {
    const learned = sanitizeDirectAddresses(rawAddresses);
    const prev = this.#directHosts.get(hostId) ?? {};
    if (sameDirectAddresses(prev.learned, learned)) return;
    this.#directHosts.set(hostId, { ...prev, learned });
    void this.#persistActiveProfile();
    this.#installPersistedDirectRoutes();
    if (this.#control === null || this.#control.waiting) {
      this.#rebuildSnapshotFromActiveRoutes();
    }
    this.#probeBetterPaths(hostId);
  }

  #recordWorkedAddress(hostId: string, addr: DirectAddress): void {
    const clean: DirectAddress = { host: addr.host, port: addr.port, kind: addr.kind };
    const prev = this.#directHosts.get(hostId) ?? {};
    if (addr.kind === "lan") this.#setLocalNetworkDenied(false);
    if (
      prev.lastWorked?.host === clean.host &&
      prev.lastWorked?.port === clean.port &&
      prev.lastWorked?.kind === clean.kind
    ) {
      return;
    }
    this.#directHosts.set(hostId, { ...prev, lastWorked: clean });
    void this.#persistActiveProfile();
  }

  #setLocalNetworkDenied(denied: boolean): void {
    if (this.#localNetworkDenied === denied) return;
    this.#localNetworkDenied = denied;
    this.#setSnapshot({ ...this.#snapshot, localNetworkDenied: denied });
  }

  getDirectHostConfig(hostId: string): DirectHostView {
    const entry = this.#directHosts.get(hostId);
    return {
      enabled: entry?.enabled !== false,
      custom: entry?.custom ?? "",
      learned: entry?.learned ?? [],
    };
  }

  async setDirectHostEnabled(hostId: string, enabled: boolean): Promise<void> {
    const prev = this.#directHosts.get(hostId) ?? {};
    this.#directHosts.set(hostId, { ...prev, enabled });
    await this.#persistActiveProfile();
    if (!enabled) {
      for (const [routeId, channel] of Array.from(this.#routeChannels)) {
        const route = this.#activeRoutes.get(routeId);
        if (route?.host !== hostId) continue;
        if (channel.path === "lan" || channel.path === "tailnet") {
          channel.close();
        }
      }
      this.#rebuildSnapshotFromActiveRoutes();
    } else {
      this.#installPersistedDirectRoutes();
      this.#rebuildSnapshotFromActiveRoutes();
      this.#probeBetterPaths(hostId);
    }
  }

  async setDirectHostCustomAddress(hostId: string, raw: string): Promise<boolean> {
    const trimmed = raw.trim();
    if (trimmed && !parseCustomAddress(trimmed)) return false;
    const prev = this.#directHosts.get(hostId) ?? {};
    this.#directHosts.set(hostId, {
      ...prev,
      ...(trimmed ? { custom: trimmed } : { custom: undefined }),
    });
    await this.#persistActiveProfile();
    this.#installPersistedDirectRoutes();
    this.#rebuildSnapshotFromActiveRoutes();
    if (trimmed) this.#probeBetterPaths(hostId);
    return true;
  }

  #probeBetterPaths(hostId?: string): void {
    for (const route of this.#activeRoutes.values()) {
      if (hostId && route.host !== hostId) continue;
      if (this.#routeChannels.get(route.id)?.active) {
        void this.#probeUpgrade(route);
      }
    }
  }

  async #probeUpgrade(route: ConnectRouteRecord): Promise<void> {
    if (this.#upgradingRoutes.has(route.id)) return;
    const channel = this.#routeChannels.get(route.id);
    if (!channel?.active || !channel.attachToken || !channel.attachTcp) return;
    const currentRank = channel.path ? (PATH_RANK[channel.path] ?? 0) : 0;
    const candidates = this.#directCandidatesFor(route).filter(
      (addr) => PATH_RANK[addr.kind] > currentRank,
    );
    if (candidates.length === 0) return;
    this.#upgradingRoutes.add(route.id);
    try {
      for (const addr of candidates) {
        if (!channel.active || this.#routeChannels.get(route.id) !== channel) return;
        const liveRank = channel.path ? (PATH_RANK[channel.path] ?? 0) : 0;
        if (liveRank >= PATH_RANK[addr.kind]) return;
        const token = channel.attachToken;
        if (!token) return;
        try {
          const { transport, addresses } = await this.#dialDirectAttach(addr, route, token);
          if (
            !channel.active ||
            this.#routeChannels.get(route.id) !== channel ||
            !channel.attachTcp(transport, addr.kind)
          ) {
            transport.close();
            continue;
          }
          this.#recordWorkedAddress(route.host, addr);
          if (addresses.length > 0) this.#recordLearnedAddresses(route.host, addresses);
          return;
        } catch (error) {
          if (addr.kind === "lan" && isLocalNetworkDeniedError(error)) {
            this.#setLocalNetworkDenied(true);
          }
        }
      }
    } finally {
      this.#upgradingRoutes.delete(route.id);
    }
  }

  async #tryDirectOpen(
    route: ConnectRouteRecord,
    candidates: ReadonlyArray<DirectAddress>,
    signal?: AbortSignal,
  ): Promise<{ readonly addr: DirectAddress; readonly result: DirectOpenResult } | null> {
    if (candidates.length === 0) return null;
    if (signal?.aborted) throw signal.reason ?? new Error("Aborted.");
    const viewer = route.service === "browser" && route.side === "device";
    const clientHello: Record<string, unknown> = {
      hello: "device",
      window: 32,
      bulk: true,
      directAddresses: true,
      ...(viewer && { imageWindow: 64 }),
    };

    const raceController = new AbortController();
    const onParentAbort = () => raceController.abort(signal?.reason);
    signal?.addEventListener("abort", onParentAbort, { once: true });

    let winner: { readonly addr: DirectAddress; readonly result: DirectOpenResult } | null = null;
    let deniedError: unknown = null;
    let remaining = candidates.length;

    try {
      return await new Promise<{
        readonly addr: DirectAddress;
        readonly result: DirectOpenResult;
      } | null>((resolve, reject) => {
        for (const addr of candidates) {
          void this.#dialDirectOpen(addr, route, clientHello, {
            signal: raceController.signal,
          }).then(
            (result) => {
              if (winner !== null || signal?.aborted) {
                result.transport.close();
                return;
              }
              winner = { addr, result };
              raceController.abort();
              resolve(winner);
            },
            (error) => {
              if (winner !== null) return;
              if (addr.kind === "lan" && isLocalNetworkDeniedError(error)) {
                this.#setLocalNetworkDenied(true);
                deniedError = error;
              }
              remaining--;
              if (remaining > 0) return;
              if (signal?.aborted) {
                reject(signal.reason ?? new Error("Aborted."));
                return;
              }
              if (deniedError && (!this.#control?.active || route.mode !== "control")) {
                reject(deniedError);
                return;
              }
              resolve(null);
            },
          );
        }
      });
    } finally {
      signal?.removeEventListener("abort", onParentAbort);
      if (winner === null) raceController.abort();
    }
  }

  #registerHostRoute(route: ConnectRouteRecord): void {
    const epoch = this.#epoch;
    const openChannel = (signal?: AbortSignal) => this.#openRouteChannel(route, signal);

    this.#router.registerHost({
      hostId: route.host,
      openChannel,
      onClientReady: (client) => {
        if (epoch !== this.#epoch) return;
        const previous = this.#hostHints.get(route.host);
        const changed =
          previous?.environmentId !== client.environmentId || previous?.name !== client.name;
        this.#hostHints.set(route.host, {
          environmentId: client.environmentId,
          name: client.name,
        });
        this.#hostTokens.set(route.host, randomId());
        if (client.dictation) this.#dictationHosts.add(route.host);
        else this.#dictationHosts.delete(route.host);
        if (client.readThreadResource) this.#threadReadHosts.add(route.host);
        else this.#threadReadHosts.delete(route.host);
        if (changed) {
          void this.#persistActiveProfile();
        }
        this.#rebuildSnapshotFromActiveRoutes();
      },
    });
  }

  #registerTetRoute(route: ConnectRouteRecord): void {
    const epoch = this.#epoch;
    this.#router.registerTet({
      openChannel: (signal) => this.#openRouteChannel(route, signal),
      onClientReady: (client) => {
        if (epoch !== this.#epoch) return;
        if (this.#snapshot.tetGrant?.routeId === route.id) {
          this.#setSnapshot({
            ...this.#snapshot,
            tetGrant: {
              ...this.#snapshot.tetGrant,
              owner: client.owner,
              homeEnvironmentId: client.homeEnvironmentId,
              online: true,
            },
          });
        }
      },
    });
  }

  #openRouteChannel(
    routeParam: ConnectRouteRecord,
    signal?: AbortSignal,
  ): Promise<ConnectChannelLike> {
    const route = this.#activeRoutes.get(routeParam.id) ?? routeParam;
    const epoch = this.#epoch;
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new Error("Aborted."));
    }
    const candidates = this.#directCandidatesFor(route);
    const control = this.#control;
    const canConnect = control !== null && control.active && route.mode === "control";
    if (!canConnect && candidates.length === 0) {
      return Promise.reject(new Error("Offline."));
    }

    const openViaConnect = (
      liveControl: ConnectControlLike,
      connectSignal?: AbortSignal,
      targetRoute: ConnectRouteRecord = route,
    ): Promise<ConnectChannelLike> =>
      new Promise((resolve, reject) => {
        if (connectSignal?.aborted) {
          reject(connectSignal.reason ?? new Error("Aborted."));
          return;
        }
        let settled = false;
        let channel: ConnectChannelLike;
        const onAbort = () => {
          if (settled) return;
          settled = true;
          channel?.close();
          reject(connectSignal?.reason ?? new Error("Aborted."));
        };
        connectSignal?.addEventListener("abort", onAbort, { once: true });

        try {
          let lifecycleSettled = false;
          channel = this.#connectRoute(targetRoute, {
            control: liveControl,
            Peer: this.#resolvePeer(),
            background: true,
            onDirectAddresses: (addresses) => {
              if (epoch === this.#epoch) this.#recordLearnedAddresses(targetRoute.host, addresses);
            },
            onpath: (path) => {
              if (connectSignal?.aborted) return;
              if (path === "direct" || path === "lan" || path === "tailnet") this.#sendBlocks();
              this.#setHostPath(targetRoute, epoch, path);
            },
            onopen: (opened) => {
              lifecycleSettled = true;
              if (connectSignal?.aborted || settled) {
                opened.close();
                return;
              }
              this.#trackChannelOpen(opened, targetRoute.host);
              if (epoch === this.#epoch) {
                this.#routeChannels.set(targetRoute.id, opened);
                void this.#probeUpgrade(targetRoute);
              }
              settled = true;
              connectSignal?.removeEventListener("abort", onAbort);
              resolve(opened);
            },
            onclose: (code, reason, retryAt) => {
              lifecycleSettled = true;
              this.#trackChannelClose(channel);
              const ownsRoute = this.#routeChannels.get(targetRoute.id) === channel;
              if (ownsRoute) {
                this.#routeChannels.delete(targetRoute.id);
                if (
                  epoch === this.#epoch &&
                  (this.#control === null ||
                    this.#control.waiting ||
                    this.#activeRoutes.get(targetRoute.id)?.mode === "offline")
                )
                  this.#rebuildSnapshotFromActiveRoutes();
              }
              if (
                !connectSignal?.aborted &&
                (ownsRoute || !this.#routeChannels.has(targetRoute.id))
              ) {
                this.#setHostPath(
                  targetRoute,
                  epoch,
                  null,
                  reason === "relay_limited" ? { until: retryAt || null } : undefined,
                );
              }
              if (!settled) {
                settled = true;
                connectSignal?.removeEventListener("abort", onAbort);
                reject(new Error(reason ?? `Connect channel closed (${String(code ?? 4000)}).`));
              }
              if (epoch === this.#epoch && isExplicitRevocationClose(code, reason)) {
                this.#handleRouteRevoked(targetRoute);
              }
            },
          });
          if (!lifecycleSettled) {
            this.#openingChannels.add(channel);
            this.#channelHosts.set(channel, targetRoute.host);
            if (this.#backgrounded) {
              this.#pausedDirectChannels.add(channel);
              channel.relayOnly?.(true);
            }
          }
        } catch (error) {
          settled = true;
          connectSignal?.removeEventListener("abort", onAbort);
          reject(error);
        }
      });

    const wrapDirectOpen = (directResult: {
      readonly addr: DirectAddress;
      readonly result: DirectOpenResult;
    }): Promise<ConnectChannelLike> => {
      if (epoch !== this.#epoch) {
        directResult.result.transport.close();
        return Promise.reject(new Error("Offline."));
      }
      const { addr, result } = directResult;
      this.#recordWorkedAddress(route.host, addr);
      if (result.addresses.length > 0) {
        this.#recordLearnedAddresses(route.host, result.addresses);
      }
      return new Promise<ConnectChannelLike>((resolve, reject) => {
        let settled = false;
        let channel: ConnectChannelLike;
        channel = directTcpChannel(route, {
          encrypt: result.encrypt,
          decrypt: result.decrypt,
          attachToken: result.attachToken,
          peerHello: result.peerHello,
          transport: result.transport,
          kind: addr.kind,
          onDirectAddresses: (addresses) => {
            if (epoch === this.#epoch) this.#recordLearnedAddresses(route.host, addresses);
          },
          onpath: (path) => {
            if (path === "direct" || path === "lan" || path === "tailnet") this.#sendBlocks();
            this.#setHostPath(route, epoch, path);
          },
          onopen: (opened) => {
            this.#trackChannelOpen(opened, route.host);
            if (epoch === this.#epoch) {
              this.#routeChannels.set(route.id, opened);
              this.#setHostPath(route, epoch, addr.kind);
              if (addr.kind === "tailnet") void this.#probeUpgrade(route);
            }
            if (!settled) {
              settled = true;
              resolve(opened);
            }
          },
          onclose: (code, reason) => {
            this.#trackChannelClose(channel);
            if (this.#routeChannels.get(route.id) === channel) {
              this.#routeChannels.delete(route.id);
              if (epoch === this.#epoch) this.#rebuildSnapshotFromActiveRoutes();
            }
            this.#setHostPath(route, epoch, null);
            if (!settled) {
              settled = true;
              reject(new Error(reason ?? `Direct TCP channel closed (${String(code ?? 4000)}).`));
            }
          },
        });
      });
    };

    if (candidates.length === 0) {
      return openViaConnect(control!, signal);
    }

    if (canConnect) {
      // Race direct LAN/tailnet candidates against Connect so unreachable private IPs
      // away from home never stall channel open behind a TCP timeout.
      return new Promise<ConnectChannelLike>((resolve, reject) => {
        const directController = new AbortController();
        const connectController = new AbortController();
        let settled = false;
        let pending = 2;
        let lastError: unknown = new Error("Offline.");

        const cleanup = () => {
          signal?.removeEventListener("abort", onParentAbort);
        };
        const onParentAbort = () => {
          directController.abort(signal?.reason);
          connectController.abort(signal?.reason);
          if (!settled) {
            settled = true;
            cleanup();
            reject(signal?.reason ?? new Error("Aborted."));
          }
        };
        signal?.addEventListener("abort", onParentAbort, { once: true });

        const failOne = (error: unknown) => {
          if (settled) return;
          lastError = error;
          pending--;
          if (pending === 0) {
            settled = true;
            cleanup();
            reject(lastError);
          }
        };

        void this.#tryDirectOpen(route, candidates, directController.signal).then(
          (directResult) => {
            if (directResult === null) {
              failOne(new Error("Direct unavailable."));
              return;
            }
            if (settled) {
              directResult.result.transport.close();
              return;
            }
            settled = true;
            cleanup();
            connectController.abort();
            void wrapDirectOpen(directResult).then(resolve, reject);
          },
          failOne,
        );

        void openViaConnect(control!, connectController.signal).then((channel) => {
          if (settled) {
            channel.close();
            return;
          }
          settled = true;
          cleanup();
          directController.abort();
          resolve(channel);
        }, failOne);
      });
    }

    return (async () => {
      const directResult = await this.#tryDirectOpen(route, candidates, signal);
      if (directResult !== null) {
        return await wrapDirectOpen(directResult);
      }
      const latest = this.#activeRoutes.get(route.id) ?? route;
      const liveControl = this.#control;
      if (liveControl !== null && liveControl.active && latest.mode === "control") {
        return openViaConnect(liveControl, signal, latest);
      }
      throw new Error("Offline.");
    })();
  }

  #setHostPath(
    route: ConnectRouteRecord,
    epoch: number,
    path: ConnectChannelPath | null,
    limit?: { readonly until: number | null },
  ): void {
    if (epoch !== this.#epoch || route.service !== "host") return;
    if (path) {
      this.#hostPaths.set(route.host, path);
      this.#relayLimits.delete(route.host);
    } else this.#hostPaths.delete(route.host);
    if (limit) this.#relayLimits.set(route.host, limit);
    this.#setSnapshot({
      ...this.#snapshot,
      authorizedHosts: this.#snapshot.authorizedHosts.map((host) =>
        host.hostId === route.host ? { ...host, ...this.#hostConnection(route.host) } : host,
      ),
    });
  }

  #hostConnection(hostId: string): Pick<AuthorizedConnectHost, "path" | "relayLimit"> {
    return {
      path: this.#hostPaths.get(hostId) ?? null,
      relayLimit: this.#relayLimits.get(hostId) ?? null,
    };
  }

  #handleRouteRevoked(route: ConnectRouteRecord): void {
    this.#activeRoutes.delete(route.id);
    if (this.#directGrants.delete(route.id)) void this.#persistActiveProfile();
    if (route.service === "manage") {
      const slot = this.#management.get(route.host);
      if (slot?.route.id !== route.id) return;
      this.#management.delete(route.host);
      slot.abort.abort();
    }
    if (route.service === "host") {
      this.#registeredHostSlots.delete(route.host);
      this.#router.unregisterHost(route.host);
      this.#hostTokens.delete(route.host);
      this.#hostHints.delete(route.host);
      void this.#persistActiveProfile();
    } else if (route.service === "tet") {
      this.#registeredTetSlot = null;
      this.#router.unregisterTet();
    } else if (route.service === "storage") {
      this.#registeredStorageSlots.delete(route.id);
      this.#storage.revoke(route.id);
    }
    this.#rebuildSnapshotFromActiveRoutes();
  }

  async #probeHostHello(hostId: string, generation: number): Promise<void> {
    try {
      await this.#router.ensureHostClient(hostId);
    } catch {
      if (generation !== this.#generation) return;
    }
  }

  #rebuildSnapshotFromActiveRoutes(): void {
    const routes = [...this.#activeRoutes.values()];
    const hostRoutes = routes.filter((route) => route.service === "host");
    const tetRoute = routes.find((route) => route.service === "tet") ?? null;
    this.#syncSnapshotAndRegistrations(hostRoutes, tetRoute);
  }

  #syncSnapshotAndRegistrations(
    hostRoutes: ReadonlyArray<DirectoryRoute>,
    tetRoute: DirectoryRoute | null,
  ): void {
    const pinsByHostId = new Map(
      (this.#activeProfile?.hosts ?? []).map((host) => [host.id, host] as const),
    );
    const authorizedHosts: Array<AuthorizedConnectHost> = [];
    const registrations: Array<PlatformConnectionRegistration> = [];

    for (const route of hostRoutes) {
      const hint = this.#hostHints.get(route.host);
      const pin = pinsByHostId.get(route.host);
      const name = hint?.name ?? pin?.name ?? route.host.slice(0, 12);
      const httpBaseUrl = hostHttpBaseUrl(route.host);
      const wsBaseUrl = hostWsBaseUrl(route.host);
      const environmentId = (hint?.environmentId ?? null) as EnvironmentId | null;

      authorizedHosts.push({
        hostId: route.host,
        routeId: route.id,
        name,
        environmentId,
        httpBaseUrl,
        wsBaseUrl,
        online: this.#reachable(route),
        ...this.#hostConnection(route.host),
        dictation: this.#dictationHosts.has(route.host),
        threadRead: this.#threadReadHosts.has(route.host),
      });

      if (environmentId !== null) {
        const connectionId = `nostreka-connect:${route.host}`;
        let token = this.#hostTokens.get(route.host);
        if (token === undefined) {
          token = randomId();
          this.#hostTokens.set(route.host, token);
        }
        registrations.push(
          new BearerConnectionRegistration({
            target: new BearerConnectionTarget({
              environmentId,
              label: name,
              connectionId,
            }),
            profile: new BearerConnectionProfile({
              connectionId,
              environmentId,
              label: name,
              httpBaseUrl,
              wsBaseUrl,
            }),
            credential: new BearerConnectionCredential({ token }),
          }),
        );
      }
    }

    const tetGrant: AuthorizedTetGrant | null =
      tetRoute === null
        ? null
        : {
            hostId: tetRoute.host,
            routeId: tetRoute.id,
            name: pinsByHostId.get(tetRoute.host)?.name ?? tetRoute.host.slice(0, 12),
            owner:
              this.#snapshot.tetGrant?.routeId === tetRoute.id
                ? this.#snapshot.tetGrant.owner
                : null,
            homeEnvironmentId:
              this.#snapshot.tetGrant?.routeId === tetRoute.id
                ? this.#snapshot.tetGrant.homeEnvironmentId
                : null,
            online: this.#reachable(tetRoute),
          };

    this.#setSnapshot({
      ...this.#snapshot,
      directoryVersion: this.#lastAppliedVersion,
      phraseNeeds: this.#phraseNeeds,
      authorizedHosts,
      computers: this.#activeProfile?.hosts
        .filter(
          (h) =>
            !this.#contactOnly.includes(h.id) &&
            (h.manage || h.services.includes("host") || h.services.includes("tet")),
        )
        .map(({ id, name, manage, services }) => {
          if (this.#blockedComputers.has(id)) {
            return { hostId: id, name, runsAgents: false, status: "blocked" };
          }
          const route = this.#management.get(id)?.route;
          return {
            runsAgents: services.includes("host") && hostRoutes.some((r) => r.host === id),
            hostId: id,
            name,
            routeId: route?.id,
            status: !this.#supportsManagement
              ? "update"
              : !manage
                ? "confirm"
                : !route
                  ? "withdrawn"
                  : this.#reachable(route)
                    ? "online"
                    : "offline",
          };
        }),
      tetGrant,
      localNetworkDenied: this.#localNetworkDenied,
    });
    this.#publishRegistrations(registrations);
  }

  #noteUse(time: number): void {
    if (time <= this.#lastUsed) return;
    this.#lastUsed = time;
    void this.#persistActiveProfile();
  }

  async #handleExplicitRevocation(reason: string): Promise<void> {
    const idle = this.#lastUsed > 0 && Date.now() - this.#lastUsed >= IDLE_SIGN_OUT_MS;
    const credentials = this.#activeProfile?.credentials;
    this.#clearReconnectTimer();
    this.#generation++;
    this.#pendingClient = null;
    this.#passphraseReset = null;
    this.#approval = null;
    this.#teardownLiveState();
    this.#activeProfile = null;
    this.#hostHints.clear();
    this.#directGrants.clear();
    this.#directHosts.clear();
    this.#localNetworkDenied = false;
    const cleanup = Promise.all([
      this.#writeProfile(null),
      this.#push?.clear(credentials),
      clearPhoneKey().catch(() => {}),
    ]);
    this.#setSnapshot({
      phase: "revoked",
      signIn: null,
      authorizedHosts: [],
      tetGrant: null,
      lastError: idle
        ? msg("This phone was signed out after 30 days without use. Pair it again to continue.")
        : reason,
      ...(idle && { idle }),
    });
    this.#publishRegistrations([]);
    await cleanup;
  }

  async #persistActiveProfile(): Promise<void> {
    if (this.#activeProfile === null) return;
    const directGrants = [...this.#directGrants.values()];
    const directHosts = Object.fromEntries(this.#directHosts);
    await this.#writeProfile(
      {
        profile: this.#activeProfile,
        hostHints: Object.fromEntries(this.#hostHints),
        ...(this.#lastUsed > 0 && { lastUsed: this.#lastUsed }),
        ...(this.#contactOnly.length > 0 && { contactOnly: this.#contactOnly }),
        ...(directGrants.length > 0 && { directGrants }),
        ...(Object.keys(directHosts).length > 0 && { directHosts }),
      },
      true,
    ).catch(() => {});
  }

  #scheduleReconnect(generation: number): void {
    if (!this.#autoReconnect || this.#activeProfile === null) return;
    this.#clearReconnectTimer();
    const attempt = this.#reconnectAttempt++;
    const delay =
      attempt === 0
        ? RECONNECT_AFTER_LOSS_MS
        : Math.min(RECONNECT_MAX_DELAY_MS, RECONNECT_BASE_DELAY_MS * 2 ** Math.min(attempt - 1, 5));
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      if (generation !== this.#generation || this.#activeProfile === null) return;
      void this.#resumeProfile(this.#activeProfile);
    }, delay);
  }

  #clearReconnectTimer(): void {
    if (this.#reconnectTimer !== null) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
  }

  #clearManagement() {
    for (const slot of this.#management.values()) slot.abort.abort();
    this.#management.clear();
  }

  async mobilePeer(hostId: string, signal: AbortSignal) {
    const client = this.#activeClient;
    const control = this.#control;
    if (!client || !control?.active) return;
    const setting = await client.mobilePeer(hostId, signal);
    if (control === this.#control && control.active && !signal.aborted) return setting;
  }

  async changeMobilePeer(
    ...[hostId, passphrase, intent, review, signal]: Parameters<Connect["changeMobilePeer"]>
  ) {
    const client = this.#activeClient;
    const lost = this.#controlAbortController?.signal;
    if (!client || !this.#control?.active || !lost) throw new Error("Offline.");
    const request = new AbortController();
    const cancel = () => request.abort();
    signal.throwIfAborted();
    lost.throwIfAborted();
    signal.addEventListener("abort", cancel, { once: true });
    lost.addEventListener("abort", cancel, { once: true });
    try {
      await client.changeMobilePeer(hostId, passphrase, intent, review, request.signal);
    } finally {
      signal.removeEventListener("abort", cancel);
      lost.removeEventListener("abort", cancel);
      if (client === this.#activeClient && this.#activeProfile && client.unlocked) {
        this.#activeProfile = {
          ...client.mobileProfile(),
          pairingId: this.#activeProfile.pairingId,
        };
        await this.#persistActiveProfile();
      }
    }
  }

  getConnectOrigin(): string | null {
    return this.#activeClient?.origin ?? this.#activeProfile?.credentials.origin ?? null;
  }

  getSelfDeviceId(): string | null {
    return this.#activeClient?.id ?? null;
  }

  getKnownHostNames(): ReadonlyMap<string, string> {
    const names = new Map<string, string>();
    for (const host of this.#activeProfile?.hosts ?? []) {
      names.set(host.id, host.name);
    }
    for (const [hostId, hint] of this.#hostHints) {
      if (!names.has(hostId) && hint.name) names.set(hostId, hint.name);
    }
    return names;
  }

  canManageFleet(): boolean {
    return Boolean(this.#activeClient?.canManageFleet);
  }

  isFleetAuthorized(): boolean {
    return Boolean(this.#activeClient?.canManageFleet && this.#activeClient?.authorized);
  }

  supportsFleetManagement(): boolean {
    return this.#supportsManagement;
  }

  #requireFleetClient(): {
    readonly connect: ConnectClientLike;
    readonly control: ConnectControlLike;
    readonly generation: number;
  } {
    const connect = this.#activeClient;
    const control = this.#control;
    if (!connect || !control?.active) throw new Error("Offline.");
    return { connect, control, generation: this.#generation };
  }

  async #syncFleetSessionRoutes(
    connect: ConnectClientLike,
    control: ConnectControlLike,
    generation: number,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!connect.canManageFleet || !connect.syncSessionRoutes) return;
    await connect.syncSessionRoutes(signal).catch(() => {});
    if (generation !== this.#generation || signal?.aborted) return;
    if (connect === this.#activeClient) {
      this.#activeProfile = {
        ...connect.mobileProfile(),
        pairingId: this.#activeProfile?.pairingId,
      };
      await this.#persistActiveProfile();
    }
    if (control === this.#control && control.active) {
      await this.#handleDirectoryChange(connect, generation);
    }
  }

  async fleetStatus(signal?: AbortSignal): Promise<ConnectStatusResponse | null> {
    const { connect } = this.#requireFleetClient();
    return connect.status(signal);
  }

  async refreshFleet(signal?: AbortSignal): Promise<FleetViewResult> {
    const { connect } = this.#requireFleetClient();
    if (!connect.refreshFleet) throw new Error("Fleet management unavailable.");
    const view = await connect.refreshFleet(signal);
    // Connect can refuse a block for a device that is already gone. Only its full list proves that.
    if (view.roster) {
      const active = new Set(view.roster.filter(({ blocked }) => !blocked).map(({ id }) => id));
      for (const { block } of this.pendingBlocks())
        if (!active.has(block.target)) await this.ownerBlocks.remove(block).catch(() => {});
    }
    return view;
  }

  async unlockFleetForManagement(
    passphrase: string,
    signal?: AbortSignal,
  ): Promise<{ readonly changed: boolean; readonly added: ReadonlyArray<string> }> {
    const { connect, control, generation } = this.#requireFleetClient();
    const before = new Set((this.#activeProfile?.hosts ?? []).map((host) => host.id));
    let changed = false;
    if (connect.canManageFleet && connect.confirmFleet) {
      const result = await connect.confirmFleet(passphrase, signal);
      if (generation !== this.#generation || signal?.aborted)
        throw new Error("Connection changed.");
      changed = Boolean(result.changed);
      await this.#syncFleetSessionRoutes(connect, control, generation, signal);
    } else {
      const status = await connect.confirmMobile(passphrase, signal);
      if (generation !== this.#generation || signal?.aborted)
        throw new Error("Connection changed.");
      this.#activeProfile = {
        ...connect.mobileProfile(),
        pairingId: this.#activeProfile?.pairingId,
      };
      await this.#persistActiveProfile();
      const routes = await connect.routes(status);
      if (
        generation !== this.#generation ||
        control !== this.#control ||
        !control.active ||
        signal?.aborted
      )
        throw new Error("Connection changed.");
      if (isStaleDirectoryVersion(status.version, this.#lastAppliedVersion)) {
        await this.#handleDirectoryChange(connect, generation);
      } else {
        this.#lastAppliedVersion = status.version ?? this.#lastAppliedVersion;
        this.#applyRoutes(routes, control, generation, status);
        this.#applyBrowserRoutes(status, routes, control);
      }
    }
    // The passphrase settles every need, even when the directory has nothing newer to apply.
    if (this.#phraseNeeds.length > 0) {
      this.#phraseNeeds = [];
      this.#setSnapshot({ ...this.#snapshot, phraseNeeds: [] });
    }
    const after = this.#activeProfile?.hosts ?? [];
    const added = after.filter((host) => !before.has(host.id)).map((host) => host.name);
    return { changed, added };
  }

  async inspectFleetHost(id: string): Promise<FleetInspectHostResult | null> {
    const { connect } = this.#requireFleetClient();
    if (!connect.inspectFleetHost) throw new Error("Fleet management unavailable.");
    return connect.inspectFleetHost(id);
  }

  async addFleetHost(input: AddFleetHostInput, signal?: AbortSignal): Promise<Array<FleetHostPin>> {
    const { connect, control, generation } = this.#requireFleetClient();
    if (!connect.addFleetHost) throw new Error("Fleet management unavailable.");
    const hosts = await connect.addFleetHost(input);
    await connect.grantComputers?.(input.id).catch(() => {});
    await this.#syncFleetSessionRoutes(connect, control, generation, signal);
    return hosts;
  }

  async setFleetDevice(
    id: string,
    meta: Partial<FleetDeviceMeta> & { readonly name: string },
  ): Promise<{
    readonly hosts: Array<FleetHostPin>;
    readonly devices: Record<string, FleetDeviceMeta>;
  }> {
    const { connect, generation } = this.#requireFleetClient();
    if (!connect.setFleetDevice) throw new Error("Fleet management unavailable.");
    const result = await connect.setFleetDevice(id, meta);
    if (generation === this.#generation && this.#activeProfile) {
      let updated = false;
      const hosts = this.#activeProfile.hosts.map((host) => {
        if (host.id !== id || host.name === meta.name) return host;
        updated = true;
        return { ...host, name: meta.name };
      });
      if (updated) {
        this.#activeProfile = { ...this.#activeProfile, hosts };
        await this.#persistActiveProfile();
        this.#rebuildSnapshotFromActiveRoutes();
      }
      void this.#keepOfflineVault(connect, generation);
    }
    return result;
  }

  async removeFleetDevice(id: string, signal?: AbortSignal): Promise<boolean> {
    const { connect, control, generation } = this.#requireFleetClient();
    if (!connect.removeFleetDevice) throw new Error("Fleet management unavailable.");
    const removed = await connect.removeFleetDevice(id);
    await this.#syncFleetSessionRoutes(connect, control, generation, signal);
    return removed;
  }

  async removeComputer(id: string, signal?: AbortSignal): Promise<void> {
    const { connect, control, generation } = this.#requireFleetClient();
    if (!connect.removeComputer) throw new Error("Fleet management unavailable.");
    await connect.removeComputer(id);
    await connect.removeFleetDevice?.(id);
    await this.#syncFleetSessionRoutes(connect, control, generation, signal);
  }

  async saveFleetRoles(input: SaveFleetRolesInput, signal?: AbortSignal): Promise<FleetRolesState> {
    const { connect, control, generation } = this.#requireFleetClient();
    if (!connect.saveFleetRoles || !connect.reconcileFleetRoles)
      throw new Error("Fleet management unavailable.");
    await connect.saveFleetRoles(input);
    const roles = await connect.reconcileFleetRoles();
    await this.#syncFleetSessionRoutes(connect, control, generation, signal);
    return roles;
  }

  async reconcileFleetRoles(signal?: AbortSignal): Promise<FleetRolesState> {
    const { connect, control, generation } = this.#requireFleetClient();
    if (!connect.reconcileFleetRoles) throw new Error("Fleet management unavailable.");
    const roles = await connect.reconcileFleetRoles();
    await this.#syncFleetSessionRoutes(connect, control, generation, signal);
    return roles;
  }

  async saveBrowserAccess(input: SaveBrowserAccessInput, signal?: AbortSignal): Promise<void> {
    const { connect, control, generation } = this.#requireFleetClient();
    if (!connect.saveBrowserAccess) throw new Error("Fleet management unavailable.");
    await connect.saveBrowserAccess(input);
    await this.#syncFleetSessionRoutes(connect, control, generation, signal);
  }

  async personContacts(): Promise<Array<FleetPersonContact>> {
    const { connect } = this.#requireFleetClient();
    if (!connect.personContacts) throw new Error("Fleet management unavailable.");
    return connect.personContacts();
  }

  async withdrawPerson(id: string): Promise<void> {
    const { connect } = this.#requireFleetClient();
    if (!connect.withdrawPerson) throw new Error("Fleet management unavailable.");
    await connect.withdrawPerson(id);
  }

  async confirmManagement(passphrase: string, signal: AbortSignal) {
    await this.unlockFleetForManagement(passphrase, signal);
  }

  async openManagement(hostId: string, routeId: string, signal: AbortSignal) {
    const slot = this.#management.get(hostId);
    const client = this.#activeClient;
    if (
      !client ||
      !slot ||
      slot.route.id !== routeId ||
      slot.route.mode !== "control" ||
      !slot.control?.active
    )
      throw new Error("Access ended.");
    signal.throwIfAborted();
    // The host accepts just one management channel per grant, including stacked settings pages.
    if (!slot.shared) {
      const controller = new AbortController();
      const panel = this.#startManagement(slot, client, controller.signal);
      const shared = { panel, controller, readers: 0 };
      slot.shared = shared;
      const clear = () => {
        if (slot.shared === shared) delete slot.shared;
      };
      void panel.then((opened) => {
        if (!opened.active) clear();
        else opened.disconnected.addEventListener("abort", clear, { once: true });
      }, clear);
    }
    const shared = slot.shared;
    shared.readers++;
    signal.addEventListener(
      "abort",
      () => {
        if (--shared.readers === 0) {
          if (slot.shared === shared) delete slot.shared;
          shared.controller.abort();
        }
      },
      { once: true },
    );
    const panel = await shared.panel;
    signal.throwIfAborted();
    return panel;
  }

  async #startManagement(
    slot: RegisteredRouteSlot & { abort: AbortController },
    client: ConnectClientLike,
    signal: AbortSignal,
  ) {
    const opening = new AbortController();
    const lost = slot.abort.signal;
    let panel: ComputerManagement | undefined;
    const close = () => {
      opening.abort();
      panel?.close();
    };
    signal.throwIfAborted();
    signal.addEventListener("abort", close, { once: true });
    lost.addEventListener("abort", close, { once: true });
    const cleanup = () => {
      signal.removeEventListener("abort", close);
      lost.removeEventListener("abort", close);
    };
    try {
      const channel = await this.#openRouteChannel(slot.route, opening.signal);
      panel = new ComputerManagement(channel);
      panel.disconnected.addEventListener("abort", cleanup, { once: true });
      opening.signal.throwIfAborted();
      await panel.start(
        client.authorized
          ? (challenge) => client.managementProof(slot.route, challenge)
          : undefined,
      );
      opening.signal.throwIfAborted();
      return panel;
    } catch (error) {
      cleanup();
      close();
      throw error;
    }
  }

  /** Connect is unavailable, which withdraws nothing. Its next directory applies withdrawals. */
  #releaseConnect(): void {
    this.#clearBlockRetry();
    this.#clearManagement();
    this.#control?.release?.();
    this.#controlAbortController?.abort();
    this.#controlAbortController = null;
    this.#control?.close();
    this.#control = null;
    this.#lastAppliedVersion = null;
    this.#directoryRefreshInFlight = false;
    this.#directoryRefreshDirty = false;
    for (const [hostId, { route }] of this.#registeredHostSlots) {
      if (this.#independent(route.id) || this.#hasDirectCandidates(route)) continue;
      this.#registeredHostSlots.delete(hostId);
      this.#router.unregisterHost(hostId);
      this.#hostTokens.delete(hostId);
      this.#hostPaths.delete(hostId);
      this.#dictationHosts.delete(hostId);
      this.#threadReadHosts.delete(hostId);
      this.#relayLimits.delete(hostId);
    }
    if (
      this.#registeredTetSlot &&
      !this.#independent(this.#registeredTetSlot.route.id) &&
      !this.#hasDirectCandidates(this.#registeredTetSlot.route)
    ) {
      this.#registeredTetSlot = null;
      this.#router.unregisterTet();
    }
  }

  #teardownLiveState(): void {
    this.#epoch++;
    this.#clearBlockRetry();
    this.#clearManagement();
    this.#blockedComputers.clear();
    this.#controlAbortController?.abort();
    this.#controlAbortController = null;
    this.#control?.close();
    this.#control = null;
    this.#lastAppliedVersion = null;
    this.#directoryRefreshInFlight = false;
    this.#directoryRefreshDirty = false;
    this.#activeClient?.lock();
    this.#activeClient = null;
    this.#activeRoutes.clear();
    this.#upgradingRoutes.clear();
    // A channel that works without Connect does not end with the connection above.
    for (const channel of [...this.#openingChannels, ...this.#openChannels]) channel.close();
    this.#routeChannels.clear();
    this.#openingChannels.clear();
    this.#openChannels.clear();
    this.#hostPaths.clear();
    this.#dictationHosts.clear();
    this.#threadReadHosts.clear();
    this.#relayLimits.clear();
    this.#registeredHostSlots.clear();
    this.#registeredTetSlot = null;
    this.#registeredStorageSlots.clear();
    this.#storage.clear();
    this.#browserTabs.clear();
    this.#hostTokens.clear();
    this.#router.clearHosts();
    this.#router.unregisterTet();
  }

  #setSnapshot(next: ConnectSessionSnapshot): void {
    this.#snapshot = next;
    for (const listener of this.#listeners) listener(next);
  }

  #publishRegistrations(next: ReadonlyArray<PlatformConnectionRegistration>): void {
    if (sameRegistrations(this.#registrations, next)) return;
    this.#registrations = next;
    for (const listener of this.#registrationListeners) listener(next);
  }
}

export function createNostrekaConnectSession(
  options?: NostrekaConnectSessionOptions,
): NostrekaConnectSession {
  return new NostrekaConnectSession(options);
}

export const nostrekaConnectSession = new NostrekaConnectSession();
