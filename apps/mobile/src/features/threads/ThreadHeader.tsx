import { use } from "react";
import { ProTools, type useProLocations } from "../../nostreka/ProTools";
import { useCacheLabel, useReading, useThreadSpaces } from "../../nostreka/useReading";
import { useThreadPlace } from "../../nostreka/threadPlace";
import { labeledSpaceName } from "../../i18n/spaceName";
import { useNavigation } from "@react-navigation/native";
import { ConversationContext } from "../../nostreka/conversationContext";
import { ConversationHeader } from "../../nostreka/ConversationHeader";
import { openThreadProject } from "../../nostreka/ThreadProject";
import { ThreadMenuButton } from "../../nostreka/ThreadMenu";
import { ThreadPullRequestsButton } from "../../nostreka/ThreadPullRequests";
import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { shellEnvironment } from "../../state/shell";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useThreadListActions } from "../home/useThreadListActions";
import { useThreadTitleMenu } from "./useThreadTitleMenu";
import { useAtomCommand } from "../../state/use-atom-command";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";

export function ThreadHeader(props: {
  readonly thread?: EnvironmentThreadShell;
  /** The thread on screen, also when no list has it. */
  readonly selectedThread: EnvironmentThreadShell;
  readonly title: string;
  readonly subtitle: string;
  readonly subtitleAccent?: boolean;
  readonly computer?: string | null;
  readonly gitControls: ThreadGitControlsProps;
  readonly activityMenu?: AppBarMenu | null;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly live?: boolean;
  readonly workspace?: ReturnType<typeof useProLocations>;
  readonly hasThreadCwd: boolean;
  readonly cwd: string | null;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const environmentId = EnvironmentId.make(String(props.gitControls.environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const triage = useThreadListActions();
  const conversation = use(ConversationContext);
  const inConversation = conversation !== null && !props.draft;
  const titleMenu = useThreadTitleMenu(
    environmentId,
    inConversation ? undefined : props.thread,
    triage,
  );
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = [];
  if (props.hasThreadCwd) {
    actions.push({
      accessibilityLabel: filesVisible ? gt`Close files` : gt`Open files`,
      icon: "folder",
      selected: filesVisible,
      disabled: !props.gitControls.canOpenFiles,
      separateBackground: false,
      onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
    });
  }
  if (props.cwd && serverConfig?.availableEditors.includes("devin")) {
    actions.push({
      accessibilityLabel: gt`Open in ${{ editor: "Devin" }}`,
      icon: "desktopcomputer",
      subtitle: serverConfig.environment.label,
      overflowOnly: true,
      disabled: !canOperate,
      onPress: async () => {
        if (!props.cwd || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
          return;
        const result = await openInEditor({
          environmentId,
          input: { cwd: props.cwd, editor: "devin" },
        });
        if (AsyncResult.isFailure(result)) {
          Dialog.alert(gt`Open in ${{ editor: "Devin" }}`, String(Cause.squash(result.cause)));
        }
      },
    });
  }
  const threadMenu =
    gitMenu && props.activityMenu
      ? { ...gitMenu, items: [...props.activityMenu.items, ...gitMenu.items] }
      : (gitMenu ?? props.activityMenu);
  const menus = [threadMenu, terminalMenu].filter((menu): menu is AppBarMenu => menu != null);

  const { shownState, verifiedAt } = useReading();
  const cached = useCacheLabel(verifiedAt(environmentId));
  const { spaceOf, projectOf, projectsVersion, isPlaced } = useThreadSpaces();
  const navigation = useNavigation();
  const { place, known } = useThreadPlace(props.selectedThread);
  const space =
    known || isPlaced(place.environmentId, place.threadId)
      ? spaceOf(place.environmentId, place.threadId)
      : undefined;
  const assignedProject =
    projectsVersion === 1 && space ? projectOf(place.environmentId, place.threadId) : undefined;
  const offline = !props.live && shownState(environmentId) !== "live";
  const permission = canOperate ? gt`Can operate` : gt`Read only`;
  const bar = inConversation ? (
    <ConversationHeader
      title={props.title}
      space={labeledSpaceName(space, gt)}
      onOpenSpace={space && (() => navigation.navigate("Space", { spaceId: space.id }))}
      project={assignedProject?.name ?? assignedProject?.id}
      onOpenProject={
        space &&
        assignedProject &&
        (() =>
          openThreadProject({
            environmentId: place.environmentId,
            threadId: place.threadId,
            spaceId: space.id,
            currentProjectId: assignedProject.id,
          }))
      }
      computer={[
        props.computer ?? serverConfig?.environment.label,
        conversation.pro && props.live ? permission : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      status={offline ? cached : props.subtitleAccent ? props.subtitle : undefined}
      onBack={props.onReturnToThread ?? goBack}
      menu={
        props.thread ? (
          <ThreadMenuButton
            thread={props.thread}
            live={props.live === true}
            actions={triage}
            onArchived={props.onReturnToThread ?? goBack}
          />
        ) : null
      }
      pullRequests={
        props.thread ? (
          <ThreadPullRequestsButton
            key={props.thread.id}
            thread={props.thread}
            live={props.live === true}
          />
        ) : null
      }
      tools={
        props.live && props.workspace ? (
          <ProTools
            environmentId={environmentId}
            threadId={String(props.gitControls.threadId)}
            workspace={props.workspace}
            canPublish={props.thread !== undefined && props.thread.archivedAt === null}
            items={[
              ...(props.workspace.allowDefaultActions &&
              !props.workspace.locations.isPending &&
              !props.workspace.locations.error
                ? menus.flatMap((item) => item.items)
                : (props.activityMenu?.items ?? [])),
            ]}
          />
        ) : null
      }
    />
  ) : (
    <AppBar
      title={props.title}
      titleMenu={{ items: titleMenu.items, paneWidth: panes.contentPaneWidth }}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      onBackToList={goBack}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt`Return to thread`,
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={actions}
      menus={menus}
      hideBottomBorder
    />
  );
  if (!titleMenu.sheet) return bar;
  return (
    <>
      {bar}
      {titleMenu.sheet}
    </>
  );
}
