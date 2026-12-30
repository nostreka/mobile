import type { ConnectAttachInfo } from "./control.d.mts";
import type { ConnectRouteRecord, OwnerBlock } from "./transport.d.mts";

export type FleetServiceName = "host" | "tet" | "tools" | "storage" | "browser";

export interface FleetHostPin {
  readonly id: string;
  readonly name: string;
  readonly services: Array<FleetServiceName>;
  readonly placement?: "open" | "existing-only";
  readonly roles?: { readonly home?: boolean; readonly agents?: boolean; readonly peer?: boolean };
}

export interface PeerSetting {
  readonly choice: boolean | null | "blocked";
  readonly retry: boolean;
  readonly alone: boolean;
}

export interface PeerIntent {
  readonly seen: boolean;
  readonly enabled: boolean;
}

export interface MobileHostPin {
  readonly peer?: {
    readonly fingerprint: string;
    readonly choice: boolean | null;
    readonly alone?: boolean;
    readonly retry?: boolean;
  };
  readonly manage?: string;
  readonly id: string;
  readonly name: string;
  readonly services: Array<"host" | "tet" | "storage">;
}

export interface ConnectCredentials {
  readonly origin: string;
  readonly publicKey: string;
  readonly privateKey: string;
  readonly name: string;
  readonly access: string;
  readonly expires?: number;
  readonly instance?: string;
  readonly salt?: string;
  readonly pinnedOrigin?: string;
  readonly owner?: string;
  readonly sealed?: boolean;
  readonly mobile?: boolean;
  readonly syncOwner?: string;
  readonly revision?: number;
  readonly epoch?: number;
  readonly format?: number;
  /** Connect confirmed that the owner's key is only in the vault. */
  readonly separateOwner?: boolean;
  /** The last encrypted vault that the passphrase opened. */
  readonly offlineVault?: string;
  /** A later download, not opened yet. */
  readonly pendingVault?: string;
}

/** The saved vault, opened with the passphrase. It can only sign blocks. */
export interface OfflineFleet {
  readonly hosts: ReadonlyArray<FleetHostPin>;
  /** Without this phone and the owner's key, which cannot be blocked here. */
  readonly devices: Readonly<Record<string, FleetDeviceMeta>>;
  sign(target: string): Promise<OwnerBlock>;
}

export interface ConnectMobileProfile {
  readonly credentials: ConnectCredentials;
  readonly hosts: Array<MobileHostPin>;
}

export interface ConnectDeviceEntry {
  readonly id: string;
  readonly publicKey: string;
  readonly name: string;
  readonly phrase: string;
  readonly kind?: string;
  readonly computer?: string;
  readonly online?: boolean;
  readonly pending?: boolean;
  readonly blocked?: boolean;
  readonly session?: boolean;
  readonly lastUsed?: number;
  readonly operator?: boolean;
  readonly manager?: boolean;
  readonly vaulted?: boolean;
  readonly sidebar?: boolean;
  readonly approvedBy?: string;
  readonly services?: ReadonlyArray<string>;
  readonly phoneKey?: "face-id" | "biometric";
}

export interface FleetSecurityEvent {
  readonly id: number;
  readonly kind: "device-added" | "passphrase-changed";
  readonly deviceId?: string | null;
  readonly actorId?: string | null;
  readonly at: number;
}

export interface PhoneAddRequest {
  readonly id: string;
  readonly kind: "web" | "browser";
  readonly name: string;
  readonly origin: string;
  readonly nonce: string;
}

export interface ExportedPhoneKey {
  readonly owner: string;
  readonly recipient: string;
  readonly context: string;
  readonly salt: string;
  readonly key: string;
  readonly ownerKey: string;
}

export interface PassphraseChange {
  readonly before: string;
  readonly after: string;
  readonly previous: string;
}

/** After a lost answer nobody knows which passphrase Connect holds until it is asked again. */
export type PassphraseChangeResult = "changed" | "unchanged" | "unsure";

export function parsePhoneAddRequest(text: string): PhoneAddRequest | null;

export interface BlockDevice {
  readonly id: string;
  readonly kind: "host" | "storage" | "browser-host" | "browser" | "session";
  readonly blocked: boolean;
  readonly online: boolean;
  readonly lastUsed?: number;
  readonly old?: boolean;
}

export interface OldFleet {
  readonly id: string;
  readonly until: number;
}

export interface ConnectStatusResponse {
  readonly newFleet?: 1;
  readonly blockDevices?: ReadonlyArray<BlockDevice>;
  readonly oldFleets?: ReadonlyArray<OldFleet>;
  readonly replacement?: { readonly at: number; readonly restored: boolean };
  readonly sessionManage?: 1;
  /** Hosts that take only conversations with Tet, never management. Older servers omit it. */
  readonly contactOnly?: ReadonlyArray<string>;
  readonly peer?: 1;
  readonly status: "sign-in" | "first" | "pending" | "connected";
  readonly fleet: number;
  readonly wire: number;
  readonly instance: string;
  readonly salt: string;
  readonly version?: string | number;
  readonly stun?: string;
  /** Set by a Connect that can give sessions access to Browser tabs. */
  readonly browserSessions?: number;
  /** Set by a Connect that takes signed blocks, when the owner's key is only in the vault. */
  readonly ownerVaulted?: true;
  /** The digest of the current vault. Older servers omit it. */
  readonly vaultHash?: string;
  readonly manager?: boolean;
  readonly sidebar?: boolean;
  readonly devices?: ReadonlyArray<ConnectDeviceEntry>;
  readonly routes?: ReadonlyArray<Record<string, unknown>>;
  readonly fleetEvents?: ReadonlyArray<FleetSecurityEvent>;
}

export interface FleetDeviceMeta {
  readonly name: string;
  readonly kind?: string;
  readonly computer?: string;
  readonly household?: boolean;
  readonly native?: boolean;
  readonly system?: string;
  readonly browserAccess?: boolean;
}

export interface FleetRolesState {
  readonly error?: boolean;
  readonly peer?: boolean;
  readonly proposal?: {
    readonly home: string | null;
    readonly agents: ReadonlyArray<string>;
  };
  readonly reviewPeers?: ReadonlyArray<string>;
  readonly linkedPeers?: ReadonlyArray<string>;
}

export interface FleetViewResult {
  readonly hosts: Array<FleetHostPin>;
  readonly unlistedHosts: Array<FleetHostPin>;
  readonly devices: Record<string, FleetDeviceMeta>;
  readonly roles: FleetRolesState;
  /** Everyone in the Fleet, while the passphrase from the last 30 minutes still counts. */
  readonly roster?: ConnectStatusResponse["devices"];
}

export interface FleetConfirmResult extends FleetViewResult {
  readonly changed: boolean;
}

export interface FleetInspectHostResult {
  readonly id: string;
  readonly services: Array<FleetServiceName>;
  readonly pending?: boolean;
}

export interface FleetPersonContact {
  readonly id: string;
  readonly home: string;
  readonly peer: string;
  readonly name: string | null;
  readonly mutual: boolean;
}

export interface SaveFleetRolesInput {
  readonly home?: string | null;
  readonly agents?: ReadonlyArray<string>;
  readonly host?: string;
  readonly enabled?: boolean;
  readonly reviewed?: ReadonlyArray<string>;
  readonly peer?: string;
  readonly reviewPeers?: ReadonlyArray<string>;
}

export interface SaveBrowserAccessInput {
  readonly primary?: string;
  readonly peer?: string;
  readonly enabled?: boolean;
}

export interface AddFleetHostInput {
  readonly id: string;
  readonly name: string;
  readonly services: ReadonlyArray<FleetServiceName>;
  readonly agents?: boolean;
  readonly peer?: boolean;
  readonly browser?: boolean;
  readonly exclude?: ReadonlyArray<string>;
  readonly local?: boolean;
}

export interface ConnectSignInInfo {
  readonly id: string;
  readonly url: string;
  readonly phrase: string;
}

export interface ConnectUnlockResult {
  readonly owner: string;
  readonly recipient: string;
  readonly hosts: Array<FleetHostPin>;
  readonly unlistedHosts: Array<FleetHostPin>;
  readonly devices: Record<
    string,
    {
      readonly name: string;
      readonly kind?: string;
      readonly computer?: string;
      readonly household?: boolean;
      readonly native?: boolean;
      readonly browserAccess?: boolean;
    }
  >;
  readonly syncAvailable: boolean;
}

export const fleetWarning: string;

export function phrase(id: string): string;

export function phraseKind(salt: Uint8Array): FleetPhraseKind;

/** Six suggested words, or a passphrase the person made up, which is taken literally. */
export type FleetPhraseKind = "words" | "own";

interface MobileFleetOptions {
  readonly session: "mobile";
  readonly save: (next: Connect) => Promise<void>;
}

export class Connect {
  startNewFleet(
    passphrase: string,
    kind: FleetPhraseKind,
    options: MobileFleetOptions,
    signal?: AbortSignal,
  ): Promise<Connect>;
  restoreFleet(
    passphrase: string,
    id: string,
    options: MobileFleetOptions,
    signal?: AbortSignal,
  ): Promise<Connect>;
  showMoveCode(passphrase: string, signal?: AbortSignal): Promise<string>;
  nextMoveCode(): string;
  checkMoves(
    signal?: AbortSignal,
  ): Promise<{ code: string | null; moved: Array<{ id: string; name: string }> }>;
  hideMoveCode(): void;
  readonly origin: string;
  readonly id: string;
  readonly name: string;
  readonly signIn: ConnectSignInInfo;
  readonly unlocked: boolean;
  readonly canManageFleet: boolean;
  readonly authorized: boolean;
  managementProof(route: ConnectRouteRecord, challenge: string): Promise<string>;
  confirmMobile(passphrase: string, signal?: AbortSignal): Promise<ConnectStatusResponse>;
  /** Reasons to ask for the passphrase. Empty when typing it would change nothing. */
  phraseNeeds(status: ConnectStatusResponse): Array<string>;
  confirmFleet(passphrase: string, signal?: AbortSignal): Promise<FleetConfirmResult>;
  refreshFleet(signal?: AbortSignal): Promise<FleetViewResult>;
  fleetView(status?: ConnectStatusResponse): FleetViewResult;
  syncSessionRoutes(signal?: AbortSignal): Promise<Array<ConnectRouteRecord>>;
  inspectFleetHost(id: string): Promise<FleetInspectHostResult | null>;
  addFleetHost(input: AddFleetHostInput): Promise<Array<FleetHostPin>>;
  grantComputers(host: string): Promise<void>;
  setFleetDevice(
    id: string,
    entry: Partial<FleetDeviceMeta> & { readonly name: string },
  ): Promise<{
    readonly hosts: Array<FleetHostPin>;
    readonly devices: Record<string, FleetDeviceMeta>;
  }>;
  removeFleetDevice(id: string): Promise<boolean>;
  removeComputer(id: string): Promise<void>;
  saveFleetRoles(input: SaveFleetRolesInput): Promise<{
    readonly hosts: Array<FleetHostPin>;
    readonly unlistedHosts: Array<FleetHostPin>;
  }>;
  reconcileFleetRoles(): Promise<FleetRolesState>;
  saveBrowserAccess(input: SaveBrowserAccessInput): Promise<{
    readonly hosts: Array<FleetHostPin>;
    readonly devices: Record<string, FleetDeviceMeta>;
  }>;
  personContacts(): Promise<Array<FleetPersonContact>>;
  withdrawPerson(id: string): Promise<void>;
  mobilePeer(id: string, signal: AbortSignal): Promise<PeerSetting | undefined>;
  changeMobilePeer(
    id: string,
    passphrase: string,
    intent: PeerIntent | undefined,
    review: (choice: boolean | null, retry: boolean) => Promise<boolean | undefined>,
    signal: AbortSignal,
  ): Promise<void>;

  static restore(
    credentials: ConnectCredentials,
    options?: { readonly originalOwner?: boolean; readonly checkSidebar?: () => void },
  ): Promise<Connect>;

  static begin(
    server: string,
    name: string,
    signal?: AbortSignal,
    options?: {
      readonly operator?: boolean;
      readonly services?: ReadonlyArray<string>;
      readonly checkSidebar?: () => void;
    },
  ): Promise<Connect>;

  credentials(): ConnectCredentials;
  attach(signal?: AbortSignal): Promise<ConnectAttachInfo>;
  status(
    signal?: AbortSignal,
    options?: { readonly version?: string | number; readonly wait?: boolean; readonly summary?: 1 },
  ): Promise<ConnectStatusResponse | null>;
  lock(): void;
  createFleetVault(
    passphrase: string,
    hosts: readonly FleetHostPin[],
    devices?: Record<string, { name: string; kind: string }>,
    kind?: FleetPhraseKind,
  ): Promise<void>;
  phraseKind(signal?: AbortSignal, fleet?: string): Promise<FleetPhraseKind>;
  unlockFleet(passphrase: string, signal?: AbortSignal): Promise<ConnectUnlockResult>;
  exportPhoneKey(passphrase: string, signal?: AbortSignal): Promise<ExportedPhoneKey>;
  unlockFleetWithPhoneKey(phoneKey: ExportedPhoneKey, signal?: AbortSignal): Promise<void>;
  setPhoneKeyStatus(
    input:
      | {
          readonly enabled: true;
          readonly biometry: "face-id" | "biometric";
          readonly salt: string;
        }
      | { readonly enabled: false },
    signal?: AbortSignal,
  ): Promise<unknown>;
  approveScannedDevice(
    request: PhoneAddRequest,
    signal?: AbortSignal,
  ): Promise<{ readonly id: string; readonly name: string; readonly kind: "web" | "browser" }>;
  changeFleetPassphrase(
    next: string,
    repeated: string,
    kind: FleetPhraseKind,
    signal?: AbortSignal,
    options?: { readonly pending?: (change: PassphraseChange, key: ExportedPhoneKey) => void },
  ): Promise<PassphraseChangeResult>;
  checkFleetPassphraseChange(
    change: PassphraseChange,
    signal?: AbortSignal,
  ): Promise<PassphraseChangeResult>;
  allowFleet(options: {
    readonly recipient: string;
    readonly sidebar?: boolean;
    readonly manage?: string;
    readonly edit?: {
      readonly host: string;
      readonly access: "edit";
      readonly homeEnvironmentId: string;
      readonly spaceId: string;
    };
    readonly web?: boolean;
    readonly mobile?: boolean;
  }): Promise<ConnectStatusResponse | null>;
  mobileProfile(): ConnectMobileProfile;
  refreshOfflineVault(signal?: AbortSignal): Promise<void>;
  openOfflineFleet(passphrase: string): Promise<OfflineFleet>;
  forwardBlock(block: OwnerBlock, signal?: AbortSignal): Promise<void>;
  resumeMobile(
    hosts: ReadonlyArray<MobileHostPin>,
    signal?: AbortSignal,
  ): Promise<ConnectStatusResponse>;
  routes(status: ConnectStatusResponse, operatorPin?: string): Promise<Array<ConnectRouteRecord>>;
  cancel(): Promise<unknown>;
  leaveTab(): Promise<unknown>;
}
