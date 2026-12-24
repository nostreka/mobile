import { EnvironmentId, type UsageSummary } from "@t3tools/contracts";
import type { ManagedComputer } from "../nostreka/connectSession";

type Target = Pick<ManagedComputer, "hostId" | "name" | "routeId" | "status">;

export function managedUsageRow(target: Target, summary: UsageSummary | null | undefined) {
  return {
    environmentId: EnvironmentId.make(target.hostId),
    label: target.name,
    isConnected: target.status === "online",
    isPending: target.status === "online" && summary === undefined,
    canReadDiagnostics: true,
    accessRequests: summary?.accessRequests ?? [],
    summary: summary ?? null,
  };
}

export async function readManagedUsage(
  targets: readonly Target[],
  read: (hostId: string, routeId: string | undefined) => Promise<UsageSummary>,
  publish: (rows: ReturnType<typeof managedUsageRow>[]) => void,
) {
  const rows = targets.map((target) => managedUsageRow(target, undefined));
  publish([...rows]);
  await Promise.all(
    targets.map(async (target, index) => {
      if (target.status !== "online") return;
      const summary = await read(target.hostId, target.routeId).catch(() => null);
      rows[index] = managedUsageRow(target, summary);
      publish([...rows]);
    }),
  );
  return rows;
}
