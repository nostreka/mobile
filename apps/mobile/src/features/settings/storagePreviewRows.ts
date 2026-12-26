import { formatBytes } from "@t3tools/shared/formatBytes";
import type { useGT } from "gt-react-native";
import type { StoragePreview } from "../../nostreka/computerManagement";

export function storagePreviewRows(
  gt: ReturnType<typeof useGT>,
  categories: StoragePreview["categories"],
) {
  const space = (bytes: number, complete?: boolean) => {
    const size = formatBytes(bytes);
    return complete === false ? gt`at least ${{ size }}` : size;
  };
  return categories.map(({ kind, bytes, bytesComplete, counts, removable }) => ({
    kind,
    label: kind === "worktree" ? gt`Worktrees` : kind === "logs" ? gt`Logs` : gt`Browser artifacts`,
    used: bytes == null ? undefined : space(bytes, bytesComplete),
    reclaimable: space(removable.bytes, removable.bytesComplete),
    description: [
      bytes == null ? undefined : gt`Reclaimable`,
      gt`Remove` + " " + counts.remove,
      gt`Unknown` + " " + counts.unknown,
    ]
      .filter(Boolean)
      .join(" · "),
  }));
}

export function removalSummary(
  removals: NonNullable<StoragePreview["managedStorage"]>["removals"] = [],
) {
  const listed = removals.slice(0, 50);
  let bytes = 0;
  let bytesComplete = true;
  for (const item of removals.slice(listed.length)) {
    bytes += item.bytes ?? 0;
    if (item.bytes === null || !item.bytesComplete) bytesComplete = false;
  }
  return { listed, more: removals.length - listed.length, bytes, bytesComplete };
}
