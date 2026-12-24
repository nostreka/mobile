import { EnvironmentId, type UsageSummary } from "@t3tools/contracts";
import type { ManagedComputer } from "../nostreka/connectSession";

type Target = Pick<ManagedComputer, "hostId" | "name" | "routeId" | "status">;

export async function readManagedUsage(
  targets: readonly Target[],
  read: (hostId: string, routeId: string | undefined) => Promise<UsageSummary>,
) {
  return Promise.all(
    targets.map(async ({ hostId, name, routeId, status }) => {
      const summary = status === "online" ? await read(hostId, routeId).catch(() => null) : null;
      return {
        environmentId: EnvironmentId.make(hostId),
        label: name,
        isConnected: status === "online",
        isPending: false,
        canReadDiagnostics: true,
        accessRequests: summary?.accessRequests ?? [],
        summary,
      };
    }),
  );
}
