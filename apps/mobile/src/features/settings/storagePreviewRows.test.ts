import { getGT } from "gt-react-native/testing";
import { expect, it } from "vite-plus/test";

import { removalSummary, storagePreviewRows } from "./storagePreviewRows";

const kept = {
  kind: "worktree",
  counts: { remove: 0, keep: 3, unknown: 0 },
  removable: { bytes: 0, bytesComplete: true },
};

it("shows space used by retained worktrees even when cleanup would reclaim nothing", async () => {
  const [row] = storagePreviewRows(await getGT(), [
    { ...kept, bytes: 2 * 1024 ** 3, bytesComplete: true },
  ]);
  expect(row).toMatchObject({ used: "2.0 GB", reclaimable: "0 B" });
});

it("marks incomplete measurements and omits the used size on older hosts", async () => {
  const [partial, legacy] = storagePreviewRows(await getGT(), [
    {
      ...kept,
      kind: "logs",
      bytes: 512,
      bytesComplete: false,
      removable: { bytes: 128, bytesComplete: false },
    },
    kept,
  ]);
  expect(partial).toMatchObject({ used: "at least 512 B", reclaimable: "at least 128 B" });
  expect(legacy?.used).toBeUndefined();
  expect(legacy?.reclaimable).toBe("0 B");
  expect(legacy?.description).toBe("Remove 0 · Unknown 0");
});

it("keeps the largest 50 removals and totals only the remaining measured bytes", () => {
  const entries = Array.from({ length: 1000 }, (_, i) => ({
    kind: "scratch" as const,
    path: String(i),
    reason: "",
    threads: [],
    inactiveSince: null,
    bytes: 1000 - i,
    bytesComplete: i !== 0,
  }));
  expect(removalSummary(entries.slice(0, 50)).more).toBe(0);
  expect(removalSummary(entries)).toEqual({
    listed: entries.slice(0, 50),
    more: 950,
    bytes: (950 * 951) / 2,
    bytesComplete: true,
  });
  const first = entries[0]!;
  for (const item of [
    { ...first, bytes: null, bytesComplete: true },
    { ...first, bytes: 0 },
  ]) {
    expect(removalSummary([...entries.slice(0, 50), item])).toMatchObject({
      more: 1,
      bytes: 0,
      bytesComplete: false,
    });
  }
});
