import { USAGE_CONTRACT_VERSION, type UsageDay, type UsageSummary } from "@t3tools/contracts";
import { mergeUsage } from "@t3tools/shared/usageMerge";
import { expect, it } from "vite-plus/test";
import { readManagedUsage } from "./managedUsage";

function summary(hostId: string): UsageSummary {
  const day = "2026-08-07" as UsageDay;
  return {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: "2026-08-07T10:00:00Z",
    timeZone: "UTC",
    sinceDay: day,
    untilDay: day,
    buckets: [
      {
        day,
        provider: "codex",
        model: "example",
        totals: {
          uncachedInputTokens: 10,
          cachedInputTokens: 15,
          cacheCreationTokens: 2,
          outputTokens: 11,
          reasoningTokens: 8,
        },
        costUsd: 1.5,
        cacheSavingsUsd: 0,
        costSource: "modelPriced",
        records: 1,
        unpricedRecords: 0,
        sessions: 1,
      },
    ],
    sources: [
      {
        fingerprint: { provider: "codex", hostId, resolvedHomePath: "/example", volumeId: hostId },
        status: "ok",
        scannedFiles: 1,
        skippedFiles: 0,
        malformedRecords: 0,
        distinctSessions: 1,
        message: null,
      },
    ],
    pricing: { status: "fresh", source: "litellm", fetchedAt: null, knownModels: 1 },
    scanDurationMs: 1,
  };
}

it("sums readable computers once, naming offline and failed computers", async () => {
  const names = ["Studio", "Laptop", "Atlas", "Offline", "Failed"];
  const rows = await readManagedUsage(
    names.map((name) => ({
      hostId: name,
      name,
      status: name === "Offline" ? "offline" : "online",
    })),
    async (id) => {
      if (id === "Failed") throw new Error("Disconnected");
      return summary(id === "Atlas" ? "Studio" : id);
    },
    () => {},
  );
  expect(rows.filter((r) => !r.summary).map((r) => r.label)).toEqual(["Offline", "Failed"]);
  const merged = mergeUsage(
    rows.flatMap((r) => (r.summary ? [{ ...r, summary: r.summary }] : [])),
    USAGE_CONTRACT_VERSION,
  );
  expect(merged.totalTokens).toBe(76);
  expect(merged.costUsd).toBe(3);
  expect(merged.models[0]?.totalTokens).toBe(76);
  expect(merged.daily[0]?.costUsd).toBe(3);
});

it("publishes readable totals while another computer is silent", async () => {
  const slow = Promise.withResolvers<UsageSummary>();
  const partial = Promise.withResolvers<void>();
  const reads = readManagedUsage(
    ["Fast", "Slow"].map((name) => ({ hostId: name, name, status: "online" })),
    async (id) => (id === "Fast" ? summary(id) : slow.promise),
    (rows) => {
      if (rows[0]?.summary && rows[1]?.isPending) partial.resolve();
    },
  );
  await partial.promise;
  slow.resolve(summary("Slow"));
  expect((await reads).every((row) => row.summary && !row.isPending)).toBe(true);
});
