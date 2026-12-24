// SPDX-License-Identifier: MPL-2.0
// State rules and order adapted from nostreka/nostreka@a22f1104
// (client/pull-requests.mjs and client/view/pull-requests.jsx).
import type { PullRequestListLine } from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadPullRequestLink, ThreadPullRequestSnapshot } from "@t3tools/contracts";

type Link = Pick<ThreadPullRequestLink, "snapshot">;

export function hasPullRequestConflict(snapshot: ThreadPullRequestSnapshot | null): boolean {
  return (
    snapshot?.state === "open" &&
    (snapshot.mergeability === "conflicting" || snapshot.rebaseRequired === true)
  );
}

/** A failed check or a conflict. Only an open pull request can still need something. */
export function needsAttention({ snapshot }: Link): boolean {
  return (
    snapshot?.state === "open" &&
    (hasPullRequestConflict(snapshot) || snapshot.checksState === "failing")
  );
}

const priority = (link: Link) =>
  needsAttention(link)
    ? 0
    : link.snapshot?.state !== "open"
      ? 3
      : link.snapshot.checksState === "pending"
        ? 1
        : 2;

export function worstFirst<L extends Link>(links: ReadonlyArray<L>): ReadonlyArray<L> {
  return [...links].sort((a, b) => priority(a) - priority(b));
}

/** The same order for the list, where a stack stays together at the place of its worst one. */
export function worstLinesFirst(
  lines: ReadonlyArray<PullRequestListLine>,
): ReadonlyArray<PullRequestListLine> {
  const chains = new Map<string, number>();
  for (const { chainKey, link } of lines)
    chains.set(chainKey, Math.min(chains.get(chainKey) ?? Infinity, priority(link)));
  return [...lines].sort((a, b) => chains.get(a.chainKey)! - chains.get(b.chainKey)!);
}

/** The links to show. Someone else's thread and Tet's conversation have none. */
export function shownPullRequests(
  thread: {
    readonly ownerSubject?: string | null | undefined;
    readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
  },
  guest: boolean,
): ReadonlyArray<ThreadPullRequestLink> {
  if (guest || thread.ownerSubject) return NONE;
  const shown = thread.pullRequests?.filter(
    (link) => link.source !== "stack-dismissed" && /^https?:\/\//i.test(link.url),
  );
  return shown?.length ? shown : NONE;
}
const NONE: ReadonlyArray<ThreadPullRequestLink> = [];
