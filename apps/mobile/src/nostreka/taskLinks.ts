import { owningSpaceId, type TetSpace } from "./tetClient";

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
  spaces: readonly TetSpace[] = [],
) {
  const byId = new Map(spaces.map((entry) => [entry.id, entry]));
  const groups = new Map<string, TaskLink[]>();
  for (const link of links) {
    const sameSpace = link.spaceId === space.id || byId.get(link.spaceId)?.parentId === space.id;
    if (!sameSpace && !(space.seesOthers && link.title)) continue;
    if (!link.threadIds.some((id) => threadIds.includes(id))) continue;
    const rows = groups.get(link.spaceId);
    if (rows) rows.push(link);
    else groups.set(link.spaceId, [link]);
  }
  return groups;
}

export function taskCanShowThread(project: TetSpace | undefined, space: TetSpace | undefined) {
  if (!project || project.archived || !space) return false;
  return (
    space.id === owningSpaceId(project) ||
    (project.seesOthers !== false && space.visibleToOthers === true)
  );
}
