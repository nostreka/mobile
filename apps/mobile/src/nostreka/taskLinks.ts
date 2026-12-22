import type { TetSpace } from "./tetClient";

export interface TaskLink {
  spaceId: string;
  issue: string;
  threadIds: readonly string[];
  title?: string;
  closed?: boolean;
}

export function linkedTasks(
  links: readonly TaskLink[],
  space: TetSpace,
  threadIds: readonly string[],
) {
  const groups = new Map<string, TaskLink[]>();
  for (const link of links) {
    if (link.spaceId !== space.id && !(space.seesOthers && link.title)) continue;
    if (!link.threadIds.some((id) => threadIds.includes(id))) continue;
    const rows = groups.get(link.spaceId);
    if (rows) rows.push(link);
    else groups.set(link.spaceId, [link]);
  }
  return groups;
}
