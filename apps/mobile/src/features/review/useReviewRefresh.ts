import type { AsyncResult, Atom } from "effect/reactivity";
import { usePullToRefresh } from "../../state/use-pull-to-refresh";
import type { ReviewGitSectionKind, ReviewSectionKind } from "./reviewModel";

type ReviewQuery = Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>> | null;

export function useReviewRefresh(
  kind: ReviewSectionKind | undefined,
  queries: Record<ReviewSectionKind, ReviewQuery>,
  /** Lists the locations and their commits, so every refresh reads it too. */
  changesQuery: ReviewQuery,
  markPreview: (kind: ReviewGitSectionKind) => void,
) {
  const turn = usePullToRefresh(queries.turn);
  const workingTree = usePullToRefresh(queries["working-tree"]);
  const branch = usePullToRefresh(queries["branch-range"]);
  const commits = usePullToRefresh(queries.commits);
  const changes = usePullToRefresh(changesQuery);

  const refreshSection = async () => {
    if (kind === "turn") return turn.onRefresh();
    if (kind === "commits") return commits.onRefresh();
    const refresh = (source: ReviewGitSectionKind) => {
      const preview = source === "working-tree" ? workingTree : branch;
      return preview.onRefresh(async () => markPreview(source));
    };
    if (kind) return refresh(kind);
    await Promise.all([refresh("working-tree"), refresh("branch-range")]);
  };
  const refreshSelectedSection = async () => {
    await Promise.all([refreshSection(), changes.onRefresh()]);
  };
  return {
    isPullRefreshing:
      turn.refreshing ||
      workingTree.refreshing ||
      branch.refreshing ||
      commits.refreshing ||
      changes.refreshing,
    refreshSelectedSection,
  };
}
