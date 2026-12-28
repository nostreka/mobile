import type { TimelineRow } from "./shell";
import { isSpace, owningSpaceId, type TetSpace } from "./tetClient";

/**
 * The list of open threads: which ones are on it, their groups and their order. This follows
 * `isListedThread` and `groupOpenThreads` in nostreka/nostreka's client/view/integration.js, and
 * `threadList.cases.mjs` holds the cases both must pass. `rows` come newest first.
 */
export function openThreads(
  rows: readonly TimelineRow[],
  /** Every Space and project, in the order of the home's catalog. */
  catalog: readonly TetSpace[],
  spaceOf: (
    environmentId: string,
    threadId: string,
  ) => Pick<TetSpace, "id" | "parentId"> | undefined,
  /** The Spaces the filter names. Empty means all. */
  chosen: readonly string[],
) {
  const spaces = catalog.filter(isSpace);
  const byId = new Map(spaces.map((space) => [space.id, space]));
  const pinned: TimelineRow[] = [];
  const unplaced: TimelineRow[] = [];
  const unpinned: TimelineRow[] = [];
  const placed = new Map<TimelineRow, TetSpace>();
  for (const row of rows) {
    const { thread } = row;
    const entry = spaceOf(thread.environmentId, thread.id);
    const space = entry && byId.get(owningSpaceId(entry));
    const named = space !== undefined && chosen.includes(space.id);
    if (chosen.length && !named) continue;
    // A settled thread returns when it works or waits for the person. One at rest in an archived
    // Space leaves with the Space, unless the filter names that Space.
    const active = row.questions || row.running || row.value === "pending";
    const open =
      thread.settledOverride !== "settled" &&
      (named || !space?.archived || thread.pinnedAt != null || row.new);
    if (!active && !open) continue;
    if (space) placed.set(row, space);
    (thread.pinnedAt != null ? pinned : unpinned).push(row);
  }
  const used = new Set([...placed.values()].map((space) => space.id));
  const several = spaces.length > 1 && used.size > 1;
  // When every thread is in one Space, a heading names it once, except for Personal, the default.
  const only = spaces.length > 1 && used.size === 1 && !used.has("personal");
  if (!several && !only)
    return { pinned, groups: [], singles: waitingFirst(unpinned), placed: null };
  const buckets = new Map<string, TimelineRow[]>();
  for (const row of unpinned) {
    const space = placed.get(row);
    if (!space) unplaced.push(row);
    else buckets.set(space.id, [...(buckets.get(space.id) ?? []), row]);
  }
  const groups: { readonly space: TetSpace; readonly rows: readonly TimelineRow[] }[] = [];
  const singles: TimelineRow[] = [];
  for (const space of spaces) {
    const bucket = buckets.get(space.id);
    if (!bucket) continue;
    if (only || bucket.length > 1) groups.push({ space, rows: waitingFirst(bucket) });
    else singles.push(...bucket);
  }
  return {
    pinned,
    groups,
    singles: waitingFirst([...singles, ...unplaced]),
    /** The Space of each row, for rows that have no heading to name it. */
    placed: placed as ReadonlyMap<TimelineRow, TetSpace>,
  };
}

const waitingFirst = (rows: readonly TimelineRow[]) => [
  ...rows.filter((row) => row.questions),
  ...rows.filter((row) => !row.questions),
];
