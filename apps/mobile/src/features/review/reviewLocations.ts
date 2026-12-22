import type {
  ConversationChangeRange,
  ConversationChangesResult,
  LocationId,
  ThreadId,
} from "@t3tools/contracts";
import { mSource, msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { ReviewSectionItem } from "./reviewModel";

/** One checkout of the conversation, with the commits recorded in it. */
export interface ReviewLocation {
  readonly cwd: string;
  readonly name: string;
  readonly branch: string | null;
  /** The checkout still exists, so its working tree can be read. */
  readonly live: boolean;
  readonly incomplete: boolean;
  readonly ranges: ReadonlyArray<{
    readonly locationId: LocationId;
    readonly range: ConversationChangeRange;
  }>;
}

const folderName = (cwd: string) => cwd.split(/[\\/]/).findLast(Boolean) ?? cwd;

/**
 * A thread and its subagents can record the same checkout separately; review shows it once.
 * The thread's own folder is listed even when nothing was recorded in it.
 */
export function reviewLocations(
  changes: ConversationChangesResult | null,
  defaultCwd: string | null,
): ReviewLocation[] {
  const byCwd = new Map<string, ReviewLocation>();
  for (const item of changes?.repositories.flatMap((repository) => repository.locations) ?? []) {
    const known = byCwd.get(item.cwd);
    byCwd.set(item.cwd, {
      cwd: item.cwd,
      name: folderName(item.cwd),
      branch: known?.branch ?? item.branch,
      live: known?.live || item.availability === "live",
      incomplete:
        known?.incomplete || item.coverage.hasCoverageGaps || Boolean(item.coverage.error),
      ranges: [
        ...(known?.ranges ?? []),
        ...item.ranges.map((range) => ({ locationId: item.locationId, range })),
      ],
    });
  }
  const locations = [...byCwd.values()];
  if (locations.length === 0 || defaultCwd === null || byCwd.has(defaultCwd)) return locations;
  return [
    {
      cwd: defaultCwd,
      name: folderName(defaultCwd),
      branch: null,
      live: true,
      incomplete: false,
      ranges: [],
    },
    ...locations,
  ];
}

// The host writes these titles in English.
function rangeTitle(title: string, resolve: MessageResolver): string {
  if (title === "Commits since attach") return resolve(msg("Commits since attach"));
  if (title === "Pre-existing changes at attach") return resolve(msg("Changes before attach"));
  if (title === "Uncommitted at last capture") return resolve(msg("Last snapshot"));
  const ref = /^Commits since (.+)$/.exec(title)?.[1];
  return ref === undefined ? title : resolve(msg`Commits since ${{ ref }}`);
}

const rangeSlot = (locationId: LocationId, kind: ConversationChangeRange["kind"]) =>
  `range:${locationId}:${kind}:`;

/** A picked range stays picked when new commits move it: same location, same kind. */
export function currentRangeSectionId(
  sections: ReadonlyArray<ReviewSectionItem>,
  storedSectionId: string | null,
): string | null {
  if (!storedSectionId?.startsWith("range:")) return storedSectionId;
  const slot = storedSectionId.slice(0, storedSectionId.lastIndexOf(":") + 1);
  return sections.find((section) => section.id.startsWith(slot))?.id ?? storedSectionId;
}

export function reviewRangeSections(
  location: ReviewLocation | null,
  threadId: ThreadId,
  resolve: MessageResolver = mSource,
): ReviewSectionItem[] {
  return (location?.ranges ?? []).map(({ locationId, range }) => ({
    // The commits belong to the ID, or a comment would follow its section onto newer ones.
    id: `${rangeSlot(locationId, range.kind)}${range.fromCommit}..${range.toCommit}`,
    kind: "commits",
    title: `${rangeTitle(range.title, resolve)} · ${folderName(location!.cwd)}`,
    commentTitle: `${rangeTitle(range.title, resolve)} · ${location!.cwd} · ${range.fromCommit}..${range.toCommit}`,
    subtitle: [
      range.commitCount === null
        ? null
        : resolve(
            msg`${plural(
              { count: range.commitCount },
              {
                one: part`${{ count: range.commitCount }} commit`,
                other: part`${{ count: range.commitCount }} commits`,
              },
            )}`,
          ),
      `${range.fromCommit.slice(0, 7)}…${range.toCommit.slice(0, 7)}`,
    ]
      .filter(Boolean)
      .join(" · "),
    diff: null,
    isLoading: false,
    range: {
      threadId,
      locationId,
      fromCommit: range.fromCommit,
      toCommit: range.toCommit,
    },
  }));
}

/**
 * Section ids key the draft's comments and the viewed files. Outside the thread's own folder they
 * name the checkout, or a comment on one repository would move onto the same path in another.
 */
export function nameReviewCheckout(
  sections: ReadonlyArray<ReviewSectionItem>,
  cwd: string | null,
  defaultCwd: string | null,
): ReadonlyArray<ReviewSectionItem> {
  if (cwd === null || cwd === defaultCwd) return sections;
  return sections.map((section) =>
    section.kind === "working-tree" || section.kind === "branch-range"
      ? {
          ...section,
          id: `${section.id}:${cwd}`,
          title: `${section.title} · ${folderName(cwd)}`,
          commentTitle: `${section.title} · ${cwd}`,
        }
      : section,
  );
}
