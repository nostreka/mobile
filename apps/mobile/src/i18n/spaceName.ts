import type { useGT } from "gt-react-native";
import type { TetSpace } from "../nostreka/tetClient";

export function displaySpaceName(space: TetSpace | undefined, gt: ReturnType<typeof useGT>) {
  return space?.id === "personal" && (!space.name || space.name === "Personal")
    ? gt`Personal`
    : space?.name;
}

/** A page of a project also names the Space that holds it, which may have the same name. */
export function pageSpaceName(
  space: TetSpace | undefined,
  spaces: readonly TetSpace[] | undefined,
  gt: ReturnType<typeof useGT>,
) {
  const name = displaySpaceName(space, gt);
  const holder = displaySpaceName(
    space?.parentId ? spaces?.find((entry) => entry.id === space.parentId) : undefined,
    gt,
  );
  return name && holder ? `${holder} / ${name}` : name;
}
