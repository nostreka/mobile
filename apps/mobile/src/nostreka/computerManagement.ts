import type {
  McpStartupMessageInput,
  McpStartupMessageResult,
  AcpRegistryAcceptUrlAuthInput,
  AcpRegistryAcceptUrlAuthResult,
  AcpRegistrySearchResult,
  AgentMcpServers,
  CloudSpeechProvider,
  DatabaseStorageStatus,
  IdleCompactionMode,
  ManagedRetention,
  ManagedStoragePreview,
  McpGatewayServers,
  McpGatewaySignInStartResult,
  McpServerConfig,
  ProviderAuthState,
  ProviderAuthStartInput,
  ProviderAuthCompleteInput,
  ProviderAuthCancelInput,
  ProviderAuthRespondInput,
  ProviderInstallCancelInput,
  ProviderInstallState,
  ProviderMcpSignInStartInput,
  ProviderMcpSignInStartResult,
  ProviderMcpSignInCompleteInput,
  ProviderMcpSignInCompleteResult,
  ProviderSetupInput,
  ProviderUsageAccess,
  ProviderConsumeResetCreditInput,
  ProviderConsumeResetCreditResult,
  ServerProvider,
  ServerProviderUpdateInput,
  ServerSettings,
  StorageCleanupReport,
  StorageCleanupSettings,
  UsageLimitSourceSnapshots,
  UsageSummary,
  UsageSummaryInput,
} from "@t3tools/contracts";
import type { ConnectChannelLike } from "./connect/transport.d.mts";

export type ManagedProvider = Pick<
  ServerProvider,
  | "driver"
  | "instanceId"
  | "installed"
  | "availability"
  | "enabled"
  | "applicationOnly"
  | "status"
  | "version"
  | "installedVersion"
  | "mcpStartupFailures"
  | "usageLimits"
> & {
  displayName: string;
  /** Why an enabled provider doesn't work. Older hosts send none, and newer ones can add reasons. */
  problem?: string;
  auth: Pick<ServerProvider["auth"], "status" | "action" | "canLogout"> & {
    canAuthenticate: boolean;
  };
  setup?: { canInstall: boolean; documentationUrl?: string };
  versionAdvisory?: { status: string; canUpdate: boolean; latestVersion?: string };
  updateState?: { status: string; message?: string };
  usageAccess?: ProviderUsageAccess;
};
export type Retention = Pick<
  StorageCleanupSettings,
  "worktreeAfterDays" | "logsAfterDays" | "browserArtifactsAfterDays"
>;
export type ManagedLimits = Pick<
  StorageCleanupSettings,
  "managedBudgetGiB" | "setupReserveGiB" | "managedRetention"
>;
type Source = {
  kind: "http" | "cliproxy";
  url: string;
  label?: string;
  enabled: boolean;
  managementKeySet?: boolean;
};
type Defaults = Pick<
  ServerSettings,
  | "defaultRuntimeMode"
  | "autoResumeLimitedThreads"
  | "promptSuggestionsEnabled"
  | "autoUpdateProviders"
> & { idleCompaction: IdleCompactionMode };
export type ComputerSettings = Defaults & {
  mcpServers: Record<string, McpServerConfig>;
  mcpGatewayEnabled?: boolean;
  usageLimitSources: Record<string, Source>;
  storageCleanup: Retention;
  managedStorage?: Required<ManagedLimits> & {
    managedRetention: Required<Omit<ManagedRetention, "discardLocalChanges" | "scratchHours">>;
  };
  worktreeRules: { custom: boolean; removesUntracked: boolean };
};
type Patch = Partial<Defaults> & {
  storageCleanup?: ManagedLimits;
  mcpServers?: Record<string, McpServerConfig | null>;
  mcpGatewayEnabled?: boolean;
  usageLimitSources?: Record<string, (Source & { managementKey?: string }) | null>;
};
export type StoragePreview = {
  managedStorage?: ManagedStoragePreview;
  entries: Array<{
    outcome: "remove" | "keep" | "unknown";
    kind: string;
    threadId?: string | null;
    path?: string | null;
    threadTitle?: string;
    reason: string;
  }>;
  categories: Array<{
    kind: string;
    bytes?: number;
    bytesComplete?: boolean;
    counts: Record<"remove" | "keep" | "unknown", number>;
    removable: { bytes: number; bytesComplete: boolean };
  }>;
};
export type DictationEngine = "local" | CloudSpeechProvider;
/** `prefer` is the person's language. It picks the local model while recognition is automatic. */
type Prefer = { prefer: string };
export type ComputerDictationSettings = {
  engine: DictationEngine | null;
  language: string;
  keys: Record<CloudSpeechProvider, boolean>;
  model: {
    id: string;
    name: string;
    size: number;
    state: "downloadable" | "downloading" | "verifying" | "installed";
    downloaded?: number;
    failed: boolean;
  };
};
/** Access and state stay open strings, so a newer host can add values this app doesn't know. */
export type ComputerAddon = {
  name: string;
  access: string[] | null;
  enabled: boolean;
  state: string;
};
/** For `keybindings.rules` both sides are the number of shortcuts only that side has. */
export type SettingsDifference = { key: string; shared: unknown; local: unknown };
/** State and reason stay open strings, so a newer host can add values this app doesn't know. */
export type SharedSettingsState = {
  state: string;
  reason?: string;
  pending?: number;
  differences?: SettingsDifference[];
};
type Install = Omit<ProviderInstallState, "canRemove" | "executablePath" | "source">;
type Methods = {
  listProviders: [{ refresh?: boolean }, ManagedProvider[]];
  getHostSettings: [undefined, ComputerSettings];
  setHostSettings: [Patch, true];
  getUsageLimits: [
    { refresh?: boolean },
    { providers: ManagedProvider[]; sources: UsageLimitSourceSnapshots },
  ];
  "server.getUsageSummary": [UsageSummaryInput, UsageSummary];
  setProviderUsageAccess: [ProviderSetupInput & { usageAccess: ProviderUsageAccess }, true];
  "provider.consumeResetCredit": [
    ProviderConsumeResetCreditInput,
    ProviderConsumeResetCreditResult,
  ];
  setProviderEnabled: [ProviderSetupInput & { enabled: boolean }, true];
  "provider.auth.subscribe": [ProviderSetupInput, true];
  "provider.auth.start": [ProviderAuthStartInput, ProviderAuthState];
  "provider.auth.respond": [ProviderAuthRespondInput, ProviderAuthState];
  "provider.auth.complete": [ProviderAuthCompleteInput, ProviderAuthState];
  "provider.auth.cancel": [ProviderAuthCancelInput, ProviderAuthState];
  "provider.auth.logout": [ProviderSetupInput, unknown];
  "provider.install.status": [ProviderSetupInput, Install];
  "provider.install.start": [ProviderSetupInput, Install];
  "provider.install.cancel": [ProviderInstallCancelInput, Install];
  "server.updateProvider": [ServerProviderUpdateInput, ManagedProvider[]];
  "server.searchAcpRegistry": [{ query: string; limit: number }, AcpRegistrySearchResult];
  "server.prepareAcpRegistryAgent": [{ agentId: string }, unknown];
  "server.acceptAcpRegistryUrlAuth": [
    AcpRegistryAcceptUrlAuthInput,
    AcpRegistryAcceptUrlAuthResult,
  ];
  createProviderInstance: [
    { driver: "codex" | "claudeAgent" | "acpRegistry"; displayName: string; agentId?: string },
    ProviderSetupInput,
  ];
  renameProviderInstance: [ProviderSetupInput & { displayName: string }, true];
  listProviderThreads: [ProviderSetupInput, Array<{ threadId: string; title: string }>];
  removeProviderInstance: [ProviderSetupInput, true];
  "tools.agentMcpServers": [undefined, AgentMcpServers];
  "provider.mcpSignIn.start": [ProviderMcpSignInStartInput, ProviderMcpSignInStartResult];
  "provider.mcpSignIn.complete": [ProviderMcpSignInCompleteInput, ProviderMcpSignInCompleteResult];
  "provider.mcpStartupMessage": [McpStartupMessageInput, McpStartupMessageResult];
  "mcpGateway.servers": [undefined, McpGatewayServers];
  "mcpGateway.signIn.start": [{ server: string }, McpGatewaySignInStartResult];
  "mcpGateway.signIn.complete": [
    { server: string; callbackUrl: string },
    ProviderMcpSignInCompleteResult,
  ];
  "mcpGateway.signOut": [{ server: string }, void];
  "server.getStorageCleanupReport": [undefined, StorageCleanupReport | null];
  "server.getDatabaseStorage": [undefined, DatabaseStorageStatus | null];
  cancelStoragePreview: [{ includeManagedStorage: boolean }, boolean];
  "server.previewStorageCleanup": [
    { storageCleanup: Retention } | { storageCleanup: ManagedLimits; includeManagedStorage: true },
    StoragePreview,
  ];
  "server.runStorageCleanup": [{ storageCleanup: Retention }, StorageCleanupReport];
  "dictation.state": [Prefer, ComputerDictationSettings];
  "dictation.choose": [
    Prefer & { engine?: DictationEngine | null; language?: string },
    ComputerDictationSettings,
  ];
  "dictation.download": [Prefer, true];
  "dictation.cancel": [Prefer, true];
  "dictation.remove": [Prefer, true];
  "addons.list": [undefined, ComputerAddon[]];
  "addons.set": [{ name: string; enabled: boolean }, ComputerAddon[]];
  "settingsSync.state": [undefined, SharedSettingsState];
  "settingsSync.set": [{ on: boolean; use?: "shared" | "local" }, SharedSettingsState];
  "dictation.setKey": [{ provider: CloudSpeechProvider; key: string | null }, true];
};
type Method = keyof Methods;
type Capabilities = { methods: string[]; challenge?: string; criticalUntil?: number };
type Reply = {
  id: number;
  error?: boolean;
  code?: string;
  value: unknown;
  state?: ProviderAuthState;
};
const long = new Set([
  "server.updateProvider",
  "server.prepareAcpRegistryAgent",
  "server.runStorageCleanup",
  "server.previewStorageCleanup",
  "server.getUsageSummary",
  "mcpGateway.servers",
  "mcpGateway.signIn.complete",
]);

// Adapted from nostreka/nostreka@8757258ea1b481d036929978bd5afcc51b7be6fe (client/remote-providers.mjs).
export class ComputerManagement {
  #pending = new Map<number, (reply?: Reply) => void>();
  #sequence = 0;
  #capabilities?: Capabilities;
  #channel: ConnectChannelLike;
  #onAuth?: (state: ProviderAuthState) => void;
  watchAuth(listener: (state: ProviderAuthState) => void) {
    this.#onAuth = listener;
    return () => {
      if (this.#onAuth === listener) this.#onAuth = undefined;
    };
  }
  readonly #disconnect = new AbortController();
  get disconnected() {
    return this.#disconnect.signal;
  }
  constructor(channel: ConnectChannelLike) {
    this.#channel = channel;
    channel.onmessage = (message) => {
      const reply = message as Reply;
      if (reply?.state) this.#onAuth?.(reply.state);
      else this.#pending.get(reply?.id)?.(reply);
    };
    channel.onclose = () => {
      for (const finish of this.#pending.values()) finish();
      this.#disconnect.abort();
    };
  }
  close() {
    this.#channel.close();
  }
  get active() {
    return this.#channel.active;
  }
  get criticalUntil() {
    return this.#capabilities?.criticalUntil ?? 0;
  }
  supports(method: Method) {
    return this.#capabilities?.methods.includes(method) === true;
  }
  async start(prove?: (challenge: string) => Promise<string>) {
    const read = async (proof?: string) =>
      (await this.#send("capabilities", {}, proof)) as Capabilities;
    const initial = await read();
    if (!initial?.challenge || !Array.isArray(initial.methods)) throw new Error("Update required.");
    this.#capabilities = prove ? await read(await prove(initial.challenge)) : initial;
    if (prove && !(this.criticalUntil > Date.now())) throw new Error("Confirmation expired.");
  }
  async request<M extends Method>(
    method: M,
    ...args: Methods[M][0] extends undefined ? [] : [Methods[M][0]]
  ): Promise<Methods[M][1]> {
    if (!this.supports(method)) throw new Error("Update required.");
    if (
      (method.startsWith("provider.auth.") || method === "server.acceptAcpRegistryUrlAuth") &&
      Date.now() >= this.criticalUntil
    )
      throw Object.assign(new Error("Confirmation required."), { code: "passphrase" });
    return (await this.#send(method, args[0] ?? {})) as Methods[M][1];
  }
  #send(method: Method | "capabilities", input: object, proof?: string) {
    return new Promise<unknown>((resolve, reject) => {
      if (!this.active) return reject(new Error("Disconnected."));
      const id = ++this.#sequence;
      const finish = (reply?: Reply) => {
        if (!this.#pending.delete(id)) return;
        clearTimeout(timer);
        if (!reply || reply.error)
          reject(Object.assign(new Error("Computer request failed."), { code: reply?.code }));
        else resolve(reply.value);
      };
      const timer =
        long.has(method) || ("refresh" in input && input.refresh)
          ? undefined
          : setTimeout(finish, 45000);
      this.#pending.set(id, finish);
      this.#channel.recordUse?.();
      this.#channel.send({ id, method, input, ...(proof && { proof }) }).catch(() => finish());
    });
  }
}
