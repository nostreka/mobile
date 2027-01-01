import type { TimelineRow } from "./shell";
import { foldTopicText } from "./spaceTopics";
import type { TetCatalog, TetSpace } from "./tetClient";

export function projectGroups(
  projects: readonly TetSpace[],
  query: string,
  rows: readonly { projectId: string; time: number }[],
  compare: (a: string, b: string) => number,
) {
  const name = (project: TetSpace) => project.name ?? project.id;
  const alphabetical = [...projects].sort((a, b) => compare(name(a), name(b)));
  const words = foldTopicText(query.trim()).split(/\s+/).filter(Boolean);
  const activity = new Map(projects.map((p) => [p.id, Date.parse(p.activityAt ?? "") || 0]));
  for (const { projectId, time } of rows) {
    if (time > (activity.get(projectId) ?? 0)) activity.set(projectId, time);
  }
  const all = alphabetical.filter((p) => !p.archived);
  return {
    pinned: all.filter((p) => p.pinned),
    recent: all
      .filter((p) => !p.pinned)
      .sort((a, b) => (activity.get(b.id) ?? 0) - (activity.get(a.id) ?? 0))
      .slice(0, 5),
    all,
    archive: alphabetical.filter((p) => p.archived),
    matches: words.length
      ? alphabetical
          .filter((p) => {
            const text = foldTopicText(name(p) + " " + (p.description ?? ""));
            return words.every((word) => text.includes(word));
          })
          .sort((a, b) => Number(!!a.archived) - Number(!!b.archived))
      : null,
  };
}

export function projectConversations(rows: readonly TimelineRow[]) {
  const newest = [...rows].sort((a, b) => b.time - a.time);
  const closed = (row: TimelineRow) =>
    row.thread.archivedAt ||
    (row.thread.settledOverride === "settled" &&
      !row.questions &&
      !row.running &&
      row.value !== "pending");
  const open = newest.filter((row) => !closed(row));
  return {
    latest: newest[0],
    open: open.sort((a, b) => Number(b.questions) - Number(a.questions)),
    closed: newest.filter(closed),
  };
}

export function firstParagraph(text: string) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/<!--[^]*?-->/g, "")
    .replace(/^[ \t]*#{1,6}[ \t]+.*$/gm, "")
    .trim()
    .split(/\n[ \t]*\n/)[0]
    ?.trim();
}

/** The home keeps the assignment of a deleted thread, so one missing from a fully read computer is gone. */
export function lacksConversations(
  missing: readonly { environmentId: string }[],
  computers: {
    known: (environmentId: string) => boolean;
    live: (environmentId: string) => boolean;
    failed: boolean;
  },
) {
  return missing.some(({ environmentId }) =>
    computers.live(environmentId) ? computers.failed : computers.known(environmentId),
  );
}

export function assignedConversations(
  assignments: TetCatalog["assignments"],
  projects: ReadonlySet<string>,
  projectOf: (environmentId: string, threadId: string) => TetSpace | undefined,
) {
  return (assignments ?? []).flatMap(({ ref, projectId, hiddenHelper }) => {
    if (
      !projectId ||
      !projects.has(projectId) ||
      projectOf(ref.environmentId, ref.threadId)?.id !== projectId
    )
      return [];
    return [{ ...ref, projectId, caretaker: hiddenHelper === "caretaker" }];
  });
}
