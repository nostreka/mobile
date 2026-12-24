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
