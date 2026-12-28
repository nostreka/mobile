import { useFocusEffect } from "@react-navigation/native";
import * as WebBrowser from "expo-web-browser";
import { msg, part, plural } from "gt-react-native";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { MessageResolver } from "../../i18n/messages";
import { useNowAfter } from "../../lib/clock";
import type {
  ConnectDeviceEntry,
  ConnectStatusResponse,
  FleetDeviceMeta,
  FleetHostPin,
  FleetViewResult,
  OfflineFleet,
} from "../../nostreka/connect/NostrekaConnect.d.mts";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { nostrekaHostRouter } from "../../nostreka/hostRouter";
import type { HostLoad } from "../../nostreka/remoteClient";
import { useConnectSession } from "../../nostreka/useConnectSession";
import type { FleetConfirmationResult } from "./ComputerSettingsRouteScreen";

export const VALID_CONNECT_ID = /^[\w-]{43}$/;
export const LOAD_FRESH_MS = 30_000;
const LOAD_TIMEOUT_MS = 12_000;

export interface FleetComputerGroup {
  readonly key: string;
  readonly primary: ConnectDeviceEntry;
  readonly devices: ReadonlyArray<ConnectDeviceEntry>;
  readonly hosts: ReadonlyArray<ConnectDeviceEntry>;
  readonly browsers: ReadonlyArray<ConnectDeviceEntry>;
  readonly hasSidebar: boolean;
  readonly name: string;
  readonly isUnknown: boolean;
  readonly system: string | undefined;
  readonly lastActive: number;
  readonly services: ReadonlySet<string>;
  readonly pins: ReadonlyArray<FleetHostPin>;
  readonly online: boolean;
  readonly blocked: boolean;
  readonly someBlocked: boolean;
  readonly browserOnly: boolean;
  readonly household: boolean;
  readonly duplicateName: boolean;
}

export type HostLoadReading =
  | { readonly failed: false; readonly sample: HostLoad; readonly at: number }
  | { readonly failed: true; readonly at: number };

export function errorStatus(error: unknown): number | undefined {
  return typeof error === "object" && error !== null && "status" in error
    ? (error as { readonly status?: number }).status
    : undefined;
}

export function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { readonly code?: string }).code
    : undefined;
}

export function deviceTypeLabel(device: ConnectDeviceEntry, m: MessageResolver): string {
  if (device.operator && device.services?.includes("browser")) return m(msg("Remote browser"));
  if (device.operator) return m(msg("Host"));
  if (device.session) {
    return device.kind === "mobile" ? m(msg("Mobile app")) : m(msg("Web browser"));
  }
  return m(msg("Nostreka browser"));
}

export function formatRelativeDay(
  timestamp: number | undefined,
  locale: string,
  m: MessageResolver,
): string {
  if (!timestamp) return m(msg("never"));
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return m(msg("just now"));
  if (diff < 3_600_000) {
    const minutes = Math.max(1, Math.floor(diff / 60_000));
    return m(msg`${{ minutes }}m ago`);
  }
  const midnight = new Date().setHours(0, 0, 0, 0);
  if (timestamp >= midnight) return m(msg("today"));
  if (timestamp >= new Date(midnight - 1).setHours(0, 0, 0, 0)) return m(msg("yesterday"));
  return new Date(timestamp).toLocaleDateString(locale);
}

export function groupFleetDevices(
  devices: ReadonlyArray<ConnectDeviceEntry>,
  hosts: ReadonlyArray<FleetHostPin>,
  devicesMeta: Readonly<Record<string, FleetDeviceMeta>>,
  knownNames: ReadonlyMap<string, string>,
  locale: string,
): {
  readonly computers: ReadonlyArray<FleetComputerGroup>;
  readonly sessions: ReadonlyArray<ConnectDeviceEntry>;
} {
  const hostMap = new Map(hosts.map((host) => [host.id, host] as const));
  const groups = new Map<
    string,
    {
      key: string;
      devices: Array<ConnectDeviceEntry>;
      hosts: Array<ConnectDeviceEntry>;
      browsers: Array<ConnectDeviceEntry>;
      hasSidebar: boolean;
    }
  >();
  const sessions: Array<ConnectDeviceEntry> = [];

  for (const device of devices) {
    // The owner's key in the vault is not a computer.
    if (device.vaulted) continue;
    if (device.session) {
      sessions.push(device);
      continue;
    }
    const key = device.computer || device.id;
    let group = groups.get(key);
    if (!group) {
      group = { key, devices: [], hosts: [], browsers: [], hasSidebar: false };
      groups.set(key, group);
    }
    group.devices.push(device);
    if (device.operator) group.hosts.push(device);
    else group.browsers.push(device);
    if (device.sidebar) group.hasSidebar = true;
  }

  const raw = [...groups.values()].map((group) => {
    const primary = group.hosts[0] ?? group.devices[0]!;
    const meta =
      devicesMeta[primary.id] ?? group.devices.map((d) => devicesMeta[d.id]).find(Boolean);
    const pin = group.hosts.map((d) => hostMap.get(d.id)).find(Boolean);
    const known = group.devices.map((d) => knownNames.get(d.id)).find(Boolean);
    const name = meta?.name ?? pin?.name ?? known ?? primary.id;
    const isUnknown = !meta?.name && !pin?.name && !known;
    const system = group.browsers.map((d) => devicesMeta[d.id]?.system).find(Boolean);
    const lastActive = Math.max(0, ...group.browsers.map((d) => d.lastUsed ?? 0));
    const services = new Set(
      group.hosts.flatMap((d) => hostMap.get(d.id)?.services ?? d.services ?? []),
    );
    const pins = group.hosts
      .map((d) => hostMap.get(d.id))
      .filter((entry): entry is FleetHostPin => entry !== undefined);
    const online = group.hosts.some((d) => d.online);
    const blocked = group.devices.every((d) => d.blocked);
    const someBlocked = group.devices.some((d) => d.blocked);
    const browserOnly = group.hosts.length === 0;
    const household = group.devices.some((d) => devicesMeta[d.id]?.household);
    return {
      ...group,
      primary,
      name,
      isUnknown,
      system,
      lastActive,
      services,
      pins,
      online,
      blocked,
      someBlocked,
      browserOnly,
      household,
      duplicateName: false,
    };
  });

  const counts = new Map<string, number>();
  for (const computer of raw) counts.set(computer.name, (counts.get(computer.name) ?? 0) + 1);
  const computers: Array<FleetComputerGroup> = raw.map((computer) => ({
    ...computer,
    duplicateName: (counts.get(computer.name) ?? 0) > 1,
  }));
  computers.sort(
    (a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name, locale),
  );
  return { computers, sessions };
}

/** The saved Fleet in the shape of Connect's list. It says who exists, not who is online. */
export function offlineFleetDevices({
  hosts,
  devices,
}: OfflineFleet): ReadonlyArray<ConnectDeviceEntry> {
  const pins = new Map(hosts.map((host) => [host.id, host] as const));
  return Object.entries(devices).map(([id, { name, kind, computer, native }]) => ({
    id,
    publicKey: "",
    phrase: "",
    name,
    kind,
    computer,
    operator: pins.has(id),
    services: pins.get(id)?.services,
    session: !pins.has(id) && native !== true && (kind === "mobile" || kind === "browser"),
  }));
}

export function findComputerGroup(
  computers: ReadonlyArray<FleetComputerGroup>,
  computerId: string,
): FleetComputerGroup | undefined {
  return computers.find(
    (computer) =>
      computer.key === computerId || computer.devices.some((device) => device.id === computerId),
  );
}

export function roleSummary(
  computer: FleetComputerGroup,
  hosts: ReadonlyArray<FleetHostPin>,
  locale: string,
  m: MessageResolver,
): string {
  const items: Array<string> = [];
  const hostMap = new Map(hosts.map((host) => [host.id, host] as const));
  if (computer.browsers.length > 0) items.push(m(msg("Nostreka browser")));
  if (computer.system) items.push(computer.system);
  if (computer.services.has("host")) items.push(m(msg("Runs agents")));
  const isHome = computer.hosts.some((d) => hostMap.get(d.id)?.roles?.home === true);
  if (isHome) items.push(m(msg("Tet home")));
  if (computer.services.has("tools") && !computer.services.has("host")) {
    items.push(m(msg("Tools for Tet")));
  }
  if (computer.services.has("browser")) items.push(m(msg("Remote browser")));
  if (computer.services.has("storage")) items.push(m(msg("Stores Space files")));
  if (computer.household) items.push(m(msg("Shared with household")));
  if (computer.duplicateName && !computer.isUnknown) items.push(computer.primary.id.slice(0, 12));
  if (computer.lastActive > 0 && !computer.online) {
    const when = formatRelativeDay(computer.lastActive, locale, m);
    items.push(m(msg`Last active ${{ when }}`));
  }
  return items.join(" · ");
}

export function computerStateLabel(
  computer: FleetComputerGroup,
  m: MessageResolver,
): string | undefined {
  if (computer.blocked) return m(msg("Blocked"));
  if (computer.browserOnly) return undefined;
  return computer.online ? m(msg("Online")) : m(msg("Offline"));
}

export function formatHostLoadText(
  reading: HostLoadReading | undefined,
  now: number,
  locale: string,
  m: MessageResolver,
  detailed = false,
): string | null {
  if (!reading) return null;
  if (reading.failed) return m(msg("No reading"));
  const sampledAt = reading.sample.sampledAt || reading.at;
  const time = new Date(sampledAt).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  if (Math.abs(now - sampledAt) > LOAD_FRESH_MS) {
    return m(msg`Outdated reading · ${{ time }}`);
  }
  const percent = (value: number) =>
    value.toLocaleString(locale, { style: "percent", maximumFractionDigits: 0 });
  const gigabytes = (bytes: number) =>
    (bytes / 2 ** 30).toLocaleString(locale, { maximumFractionDigits: 1 });
  const cpu =
    reading.sample.cpuUtilization === null
      ? // oxlint-disable-next-line t3code/no-em-dash-copy -- spec requires CPU — when CPU utilization is unavailable
        m(msg("CPU —"))
      : m(msg`CPU ${{ cpu: percent(reading.sample.cpuUtilization) }}`);
  const total = reading.sample.totalMemoryBytes;
  const used = Math.max(0, total - reading.sample.availableMemoryBytes);
  const ram =
    total > 0
      ? m(
          msg`RAM ${{ memory: percent(used / total) }} · ${{ used: gigabytes(used) }} / ${{ total: gigabytes(total) }} GB`,
        )
      : null;
  const parts = [cpu, ram, detailed ? m(msg`Sampled at ${{ time }}`) : null].filter(Boolean);
  return parts.join(" · ");
}

export function formatServicesList(services: ReadonlyArray<string>, m: MessageResolver): string {
  const labels: Record<string, string> = {
    host: m(msg("Runs agents")),
    tet: m(msg("Tet")),
    tools: m(msg("Tools for Tet")),
    storage: m(msg("Stores Space files")),
    browser: m(msg("Remote browser")),
  };
  return services.map((service) => labels[service] ?? service).join(" · ");
}

export function sessionDisplayName(
  device: ConnectDeviceEntry,
  unlocked: boolean,
  selfId: string | null,
  devicesMeta: Readonly<Record<string, FleetDeviceMeta>>,
  m: MessageResolver,
): string {
  if (!unlocked) {
    return device.id === selfId ? m(msg("This phone")) : device.id;
  }
  return (
    devicesMeta[device.id]?.name ||
    (device.kind === "mobile" ? m(msg("Mobile app")) : m(msg("Web browser")))
  );
}

export function formatSessionCountHeader(
  count: number,
  latest: number,
  locale: string,
  m: MessageResolver,
): string {
  const when = formatRelativeDay(latest || undefined, locale, m);
  return m(
    msg`${plural({ count }, { one: part`${{ count }} session`, other: part`${{ count }} sessions` })} · last used ${{ when }}`,
  );
}

export function formatFailedLogoutCount(count: number, m: MessageResolver): string {
  return m(
    msg`Couldn’t log out ${plural({ count }, { one: part`${{ count }} session`, other: part`${{ count }} sessions` })}. Try again.`,
  );
}

export function openBlockDevicesFlow(
  label: string,
  devices: ReadonlyArray<ConnectDeviceEntry>,
  allDevices: ReadonlyArray<ConnectDeviceEntry>,
  m: MessageResolver,
  onReturned: () => void,
): void {
  const active = devices.filter((device) => !device.blocked).slice(0, 32);
  if (active.length === 0) return;
  const isIssuer = active.some((device) => device.manager);
  const managers = allDevices.filter((device) => device.manager && !device.blocked);
  const isLastManager =
    managers.length > 0 && managers.every((mgr) => active.some((device) => device.id === mgr.id));
  const idLines = active.map((device) => `${deviceTypeLabel(device, m)}: ${device.id}`).join("\n");
  const extraWarning = isLastManager
    ? m(
        msg(
          "This is the last Fleet manager. Blocking it stops new access changes until you set up Fleet again.",
        ),
      )
    : isIssuer
      ? m(msg("This computer set up Fleet."))
      : null;
  const paragraphs = [
    idLines,
    m(
      msg(
        "Offline hosts learn about the block when they reconnect. It doesn’t delete downloaded files or end connections set up without Connect.",
      ),
    ),
    m(msg("You can’t undo a block. Next, confirm these IDs in your account.")),
    ...(extraWarning ? [extraWarning] : []),
  ];
  void Dialog.confirm({
    title: m(msg`Block ${{ name: label }}?`),
    message: paragraphs.join("\n\n"),
    confirmText: m(msg("Continue to block")),
    destructive: true,
    onConfirm: () => {
      const origin =
        session.getConnectOrigin() ??
        (process.env.EXPO_PUBLIC_NOSTREKA_CONNECT_URL?.trim() || "https://ai.nos.re");
      const url = `${origin.replace(/\/$/, "")}/login#block=${active.map((d) => d.id).join(".")}`;
      void WebBrowser.openBrowserAsync(url)
        .catch(() => {
          Dialog.alert(m(msg("Could not open the sign-in page.")));
        })
        .finally(onReturned);
    },
  });
}

export interface FleetActionOptions {
  readonly key?: string;
  readonly rethrow?: boolean;
  readonly onError?: (error: unknown) => void;
}

export interface PendingFleetPrompt {
  readonly mode: "unlock" | "confirm";
  readonly title: string;
  readonly target?: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly action?: () => Promise<void>;
  readonly options?: FleetActionOptions;
}

const EMPTY_READINGS: ReadonlyMap<string, HostLoadReading> = new Map();

async function loadFleetSnapshot(signal: AbortSignal): Promise<
  | {
      readonly ok: true;
      readonly dirStatus: ConnectStatusResponse | null;
      readonly fleetView: FleetViewResult | null;
      readonly needsUnlock: boolean;
      readonly unlocked: boolean;
      readonly supported: boolean;
      readonly selfId: string | null;
      readonly knownNames: ReadonlyMap<string, string>;
    }
  | { readonly ok: false }
> {
  try {
    let status = await session.fleetStatus(signal);
    if (signal.aborted) return { ok: false };
    const canManage = session.canManageFleet();
    let view: FleetViewResult | null = null;
    let needsUnlock = false;
    if (canManage) {
      try {
        view = await session.refreshFleet(signal);
        if (view.roster && status) status = { ...status, devices: view.roster };
        else needsUnlock = true;
      } catch (error) {
        if (signal.aborted) return { ok: false };
        if (errorStatus(error) === 403) {
          needsUnlock = true;
        } else {
          return { ok: false };
        }
      }
    }
    if (signal.aborted) return { ok: false };
    return {
      ok: true,
      dirStatus: status,
      fleetView: view,
      needsUnlock,
      unlocked: canManage && !needsUnlock,
      supported: session.supportsFleetManagement() || status?.sessionManage === 1,
      selfId: session.getSelfDeviceId(),
      knownNames: session.getKnownHostNames(),
    };
  } catch {
    return { ok: false };
  }
}

export function useFleetData(onAccessLost?: () => void) {
  const { phase, directoryVersion } = useConnectSession();
  const [loaded, setLoaded] = useState<{
    readonly tick: number;
    readonly version: number | string | null | undefined;
    readonly dirStatus: ConnectStatusResponse | null;
    readonly fleetView: FleetViewResult | null;
    readonly failed: boolean;
    readonly needsUnlock: boolean;
    readonly unlocked: boolean;
    readonly supported: boolean;
    readonly selfId: string | null;
    readonly knownNames: ReadonlyMap<string, string>;
  }>(() => ({
    tick: -1,
    version: undefined,
    dirStatus: null,
    fleetView: null,
    failed: false,
    needsUnlock: false,
    unlocked: session.canManageFleet(),
    supported: session.supportsFleetManagement(),
    selfId: session.getSelfDeviceId(),
    knownNames: session.getKnownHostNames(),
  }));
  const [readings, setReadings] = useState<ReadonlyMap<string, HostLoadReading>>(EMPTY_READINGS);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [active, setActive] = useState(AppState.currentState === "active");
  const notifyAccessLost = useEffectEvent(() => {
    onAccessLost?.();
  });

  const clearReadings = useCallback(() => {
    setReadings(EMPTY_READINGS);
  }, []);

  const reload = useCallback(() => {
    setRefreshing(true);
    setReloadTick((tick) => tick + 1);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clear live host readings in background and refresh on foreground return
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        setActive(false);
        setReadings(EMPTY_READINGS);
      } else {
        setActive(true);
        setReloadTick((tick) => tick + 1);
      }
    });
    return () => subscription.remove();
  }, []);

  // Another Fleet screen may have changed something while it covered this one.
  const covered = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (covered.current) setReloadTick((tick) => tick + 1);
      covered.current = false;
      return () => {
        covered.current = true;
      };
    }, []),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- close Fleet if access is revoked or locked
  useEffect(() => {
    if (phase === "revoked" || phase === "signed-out") {
      notifyAccessLost();
    }
  }, [phase]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch Fleet directory, vault view, and host CPU/RAM load on open, directory changes, and refresh
  useEffect(() => {
    if (phase !== "connected") return;
    const controller = new AbortController();
    const { signal } = controller;
    const tick = reloadTick;
    const version = directoryVersion;

    const loadAll = async () => {
      const snapshot = await loadFleetSnapshot(signal);
      if (signal.aborted) return;
      if (!snapshot.ok) {
        setLoaded((prev) => ({
          ...prev,
          tick,
          version,
          failed: true,
          unlocked: session.canManageFleet() && !prev.needsUnlock,
          supported: session.supportsFleetManagement() || prev.dirStatus?.sessionManage === 1,
          selfId: session.getSelfDeviceId(),
          knownNames: session.getKnownHostNames(),
        }));
        setRefreshing(false);
        return;
      }
      setLoaded({
        tick,
        version,
        dirStatus: snapshot.dirStatus,
        fleetView: snapshot.fleetView,
        failed: false,
        needsUnlock: snapshot.needsUnlock,
        unlocked: snapshot.unlocked,
        supported: snapshot.supported,
        selfId: snapshot.selfId,
        knownNames: snapshot.knownNames,
      });
      if (!snapshot.unlocked) setReadings(EMPTY_READINGS);
      setRefreshing(false);

      const status = snapshot.dirStatus;
      if (!snapshot.unlocked || !active || !status?.devices) return;
      const hostIds = [
        ...new Set(
          status.devices
            .filter(
              (device) =>
                device.operator &&
                device.online &&
                !device.blocked &&
                nostrekaHostRouter.getHostOrigins(device.id) !== null,
            )
            .map((device) => device.id),
        ),
      ];
      if (hostIds.length === 0) {
        setReadings(EMPTY_READINGS);
        return;
      }
      await Promise.all(
        hostIds.map(async (hostId) => {
          const reqController = new AbortController();
          const abortReq = () => reqController.abort();
          signal.addEventListener("abort", abortReq, { once: true });
          const timer = setTimeout(abortReq, LOAD_TIMEOUT_MS);
          const sample = await nostrekaHostRouter
            .hostLoad(hostId, reqController.signal)
            .catch(() => null);
          clearTimeout(timer);
          signal.removeEventListener("abort", abortReq);
          if (signal.aborted || !session.canManageFleet()) return;
          const entry: HostLoadReading = sample
            ? { failed: false, sample, at: Date.now() }
            : { failed: true, at: Date.now() };
          setReadings((prev) => {
            const next = new Map(prev);
            next.set(hostId, entry);
            return next;
          });
        }),
      );
    };

    void loadAll();
    return () => controller.abort();
  }, [phase, directoryVersion, reloadTick, active]);

  const accessEnded = phase === "revoked" || phase === "signed-out";
  const effectiveReadings =
    phase === "connected" && active && loaded.unlocked ? readings : EMPTY_READINGS;
  let nextExpiry: number | null = null;
  for (const reading of effectiveReadings.values()) {
    if (reading.failed) continue;
    const expiry = (reading.sample.sampledAt || reading.at) + LOAD_FRESH_MS + 50;
    if (nextExpiry === null || expiry < nextExpiry) nextExpiry = expiry;
  }
  const now = useNowAfter(nextExpiry);

  return {
    phase,
    dirStatus: accessEnded ? null : loaded.dirStatus,
    fleetView: accessEnded ? null : loaded.fleetView,
    readings: effectiveReadings,
    now,
    loading: phase === "connected" && loaded.tick < 0,
    refreshing: phase === "connected" && refreshing,
    offline: phase !== "connected" || loaded.failed,
    unlocked: !accessEnded && loaded.unlocked,
    supported: loaded.supported,
    selfId: loaded.selfId,
    knownNames: loaded.knownNames,
    reload,
    clearReadings,
  };
}

export function useAuthorizedFleetAction(
  m: MessageResolver,
  reload: () => void,
  onNotFound?: () => void,
) {
  const [prompt, setPrompt] = useState<PendingFleetPrompt | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [drift, setDrift] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const openUnlock = useCallback(() => {
    setDrift(null);
    setPrompt({
      mode: "unlock",
      title: m(msg("Unlock Fleet")),
      description: m(
        msg(
          "See your computers and sessions, and reach newly added computers. You can change access for 30 minutes.",
        ),
      ),
      confirmLabel: m(msg("Unlock")),
    });
  }, [m]);

  const execute = useCallback(
    async (
      target: string,
      action: () => Promise<void>,
      options?: FleetActionOptions,
    ): Promise<boolean> => {
      const key = options?.key ?? target;
      setBusyKey(key);
      try {
        await action();
        setBusyKey(null);
        reload();
        return true;
      } catch (error) {
        setBusyKey(null);
        if (errorCode(error) === "passphrase") {
          setPrompt({
            mode: "confirm",
            title: m(msg("Confirm the access change")),
            target,
            description: m(
              msg("Enter your Fleet passphrase. We won’t ask again for the next 30 minutes."),
            ),
            confirmLabel: m(msg("Confirm")),
            action,
            options,
          });
          return false;
        }
        if (options?.onError) {
          options.onError(error);
          return false;
        }
        if (options?.rethrow) {
          throw error;
        }
        const status = errorStatus(error);
        if (status === 409) {
          setDrift(
            errorCode(error) === "tet-contacts"
              ? m(msg("Withdraw contacts with other people’s Tets before moving Tet home."))
              : m(msg("Fleet changed on another computer. Check it and try again.")),
          );
          reload();
          return false;
        }
        if (status === 404) {
          setNotice(m(msg("This computer is no longer in Fleet.")));
          reload();
          onNotFound?.();
          return false;
        }
        setNotice(m(msg("Couldn’t confirm the change. Checking…")));
        reload();
        return false;
      }
    },
    [m, reload, onNotFound],
  );

  const runAuthorized = useCallback(
    async (
      target: string,
      action: () => Promise<void>,
      options?: FleetActionOptions,
    ): Promise<boolean> => {
      setDrift(null);
      setNotice(null);
      if (!session.isFleetAuthorized()) {
        setPrompt({
          mode: "confirm",
          title: m(msg("Confirm the access change")),
          target,
          description: m(
            msg("Enter your Fleet passphrase. We won’t ask again for the next 30 minutes."),
          ),
          confirmLabel: m(msg("Confirm")),
          action,
          options,
        });
        return false;
      }
      return execute(target, action, options);
    },
    [execute, m],
  );

  const handlePromptSuccess = useCallback(
    (result: FleetConfirmationResult) => {
      const current = prompt;
      setPrompt(null);
      if (!current) return;
      if (current.mode === "unlock") {
        if (result.added.length > 0) {
          setNotice(m(msg`Added access to ${{ names: result.added.join(", ") }}.`));
        }
        reload();
        return;
      }
      if (result.changed) {
        setDrift(m(msg("Fleet changed on another computer. Check it and try again.")));
        reload();
        return;
      }
      if (current.action) {
        void execute(current.target ?? current.title, current.action, current.options);
      }
    },
    [execute, m, prompt, reload],
  );

  return {
    prompt,
    notice,
    drift,
    busyKey,
    setNotice,
    setDrift,
    openUnlock,
    runAuthorized,
    dismissPrompt: () => setPrompt(null),
    handlePromptSuccess,
  };
}
