import type { ComputerManagement, ManagedProvider } from "./computerManagement";

export function linkDeadline(row: ManagedProvider) {
  const expires = Date.parse(row.auth.action?.expiresAt ?? "");
  return Number.isFinite(expires) ? expires : Infinity;
}

export type RegistryLink = {
  instanceId: string;
  elicitationId: string;
  outcome: "accepted" | "cancelled" | "expired" | "failed";
};

export function registryLinkState(row: ManagedProvider, last?: RegistryLink) {
  const { action, status } = row.auth;
  const same =
    last?.instanceId === row.instanceId && (!action || action.elicitationId === last.elicitationId);
  // An accepted handoff consumes the link. Its deadline no longer describes the sign-in.
  if (status === "authenticated" || (same && last.outcome === "accepted")) return {};
  if (same && (last.outcome === "expired" || last.outcome === "failed")) {
    return { problem: last.outcome };
  }
  return { deadline: linkDeadline(row) };
}

// The host publishes the result asynchronously. A probe that times out can leave
// the cached snapshot without a replacement link until a fresh check is requested.
export function followRegistrySignIn(
  instanceId: string,
  elicitationId: string,
  openUntil?: string,
) {
  const deadline = Date.parse(openUntil ?? "");
  const tracked = Number.isFinite(deadline);
  const started = Date.now();
  let refreshed = false;
  const follow = {
    // Allow one cached read after the host closes the link and offers a retry.
    until: tracked ? deadline + 4000 : started + 90_000,
    refresh() {
      if (tracked || refreshed || Date.now() < started + 60_000) return false;
      refreshed = true;
      follow.until = Math.max(follow.until, Date.now() + 30_000);
      return true;
    },
    waiting(rows: ManagedProvider[]) {
      const row = rows.find((p) => p.instanceId === instanceId);
      if (!row?.enabled || row.driver !== "acpRegistry" || row.applicationOnly) return false;
      const { action, status, canAuthenticate, canLogout } = row.auth;
      if (status === "authenticated" || canLogout) return false;
      return action ? action.elicitationId === elicitationId : !canAuthenticate;
    },
  };
  return follow;
}

// By computer, outside the page: a browser sign-in is still followed after leaving it and coming back.
export const registrySignIns = new Map<string, ReturnType<typeof followRegistrySignIn>>();

export function pollProviderProgress(
  panel: ComputerManagement,
  updating: boolean,
  followUntil: number | undefined,
  reload: () => void,
) {
  if (!updating && !followUntil) return;
  const until = updating ? Infinity : (followUntil ?? 0);
  const timer = setInterval(
    () => {
      if (!panel.active || Date.now() >= until) {
        clearInterval(timer);
        return;
      }
      reload();
    },
    updating ? 1500 : 4000,
  );
  return () => clearInterval(timer);
}

export async function providerForAuth(
  panel: ComputerManagement,
  row: ManagedProvider,
  retry: boolean,
) {
  const registryRetry = retry && row.driver === "acpRegistry";
  const rows = await panel.request("listProviders", registryRetry ? { refresh: true } : {});
  const fresh = rows.find((p) => p.instanceId === row.instanceId);
  if (!fresh?.enabled || fresh.applicationOnly || fresh.driver !== row.driver) return;
  // A retry presents the replacement link for explicit consent. Never accept it here.
  if (!registryRetry && fresh.auth.action?.elicitationId !== row.auth.action?.elicitationId) return;
  return fresh;
}

export async function createProviderAccount(
  panel: ComputerManagement,
  input: { displayName: string; driver: "claudeAgent" | "codex" | "acpRegistry"; agentId?: string },
  reload: () => void,
  formOpen: () => boolean,
) {
  const { instanceId } = await panel.request("createProviderInstance", input);
  // The settings write can finish before the engine publishes the instance.
  let row: ManagedProvider | undefined;
  for (const delay of [0, 250, 500, 750, 1000]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (!panel.active) return;
    const rows = await panel
      .request("listProviders", delay ? {} : { refresh: true })
      .catch(() => undefined);
    if (!panel.active) return;
    row = rows?.find((p) => p.instanceId === instanceId && p.driver === input.driver);
    if (row || !rows) break;
  }
  reload();
  return formOpen() ? { instanceId, row } : undefined;
}
