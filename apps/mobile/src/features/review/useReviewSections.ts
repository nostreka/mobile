import { resolveProjectTitle } from "../../i18n/projectTitle";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { resolveFilesystemReadAccess } from "@t3tools/client-runtime/state/filesystem";
import {
  revisionedQuery,
  workingTreeStatusRevision,
} from "@t3tools/client-runtime/state/revisionedQuery";
import { AsyncResult, Atom } from "effect/reactivity";
import { useContext, useMemo } from "react";
import { msg, useMessages } from "gt-react-native";

import { deriveThreadCheckpointSummaries } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { EnvironmentId, ReviewDiffPreviewSource, ThreadId } from "@t3tools/contracts";

import { useThreadAccess } from "../../nostreka/useReading";
import { threadResourceChangesAtom, threadResourceDiffAtom } from "../../nostreka/threadResources";
import { useThreadResourceAccess } from "../../nostreka/useConnectSession";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { checkpointDiffQuery } from "../../state/queries";
import { useReviewRefresh } from "./useReviewRefresh";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentPresentation } from "../../state/presentation";
import {
  conversationLocationEnvironment,
  lastReviewGitSectionsAtom,
  reviewEnvironment,
} from "../../state/review";
import { reviewTurnDiffText } from "@t3tools/client-runtime/state/thread-repositories";
import { lastReviewTurnDiffsAtom } from "../../state/reviewTurnDiffs";
import { environmentSession } from "../../state/session";
import { useSelectedThreadProjection } from "../../state/use-thread-detail";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { useThreadSelection } from "../../state/use-thread-selection";
import { vcsEnvironment } from "../../state/vcs";
import {
  buildReviewSectionItems,
  getDefaultReviewSectionId,
  getReadyReviewCheckpoints,
  getReviewSectionIdForCheckpoint,
  resolveReviewSelectedSectionId,
  reviewDefaultSectionFor,
  reviewTurnDiffsBySectionId,
  type ReviewGitSectionKind,
  type ReviewSectionItem,
} from "./reviewModel";
import {
  currentRangeSectionId,
  nameReviewCheckout,
  reviewLocations,
  reviewRangeSections,
} from "./reviewLocations";
import { setReviewSelectedSectionId, type ReviewCacheForThread } from "./reviewState";

const NO_GIT_SECTIONS_ATOM = Atom.make<ReadonlyArray<ReviewDiffPreviewSource>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:review:git-sections:null"),
);
const NO_TURN_DIFFS_ATOM = Atom.make<Readonly<Record<number, string>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:review:turn-diffs:null"),
);

export function useReviewSections(input: {
  readonly enabled?: boolean;
  readonly cwd?: string | undefined;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly reviewCache: ReviewCacheForThread;
}) {
  const { environmentId, reviewCache, threadId } = input;
  const messages = useMessages();
  const { live, readable } = useThreadAccess(environmentId);
  const enabled = live && (input.enabled ?? true);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const defaultSection = AsyncResult.isSuccess(preferences)
    ? preferences.value.reviewDefaultSection
    : undefined;
  const fileAccessSession = useEnvironmentQuery(
    !readable || environmentId === undefined
      ? null
      : environmentSession.sessionStateAtom(environmentId),
  );
  const fileEnvironment = useEnvironmentPresentation(environmentId ?? null);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.presentation?.connection ?? null,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    messages,
  );
  const { canReadFiles } = fileAccess;
  const threadResources = useThreadResourceAccess(environmentId ?? null);
  const useThreadResources =
    !canReadFiles &&
    !fileAccess.isPending &&
    threadResources.isConnectHost &&
    threadId !== undefined;
  const selectedThread = useSelectedThreadProjection();
  const { selectedThreadCwd: defaultCwd } = useSelectedThreadWorktree();
  const threadChangesQuery =
    useThreadResources && enabled && environmentId !== undefined && threadId !== undefined
      ? threadResourceChangesAtom(environmentId, threadId)
      : null;
  const threadChanges = useEnvironmentQuery(threadChangesQuery);
  const changesQuery =
    canReadFiles && enabled && environmentId !== undefined && threadId !== undefined
      ? conversationLocationEnvironment.changes({ environmentId, input: { threadId } })
      : null;
  const changes = useEnvironmentQuery(changesQuery);
  const locations = reviewLocations(changes.data, defaultCwd);
  const threadResourceSources = threadChanges.data ?? [];
  const cwd =
    input.cwd ??
    defaultCwd ??
    (locations.find((location) => location.live) ?? locations[0])?.cwd ??
    threadResourceSources[0]?.cwd ??
    null;
  const location = locations.find((item) => item.cwd === cwd) ?? null;
  const elsewhere = cwd !== defaultCwd;
  // A removed checkout keeps its commits but has no working tree to read.
  const selectedThreadCwd = location === null || location.live ? cwd : null;
  const { selectedThreadProject } = useThreadSelection();
  const atomRegistry = useContext(RegistryContext);
  const diffPreviewQuery = (sourceKind: ReviewGitSectionKind) =>
    canReadFiles && enabled && environmentId !== undefined && selectedThreadCwd !== null
      ? reviewEnvironment.diffPreview({
          environmentId,
          input: { cwd: selectedThreadCwd, sourceKind },
        })
      : null;
  const gitStatus = useEnvironmentQuery(
    canReadFiles && enabled && environmentId !== undefined && selectedThreadCwd !== null
      ? vcsEnvironment.status({ environmentId, input: { cwd: selectedThreadCwd } })
      : null,
  );
  const workingTreeQuery = diffPreviewQuery("working-tree");
  const statusRevision = workingTreeStatusRevision(gitStatus.data);
  const workingTreePreview = useEnvironmentQuery(
    workingTreeQuery &&
      revisionedQuery(
        workingTreeQuery,
        null,
        statusRevision === undefined ? {} : { detail: statusRevision },
      ),
  );
  const branchQuery = diffPreviewQuery("branch-range");
  const branchPreview = useEnvironmentQuery(branchQuery);
  const lastGitSections = useAtomValue(
    readable && canReadFiles && environmentId !== undefined && selectedThreadCwd !== null
      ? lastReviewGitSectionsAtom(environmentId, selectedThreadCwd)
      : NO_GIT_SECTIONS_ATOM,
  );

  const gitSections = (
    [
      ["working-tree", workingTreePreview],
      ["branch-range", branchPreview],
    ] as const
  ).flatMap(([kind, preview]) =>
    (preview.data?.incomplete
      ? lastGitSections
      : (preview.data?.sources ?? lastGitSections)
    ).filter((source) => source.kind === kind),
  );

  const lastTurnDiffs = useAtomValue(
    readable && canReadFiles && environmentId !== undefined && threadId !== undefined
      ? lastReviewTurnDiffsAtom(environmentId, threadId)
      : NO_TURN_DIFFS_ATOM,
  );

  const readyCheckpoints = getReadyReviewCheckpoints(
    !readable || !canReadFiles || selectedThread === null
      ? []
      : deriveThreadCheckpointSummaries(selectedThread.projection),
  );
  const checkpointBySectionId = new Map(
    readyCheckpoints.map((checkpoint) => [getReviewSectionIdForCheckpoint(checkpoint), checkpoint]),
  );
  // Turns show their last answered diff; the active turn's live query below overrides it.
  // Section ids and the selection do not depend on the live query, so they are resolved first.
  const threadSections = !readable
    ? []
    : buildReviewSectionItems({
        checkpoints: readyCheckpoints,
        gitSections: canReadFiles || fileAccess.isPending ? gitSections : [],
        turnDiffById: reviewTurnDiffsBySectionId(readyCheckpoints, lastTurnDiffs),
        gitSectionStates: {
          "working-tree": gitSectionState(fileAccess.isPending, workingTreePreview),
          "branch-range": gitSectionState(fileAccess.isPending, branchPreview),
        },
        ...(selectedThreadProject
          ? { rootName: resolveProjectTitle(selectedThreadProject, messages) }
          : {}),
        resolve: messages,
      });
  const threadResourceSections: ReadonlyArray<ReviewSectionItem> = useMemo(() => {
    if (!useThreadResources) return [];
    const workingTrees = threadResourceSources.filter((item) => item.rangeId === null);
    const multipleWorkingTrees = workingTrees.length > 1;
    const preferredWorkingTree =
      (input.cwd ? workingTrees.find((item) => item.cwd === input.cwd) : undefined) ??
      workingTrees[0];
    return threadResourceSources.map((item): ReviewSectionItem => {
      if (item.rangeId === null) {
        const id =
          item === preferredWorkingTree
            ? "working-tree"
            : `working-tree:${item.locationId ?? item.cwd}`;
        const baseTitle = messages(msg({ context: "diff section: working tree" })`Uncommitted`);
        return {
          id,
          kind: "working-tree",
          title: multipleWorkingTrees ? `${baseTitle} · ${item.title}` : baseTitle,
          commentTitle: item.title,
          subtitle: item.cwd,
          diff: null,
          isLoading: false,
          threadResource: { locationId: item.locationId, rangeId: null, cwd: item.cwd },
        };
      }
      return {
        id: `commits:${item.locationId ?? "default"}:${item.rangeId}`,
        kind: "commits",
        title: item.title,
        commentTitle: item.title,
        subtitle: item.cwd,
        diff: null,
        isLoading: false,
        threadResource: { locationId: item.locationId, rangeId: item.rangeId, cwd: item.cwd },
      };
    });
  }, [useThreadResources, threadResourceSources, input.cwd, messages]);
  const cachedSections = useThreadResources
    ? threadResourceSections
    : [
        ...nameReviewCheckout(threadSections, cwd, defaultCwd),
        ...(threadId === undefined ? [] : reviewRangeSections(location, threadId, messages)),
      ];
  const checkoutSections = cachedSections.filter((section) => section.kind !== "turn");
  const storedSectionId = currentRangeSectionId(cachedSections, reviewCache.selectedSectionId);
  const selectedSectionId =
    elsewhere &&
    checkoutSections.length > 0 &&
    !cachedSections.some((section) => section.id === storedSectionId)
      ? // Another checkout opens on its own changes, never on a turn of the thread's folder.
        getDefaultReviewSectionId(checkoutSections, defaultSection)
      : resolveReviewSelectedSectionId(cachedSections, storedSectionId, defaultSection);

  const selectedCheckpoint =
    selectedSectionId === null ? undefined : checkpointBySectionId.get(selectedSectionId);
  const activeCheckpoint = selectedCheckpoint ?? readyCheckpoints[0] ?? null;
  const activeSectionId = activeCheckpoint
    ? getReviewSectionIdForCheckpoint(activeCheckpoint)
    : null;
  const turnQuery = checkpointDiffQuery({
    environmentId: enabled ? (environmentId ?? null) : null,
    threadId: enabled ? (threadId ?? null) : null,
    fromTurnCount:
      enabled && activeCheckpoint ? Math.max(0, activeCheckpoint.checkpointTurnCount - 1) : null,
    toTurnCount: enabled ? (activeCheckpoint?.checkpointTurnCount ?? null) : null,
    ignoreWhitespace: false,
  });
  const activeTurnDiff = useEnvironmentQuery(turnQuery);
  const activeTurnDiffData = activeTurnDiff.data;
  const activeTurnDiffText = useMemo(
    () => (activeTurnDiffData == null ? null : reviewTurnDiffText(activeTurnDiffData)),
    [activeTurnDiffData],
  );

  const selectedRange = cachedSections.find((section) => section.id === selectedSectionId)?.range;
  const rangeQuery =
    enabled && environmentId !== undefined && selectedRange !== undefined
      ? conversationLocationEnvironment.rangeDiff({ environmentId, input: selectedRange })
      : null;
  const rangeDiff = useEnvironmentQuery(rangeQuery);
  const rangeDiffData = rangeDiff.data;
  const rangeSource = useMemo(
    () =>
      rangeDiffData && selectedRange
        ? { ...rangeDiffData, kind: "commits" as const, range: selectedRange }
        : null,
    [rangeDiffData, selectedRange],
  );

  const selectedThreadResource =
    cachedSections.find((section) => section.id === selectedSectionId)?.threadResource ?? null;
  const threadDiffQuery =
    useThreadResources &&
    enabled &&
    environmentId !== undefined &&
    threadId !== undefined &&
    selectedThreadResource !== null
      ? threadResourceDiffAtom({
          environmentId,
          threadId,
          locationId: selectedThreadResource.locationId,
          rangeId: selectedThreadResource.rangeId,
        })
      : null;
  const threadDiff = useEnvironmentQuery(threadDiffQuery);
  const threadDiffData = threadDiff.data;
  const threadDiffSource = useMemo(
    () =>
      threadDiffData && selectedThreadResource && threadId !== undefined
        ? {
            kind: "thread-resource" as const,
            threadId,
            locationId: selectedThreadResource.locationId,
            rangeId: selectedThreadResource.rangeId,
            ...threadDiffData,
          }
        : null,
    [threadDiffData, selectedThreadResource, threadId],
  );

  const reviewSections = cachedSections.map((section): ReviewSectionItem => {
    if (useThreadResources) {
      if (section.id !== selectedSectionId) return section;
      return {
        ...section,
        isLoading: threadDiff.isPending,
        ...(threadDiffSource
          ? {
              diff: threadDiffSource.diff,
              files: threadDiffSource.files,
              truncated: threadDiffSource.truncated,
              source: threadDiffSource,
            }
          : {}),
      };
    }
    if (section.kind === "commits") {
      if (section.id !== selectedSectionId) return section;
      return {
        ...section,
        isLoading: rangeDiff.isPending,
        ...(rangeSource
          ? {
              diff: rangeSource.diff,
              files: rangeSource.files,
              truncated: rangeSource.truncated,
              source: rangeSource,
            }
          : {}),
      };
    }
    if (section.kind === "turn") {
      return section.id === activeSectionId
        ? {
            ...section,
            diff: activeTurnDiffText ?? section.diff,
            isLoading: activeTurnDiff.isPending,
          }
        : section;
    }
    // Keep the selected section while its grant loads, without displaying cached host files.
    return fileAccess.isPending ? { ...section, diff: null, isLoading: true } : section;
  });
  const selectedSection =
    reviewSections.find((section) => section.id === selectedSectionId) ?? null;

  const selectedPreview = useThreadResources
    ? threadDiff
    : selectedSection?.kind === "working-tree"
      ? workingTreePreview
      : selectedSection?.kind === "branch-range"
        ? branchPreview
        : selectedSection?.kind === "commits"
          ? rangeDiff
          : null;

  const { isPullRefreshing, refreshSelectedSection } = useReviewRefresh(
    selectedSection?.kind,
    useThreadResources
      ? {
          turn: null,
          "working-tree": threadDiffQuery,
          "branch-range": null,
          commits: threadDiffQuery,
        }
      : {
          turn: turnQuery,
          "working-tree": workingTreeQuery,
          "branch-range": branchQuery,
          // The diff between two commits never changes, so only a failed one is read again.
          commits: rangeDiff.error === null ? null : rangeQuery,
        },
    useThreadResources ? threadChangesQuery : changesQuery,
    (sourceKind) => {
      if (!useThreadResources && environmentId !== undefined && selectedThreadCwd !== null) {
        reviewEnvironment.markDiffPreviewUserRefresh(atomRegistry, {
          environmentId,
          input: { cwd: selectedThreadCwd, sourceKind },
        });
      }
    },
  );

  const selectSection = (sectionId: string) => {
    if (reviewCache.threadKey) {
      setReviewSelectedSectionId(reviewCache.threadKey, sectionId);
    }
    const reviewDefaultSection = reviewDefaultSectionFor(cachedSections, sectionId);
    if (reviewDefaultSection !== null && reviewDefaultSection !== defaultSection) {
      void savePreferences({ reviewDefaultSection });
    }
  };

  return {
    limits: changes.data?.limits ?? [],
    cwd,
    location,
    locations,
    error: useThreadResources
      ? (threadChanges.error ?? threadDiff.error ?? null)
      : ((selectedSection?.kind === "turn"
          ? activeTurnDiff.error
          : (selectedPreview?.error ?? null)) ??
        (selectedSection === null && !fileAccess.isPending && !canReadFiles
          ? (fileAccess.error ?? messages(msg("This connection cannot read local diffs.")))
          : null)),
    isSelectedSectionPending: useThreadResources
      ? threadChanges.isPending || threadDiff.isPending
      : selectedSection?.kind === "turn"
        ? activeTurnDiff.isPending
        : (selectedPreview?.isPending ?? false),
    reviewSections,
    selectedSection,
    isPullRefreshing,
    refreshSelectedSection,
    selectSection,
  };
}

function gitSectionState(
  isFileAccessPending: boolean,
  preview: { readonly isPending: boolean; readonly error: string | null },
) {
  if (isFileAccessPending || preview.isPending) return "loading";
  return preview.error === null ? null : "failed";
}
