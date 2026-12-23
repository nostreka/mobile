import type { useGT } from "gt-react-native";
import type { TetSpace } from "../nostreka/tetClient";

export function displaySpaceName(space: TetSpace | undefined, gt: ReturnType<typeof useGT>) {
  return space?.id === "personal" && (!space.name || space.name === "Personal")
    ? gt`Personal`
    : space?.name;
}
