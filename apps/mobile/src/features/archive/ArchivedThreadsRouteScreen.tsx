import { orderPinnedEnvironmentsFirst } from "@t3tools/client-runtime/state/presentation";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { useFocusEffect } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use, useCallback, useMemo, useState } from "react";

import { useThreadSpaces } from "../../nostreka/useReading";
import { ThreadListFilterContext } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useArchivedThreadListActions } from "../home/useThreadListActions";
import {
  ArchivedThreadsScreen,
  type ArchivedThreadsHeaderEnvironment,
} from "./ArchivedThreadsScreen";
import { buildArchivedThreadGroups, type ArchivedThreadSortOrder } from "./archivedThreadList";
import {
  refreshArchivedThreadsForEnvironment,
  useArchivedThreadSnapshots,
} from "./useArchivedThreadSnapshots";

export function ArchivedThreadsRouteScreen() {
  const { environments: allEnvironments } = useEnvironments();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [sortOrder, setSortOrder] = useState<ArchivedThreadSortOrder>("newest");
  const environments = useMemo<ReadonlyArray<ArchivedThreadsHeaderEnvironment>>(
    () =>
      orderPinnedEnvironmentsFirst(
        Arr.sort(
          allEnvironments
            .filter(
              (environment) =>
                environment.entry.enabled && environment.connection.phase === "connected",
            )
            .map((environment) => ({
              environmentId: environment.environmentId,
              label: environment.label,
              isPinned: environment.pinned,
            })),
          Order.mapInput(Order.String, (environment: ArchivedThreadsHeaderEnvironment) =>
            environment.label.toLocaleLowerCase(),
          ),
        ),
        (environment) => environment.isPinned,
      ),
    [allEnvironments],
  );
  const activeSelectedEnvironmentId = environments.some(
    (environment) => environment.environmentId === selectedEnvironmentId,
  )
    ? selectedEnvironmentId
    : null;
  const environmentIds = useMemo(
    () => environments.map((environment) => environment.environmentId),
    [environments],
  );
  const environmentLabels = useMemo(
    () =>
      Object.fromEntries(
        environments.map((environment) => [environment.environmentId, environment.label]),
      ),
    [environments],
  );
  const { error, isLoading, refresh, snapshots } = useArchivedThreadSnapshots(environmentIds);
  const filter = use(ThreadListFilterContext);
  const groups = useMemo(
    () =>
      buildArchivedThreadGroups({
        snapshots,
        environmentLabels,
        environmentId: activeSelectedEnvironmentId,
        searchQuery,
        sortOrder,
      })
        .map((group) => ({ ...group, threads: filter(group.threads) }))
        .filter((group) => group.threads.length > 0),
    [activeSelectedEnvironmentId, environmentLabels, searchQuery, snapshots, sortOrder, filter],
  );
  // A private Space's titles stay out of lists that mix Spaces, and out of their search.
  const gt = useGT();
  const { isPrivate } = useThreadSpaces();
  const title = gt`Private thread`;
  const shownGroups = groups
    .map((group) => ({
      ...group,
      threads: group.threads.flatMap((thread) =>
        !isPrivate(thread.environmentId, thread.id)
          ? [thread]
          : searchQuery.trim()
            ? []
            : [{ ...thread, title }],
      ),
    }))
    .filter((group) => group.threads.length > 0);
  const refreshChangedEnvironment = (thread: { readonly environmentId: EnvironmentId }) => {
    refreshArchivedThreadsForEnvironment(thread.environmentId);
  };
  const { unarchiveThread, confirmDeleteThread } =
    useArchivedThreadListActions(refreshChangedEnvironment);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  return (
    <ArchivedThreadsScreen
      environments={environments}
      error={error}
      groups={shownGroups}
      isLoading={isLoading}
      onDeleteThread={confirmDeleteThread}
      onEnvironmentChange={setSelectedEnvironmentId}
      onRefresh={refresh}
      onSearchQueryChange={setSearchQuery}
      onSortOrderChange={setSortOrder}
      onUnarchiveThread={unarchiveThread}
      searchQuery={searchQuery}
      selectedEnvironmentId={activeSelectedEnvironmentId}
      sortOrder={sortOrder}
    />
  );
}
