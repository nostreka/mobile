import type { ConnectAttachInfo } from "./control.d.mts";
import type { ConnectRouteRecord } from "./transport.d.mts";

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
  readonly pending?: boolean;
  readonly blocked?: boolean;
  readonly session?: boolean;
  readonly lastUsed?: number;
  readonly operator?: boolean;
  readonly manager?: boolean;
  readonly sidebar?: boolean;
  readonly approvedBy?: string;
  readonly services?: ReadonlyArray<string>;
}

export interface ConnectStatusResponse {
  readonly sessionManage?: 1;
  readonly status: "sign-in" | "first" | "pending" | "connected";
  readonly fleet: number;
  readonly wire: number;
  readonly instance: string;
  readonly salt: string;
  readonly version?: string | number;
  readonly stun?: string;
  /** Set by a Connect that can give sessions access to Browser tabs. */
  readonly browserSessions?: number;
  readonly manager?: boolean;
  readonly sidebar?: boolean;
  readonly devices?: ReadonlyArray<ConnectDeviceEntry>;
  readonly routes?: ReadonlyArray<Record<string, unknown>>;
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

export class Connect {
  readonly origin: string;
  readonly id: string;
  readonly name: string;
  readonly signIn: ConnectSignInInfo;
  readonly unlocked: boolean;
  readonly authorized: boolean;
  managementProof(route: ConnectRouteRecord, challenge: string): Promise<string>;
  confirmMobile(passphrase: string, signal: AbortSignal): Promise<ConnectStatusResponse>;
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
    options?: { readonly version?: string | number; readonly wait?: boolean },
  ): Promise<ConnectStatusResponse | null>;
  lock(): void;
  createFleetVault(
    passphrase: string,
    hosts: readonly FleetHostPin[],
    devices?: Record<string, { name: string; kind: string }>,
  ): Promise<void>;
  unlockFleet(passphrase: string, signal?: AbortSignal): Promise<ConnectUnlockResult>;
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
  resumeMobile(
    hosts: ReadonlyArray<MobileHostPin>,
    signal?: AbortSignal,
  ): Promise<ConnectStatusResponse>;
  routes(status: ConnectStatusResponse, operatorPin?: string): Promise<Array<ConnectRouteRecord>>;
  cancel(): Promise<unknown>;
  leaveTab(): Promise<unknown>;
}
