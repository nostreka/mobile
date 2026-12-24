import { EnvironmentId, type ModelRoutingStateResult } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";

/**
 * Whether the last finished limits refresh for an environment failed. Not kept
 * alive: the limits view mounts it, and leaving the view forgets old failures.
 */
const limitsRefreshFailedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(false).pipe(Atom.withLabel(`mobile:limits-refresh-failed:${environmentId}`)),
);

export async function refreshEnvironmentLimits(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  options: { readonly automatic?: boolean } = {},
): Promise<void> {
  if (!options.automatic) {
    const host = registry.get(environmentPresentations.presentationAtom(environmentId));
    if (
      host?.connection.phase === "connected" &&
      host.serverConfig?.environment.capabilities.threadModelRouting
    ) {
      registry.refresh(serverEnvironment.modelRoutingState({ environmentId, input: {} }));
    }
  }
  // One refresh runs per environment at a time, so results land in the order
  // they were started and the newest outcome always wins.
  const result = await refreshUsageLimits(
    environmentId,
    () =>
      runAtomCommand(
        registry,
        serverEnvironment.refreshProviders,
        { environmentId, input: { limitsOnly: true, fresh: options.automatic !== true } },
        { reportFailure: false },
      ),
    options.automatic,
  );
  if (result === undefined) return;
  registry.set(limitsRefreshFailedAtom(environmentId), result._tag === "Failure");
}

// Mounting starts an automatic refresh, which refreshUsageLimits throttles to
// one every few minutes per environment.
const limitsAutoRefreshAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    void refreshEnvironmentLimits(get.registry, environmentId, { automatic: true });
  }).pipe(Atom.withLabel(`mobile:limits-auto-refresh:${environmentId}`)),
);

function splitEnvironmentIds(key: string): EnvironmentId[] {
  return key === "" ? [] : (JSON.parse(key) as string[]).map((id) => EnvironmentId.make(id));
}

/** Keyed by a sorted, JSON-encoded id list so equal selections share one atom. */
export const limitsAutoRefreshSetAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) => {
    for (const environmentId of splitEnvironmentIds(environmentIds)) {
      get(limitsAutoRefreshAtom(environmentId));
    }
  }),
);

export const limitsRefreshFailuresAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) =>
    splitEnvironmentIds(environmentIds).filter((environmentId) =>
      get(limitsRefreshFailedAtom(environmentId)),
    ),
  ),
);

export const routingLimitsAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const hosts: { name: string; state: ModelRoutingStateResult }[] = [];
    const missing: string[] = [];
    const failed: string[] = [];
    const offline: string[] = [];
    let pending = false;
    for (const environmentId of splitEnvironmentIds(key)) {
      const presentation = get(environmentPresentations.presentationAtom(environmentId));
      if (!presentation) continue;
      const name = presentation.entry.target.label;
      if (presentation.connection.phase !== "connected") {
        offline.push(name);
        continue;
      }
      if (!presentation.serverConfig) {
        pending = true;
        continue;
      }
      if (!presentation.serverConfig.environment.capabilities.threadModelRouting) {
        missing.push(name);
        continue;
      }
      const result = get(serverEnvironment.modelRoutingState({ environmentId, input: {} }));
      if (result._tag === "Success") hosts.push({ name, state: result.value });
      else if (result._tag === "Failure") failed.push(name);
      else pending = true;
    }
    return { hosts, missing, failed, offline, pending };
  }),
);
