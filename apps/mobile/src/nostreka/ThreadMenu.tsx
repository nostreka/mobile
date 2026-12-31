import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useNavigation } from "@react-navigation/native";
import { sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import { canMarkThreadUnread } from "@t3tools/client-runtime/state/thread-selection";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { hostedThreadLink } from "@t3tools/shared/threadLinks";
import { useGT } from "gt-react-native";
import { useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { threadCanArchive } from "../features/home/threadArchive";
import { useThreadListActions } from "../features/home/useThreadListActions";
import { useThreadTitleMenu } from "../features/threads/useThreadTitleMenu";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { useEnvironmentScope } from "../state/session";
import { useCanMoveThreads } from "../state/threadHandoff";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { nostrekaBrowserTabs } from "./browserTabs";
import { lookupOffIn, setLookupOff } from "./conversationLookup";
import { useLandscapeColors } from "./Landscape";
import { openMoveThread } from "./MoveThread";
import { openThreadProject } from "./ThreadProject";
import { ThreadSwipe } from "./ThreadSwipe";
import { isOwnBackgroundCommand } from "./StopBackgroundCommand";
import { nostrekaTetClient as tet, type TetSpace } from "./tetClient";
import { handoffOf } from "./threadPlace";
import { useThreadSpaces } from "./useReading";

interface ThreadMenuProps {
  readonly thread: EnvironmentThreadShell;
  readonly live: boolean;
  readonly actions: ReturnType<typeof useThreadListActions>;
  readonly onArchived?: () => void;
}

function useThreadMenu({
  thread,
  live,
  actions,
  onArchived,
  spaces,
  archivedSpaces,
  spaceId = "personal",
  masked = false,
  onUnarchive,
  onSelect,
  remoteTabs = false,
}: ThreadMenuProps & {
  readonly spaces: readonly TetSpace[];
  readonly archivedSpaces: readonly TetSpace[];
  readonly spaceId: string | undefined;
  /** The list hides this thread's title, so nothing here may show it. */
  readonly masked?: boolean;
  /** Brings back an archived thread, in a list that shows them. */
  readonly onUnarchive?: (() => void) | undefined;
  /** Starts selecting several threads, in a list. */
  readonly onSelect?: () => void;
  /** Offers a remote tab that this thread can see. */
  readonly remoteTabs?: boolean;
}) {
  const gt = useGT();
  const { environmentId, id: threadId } = thread;
  const { items: triage, sheet } = useThreadTitleMenu(environmentId, thread, actions);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope) && live;
  const visit = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const navigation = useNavigation();
  const canContinueElsewhere = useCanMoveThreads(environmentId) && live;
  const movable = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().grant === "online" && !tet.isTetContactThread(environmentId, threadId),
  );
  const projectsVersion = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.projectsVersion,
  );
  const { projectOf } = useThreadSpaces();
  const currentProject = projectOf(environmentId, threadId);
  const lookupOff = useSyncExternalStore(tet.subscribe, () =>
    lookupOffIn(tet.getSnapshot().catalog, { environmentId, threadId }),
  );
  // An older home ties an imported chat to its thread for good, so nobody could reply there again.
  const tiedToChat = useSyncExternalStore(tet.subscribe, () => {
    const { catalog } = tet.getSnapshot();
    return (
      catalog?.continuationsFollow !== true &&
      catalog?.history?.some(
        ({ live }) => live?.threadId === threadId && live.environmentId === environmentId,
      ) === true
    );
  });
  // A subagent's thread follows its parent.
  const own = thread.lineage.relationshipToParent !== "subagent";
  const commands = thread.pendingBackgroundTasks.filter((task) =>
    isOwnBackgroundCommand(task, threadId),
  );
  const items: AppBarMenuItem[] = [];
  if (commands.length > 0 && !masked) {
    items.push({
      id: "background-commands",
      title: gt`Background commands (${{ count: commands.length }})`,
      icon: "terminal",
      onPress: () => navigation.navigate("ThreadBackgroundWork", { environmentId, threadId }),
    });
  }
  items.push(...triage);
  if (operate && own && !masked) {
    items.push({
      id: "rename",
      title: gt({ context: "verb, thread action" })`Rename`,
      icon: "square.and.pencil",
      onPress: () => actions.renameThread(thread),
    });
  }
  if (operate && hasUnseenCompletion(thread)) {
    items.push({
      id: "mark-read",
      title: gt`Mark read`,
      icon: "checkmark.circle",
      onPress: () =>
        void visit({ environmentId, input: { threadId, visitedAt: thread.updatedAt } }).then(
          (result) => {
            if (result._tag === "Failure")
              Dialog.alert(gt`Could not update thread`, gt`Try again.`);
          },
        ),
    });
  } else if (operate && canMarkThreadUnread(thread)) {
    items.push({
      id: "mark-unread",
      title: gt`Mark unread`,
      icon: "envelope.badge",
      onPress: () => void actions.markThreadsUnread([thread]),
    });
  }
  if (remoteTabs) {
    items.push({
      id: "new-remote-tab",
      title: gt`New remote tab`,
      icon: "globe",
      onPress: () => navigation.navigate("RemoteTabs", { environmentId, threadId }),
    });
  }
  items.push({
    id: "copy-link",
    title: gt`Copy link`,
    icon: "link",
    onPress: () => copyTextWithHaptic(hostedThreadLink({ environmentId, threadId })),
  });
  const hasTarget = [...spaces, ...archivedSpaces].some((space) => space.id !== spaceId);
  // Nobody knows which Space a masked thread would leave.
  if (movable && sideThreadKindOf(thread) === null && !masked && hasTarget) {
    items.push({
      id: "move",
      title: gt`Move to…`,
      icon: "folder",
      onPress: () => openMoveThread({ environmentId, threadId, from: spaceId }),
    });
  }
  if (movable && projectsVersion === 1 && own && sideThreadKindOf(thread) === null && !masked) {
    items.push({
      id: "project",
      title: currentProject ? gt`Change project…` : gt`Continue as a project…`,
      icon: "folder.badge.plus",
      onPress: () =>
        openThreadProject({
          environmentId,
          threadId,
          spaceId,
          currentProjectId: currentProject?.id ?? null,
        }),
    });
  }
  if (movable && lookupOff !== undefined && sideThreadKindOf(thread) === null && own) {
    items.push({
      id: "lookup",
      title: lookupOff ? gt`Check decisions here again` : gt`Stop checking decisions here`,
      icon: "doc.text",
      onPress: () =>
        void setLookupOff({ environmentId, threadId }, !lookupOff).catch(() =>
          Dialog.alert(gt`Could not change this setting`, gt`Try again.`),
        ),
    });
  }
  if (
    canContinueElsewhere &&
    !tet.isTetContactThread(environmentId, threadId) &&
    own &&
    !thread.archivedAt &&
    threadCanStartHandoff(thread.handoff)
  ) {
    const working = !threadCanArchive(thread.runtime);
    const subagents = thread.pendingBackgroundTasks?.some((task) => task.kind === "subagent");
    const follows = handoffOf({ environmentId, threadId }, true).block === "follows-thread";
    items.push({
      id: "continue-elsewhere",
      title: gt`Continue on another computer`,
      icon: "desktopcomputer",
      disabled: follows || working || subagents,
      subtitle: follows
        ? gt`Stays with its main thread`
        : working
          ? gt`Wait for the turn to finish`
          : subagents
            ? gt`Wait for its subagents to finish`
            : undefined,
      onPress: () => navigation.navigate("ThreadHandoff", { environmentId, threadId }),
    });
  }
  if (onSelect && !thread.archivedAt) {
    items.push({
      id: "select",
      title: gt({ context: "verb, enters multi-select mode for threads" })`Select`,
      icon: "checkmark.circle",
      onPress: onSelect,
    });
  }
  if (operate && own && thread.archivedAt && onUnarchive) {
    items.push({
      id: "unarchive",
      title: gt({ context: "verb, swipe action" })`Unarchive`,
      icon: "arrow.uturn.backward",
      onPress: onUnarchive,
    });
  }
  if (operate && own && !thread.archivedAt) {
    items.push({
      id: "archive",
      title: gt({ context: "verb, thread action" })`Archive`,
      icon: "archivebox",
      disabled: !threadCanArchive(thread.runtime),
      onPress: () =>
        void actions.archiveThread(thread).then((archived) => {
          if (archived) onArchived?.();
        }),
    });
  }
  if (operate && own && !tiedToChat && !tet.isTetContactThread(environmentId, threadId)) {
    items.push({
      id: "delete",
      title: gt`Delete`,
      icon: "trash",
      destructive: true,
      disabled: !thread.archivedAt && !threadCanArchive(thread.runtime),
      onPress: () => actions.confirmDeleteThread(thread),
    });
  }
  return {
    sheet,
    triage,
    menu: {
      actions: menuActionsFromAppBarItems(items),
      onPressAction: ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) =>
        findAppBarMenuItem(items, nativeEvent.event)?.onPress(),
    },
  };
}

/** A list row with the thread's actions on a long press and its swipes. The child must be the row's Pressable. */
export function ThreadMenu({
  children,
  ...props
}: Parameters<typeof useThreadMenu>[0] & { readonly children: ReactNode }) {
  const { menu, sheet, triage } = useThreadMenu(props);
  return (
    <View collapsable={false}>
      {sheet}
      <ThreadSwipe thread={props.thread} items={triage}>
        <Menu {...menu} shouldOpenOnLongPress>
          {children}
        </Menu>
      </ThreadSwipe>
    </View>
  );
}

/** The same actions in the open conversation's header. */
export function ThreadMenuButton(props: ThreadMenuProps) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { spaces, archivedSpaces, spaceOf } = useThreadSpaces();
  const remoteTabs = useSyncExternalStore(
    nostrekaBrowserTabs.subscribe,
    () => !!nostrekaBrowserTabs.browsers()?.length,
  );
  const { menu, sheet } = useThreadMenu({
    ...props,
    remoteTabs,
    spaces,
    archivedSpaces,
    spaceId: spaceOf(props.thread.environmentId, props.thread.id)?.id,
  });
  return (
    <>
      <Menu {...menu} accessible accessibilityRole="button" accessibilityLabel={gt`Thread actions`}>
        <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <SymbolView name="ellipsis" size={20} tintColor={colors.text} weight="semibold" />
        </View>
      </Menu>
      {sheet}
    </>
  );
}
