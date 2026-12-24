import type { LimitAccount } from "@t3tools/shared/usageLimits";
import type { ModelRoutingStateResult, ModelRoutingWindowState } from "@t3tools/contracts";

type Reading = ModelRoutingWindowState & { remaining: number | null };
type Group = { name: string; hosts: Set<string>; windows: Map<string, Reading> };
const byRemaining = (a: Reading | undefined, b: Reading | undefined) =>
  (a?.remaining ?? Infinity) - (b?.remaining ?? Infinity);

// Match client/view/usage-data.js. Pool.known describes ranking headroom, not each window.
export function collectRoutingLimits(
  hosts: readonly { name: string; state: ModelRoutingStateResult }[],
  now: number,
) {
  const groups = new Map<string, Group>();
  for (const { name, state } of hosts) {
    for (const pool of state.pools) {
      if (!pool.published) continue;
      const group: Group = groups.get(pool.poolId) ?? {
        name: pool.poolId,
        hosts: new Set(),
        windows: new Map(),
      };
      groups.set(pool.poolId, group);
      group.hosts.add(name);
      for (const w of pool.windows) {
        const key = JSON.stringify([w.windowId, w.model]);
        const old = group.windows.get(key);
        const stale =
          state.poolBudgetFresh === false ||
          w.stale ||
          (!!w.resetsAt && (Date.parse(w.resetsAt) || 0) <= now);
        const left = w.exhausted ? 0 : w.remainingPercent;
        const remaining =
          !stale && w.state !== "unknown" && left !== null && Number.isFinite(left)
            ? Math.max(0, Math.min(100, left))
            : null;
        if (
          !old ||
          (old.remaining === null && remaining !== null) ||
          ((old.remaining === null) === (remaining === null) &&
            Date.parse(w.observedAt) > Date.parse(old.observedAt))
        ) {
          group.windows.set(key, { ...w, remaining, stale });
        }
      }
    }
  }
  return [...groups.values()]
    .map((g) => ({ ...g, hosts: [...g.hosts], windows: [...g.windows.values()].sort(byRemaining) }))
    .sort((a, b) => byRemaining(a.windows[0], b.windows[0]));
}

export function accountOrigin(account: Pick<LimitAccount, "sourceLabel" | "environments">) {
  return account.sourceLabel ? { source: account.sourceLabel } : { signedIn: account.environments };
}
