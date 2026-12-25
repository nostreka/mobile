import { resolveFilesystemReadAccess } from "@t3tools/client-runtime/state/filesystem";
import { environmentSession } from "../../state/session";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { SheetPane } from "../../components/ui/SheetPane";

import { useThreadResourceAccess } from "../../nostreka/useConnectSession";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FileTreeBrowser } from "./FileTreeBrowser";
import { useFileTreeEntries } from "./useFileTreeEntries";
import { preloadWorkspaceFileContents } from "./preload-workspace-file";

export function ThreadFileNavigatorPane(props: {
  readonly cwd: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId | null;
  readonly projectName: string;
  readonly selectedPath: string | null;
  readonly onSelectFile: (path: string) => void;
}) {
  const gt = useGT();
  const workspaceKey = JSON.stringify([props.environmentId, props.cwd, props.threadId ?? null]);
  // The pane stays mounted across thread switches; a query only filters the workspace it was typed in.
  const [search, setSearch] = useState({ workspaceKey, query: "" });
  const searchQuery = search.workspaceKey === workspaceKey ? search.query : "";
  const setSearchQuery = (query: string) => setSearch({ workspaceKey, query });
  const { themeAppearance: highlightTheme } = useAppearancePreferences();
  const messages = useMessages();
  const fileAccessSession = useEnvironmentQuery(
    environmentSession.sessionStateAtom(props.environmentId),
  );
  const fileEnvironment = useEnvironmentPresentation(props.environmentId);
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
  const threadResources = useThreadResourceAccess(props.environmentId);
  const useThreadResources =
    !canReadFiles &&
    !fileAccess.isPending &&
    threadResources.isConnectHost &&
    props.threadId != null;
  const entriesQuery = useFileTreeEntries({
    environmentId: props.environmentId,
    cwd: canReadFiles ? props.cwd : null,
    searchQuery,
    threadId: props.threadId ?? null,
    useThreadResources,
    supportsThreadFileList: threadResources.canList,
    supportsThreadFileSearch: threadResources.canSearch,
  });
  const handlePreviewFile = (relativePath: string) => {
    preloadWorkspaceFileContents({
      cwd: props.cwd,
      environmentId: props.environmentId,
      threadId: props.threadId ?? null,
      relativePath,
      theme: highlightTheme,
    });
  };
  const fileTree = (
    <FileTreeBrowser
      key={workspaceKey}
      revealSelection={entriesQuery.revealSelection}
      expandedPaths={entriesQuery.expandedPaths}
      setExpandedPaths={entriesQuery.setExpandedPaths}
      entries={entriesQuery.entries}
      loadingDirectories={entriesQuery.loadingDirectories}
      onLoadDirectory={entriesQuery.loadDirectory}
      error={
        canReadFiles || useThreadResources
          ? entriesQuery.error
          : fileAccess.isPending
            ? null
            : (fileAccess.error ?? gt`This connection cannot read host files.`)
      }
      isPending={fileAccess.isPending || entriesQuery.isPending}
      isRefreshing={entriesQuery.isRefreshing}
      searchQuery={searchQuery}
      searchResultPaths={entriesQuery.searchResultPaths}
      searchTruncated={entriesQuery.searchTruncated}
      selectedPath={props.selectedPath ?? entriesQuery.selectedPath}
      onPreviewFile={handlePreviewFile}
      onRefresh={entriesQuery.refresh}
      onSelectFile={(path) => {
        entriesQuery.selectPath(path);
        props.onSelectFile(path);
      }}
    />
  );

  return (
    <SheetPane>
      <AppBar
        title={gt({ context: "screen title, workspace files" })`Files`}
        subtitle={props.projectName}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          placeholder: gt`Search files`,
        }}
        refresh={{ accessibilityLabel: gt`Refresh files`, onPress: entriesQuery.refresh }}
      />
      <ScreenContent insetHorizontal>{fileTree}</ScreenContent>
    </SheetPane>
  );
}
