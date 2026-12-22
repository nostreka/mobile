import type { AsyncResult, Atom } from "effect/reactivity";
import { usePullToRefresh } from "../../state/use-pull-to-refresh";
import type { ReviewGitSectionKind, ReviewSectionKind } from "./reviewModel";

type ReviewQuery = Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>> | null;

export function useReviewRefresh(
  kind: ReviewSectionKind | undefined,
  queries: Record<ReviewSectionKind, ReviewQuery>,
  markPreview: (kind: ReviewGitSectionKind) => void,
) {
  const turn = usePullToRefresh(queries.turn);
  const workingTree = usePullToRefresh(queries["working-tree"]);
  const branch = usePullToRefresh(queries["branch-range"]);
  const commits = usePullToRefresh(queries.commits);

  const refreshSelectedSection = async () => {
    if (kind === "turn") return turn.onRefresh();
    if (kind === "commits") return commits.onRefresh();
    const refresh = (source: ReviewGitSectionKind) => {
      const preview = source === "working-tree" ? workingTree : branch;
      return preview.onRefresh(async () => markPreview(source));
    };
    if (kind) return refresh(kind);
    await Promise.all([refresh("working-tree"), refresh("branch-range")]);
  };
  return {
    isPullRefreshing:
      turn.refreshing || workingTree.refreshing || branch.refreshing || commits.refreshing,
    refreshSelectedSection,
  };
}
