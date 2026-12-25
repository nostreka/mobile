import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useNavigation } from "@react-navigation/native";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import { canMarkThreadUnread } from "@t3tools/client-runtime/state/thread-selection";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { hostedThreadLink } from "@t3tools/shared/threadLinks";
import { useGT } from "gt-react-native";
import { useRef, useSyncExternalStore, type ReactNode } from "react";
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
import { useLandscapeColors } from "./Landscape";
import { ThreadSwipe } from "./ThreadSwipe";
import { isOwnBackgroundCommand } from "./StopBackgroundCommand";
import { isTetConflict, nostrekaTetClient as tet, type TetSpace } from "./tetClient";
import { handoffOf } from "./threadPlace";
import { useThreadSpaces } from "./useReading";

interface ThreadMenuProps {
  readonly thread: EnvironmentThreadShell;
  readonly live: boolean;
  readonly actions: ReturnType<typeof useThreadListActions>;
  readonly onArchived?: () => void;
}

/** Asks before a thread changes its Space, naming who gains access and what it can no longer use. */
function useMoveThread(thread: EnvironmentThreadShell, from: string) {
  const gt = useGT();
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  const failed = gt`Could not move thread`;
  const asking = useRef(false);
  const confirm = (space: TetSpace, plan: Awaited<ReturnType<typeof tet.previewMove>>) => {
    const { readers, unavailable, preview } = plan;
    const message = [
      gt`The whole conversation moves with its attachments. Saved files stay in their Spaces.`,
      ...(readers.length
        ? [
            gt`${{ spaces: readers.join(", ") }} will be able to find the full history, including quotes.`,
          ]
        : []),
      ...(unavailable.length
        ? [gt`No longer available here: ${{ sources: unavailable.join(", ") }}`]
        : []),
    ].join("\n\n");
    return Dialog.confirm({
      title: gt`Move to ${{ space: space.name ?? space.id }}?`,
      message,
      confirmText: gt({ context: "verb, confirms moving a thread to another Space" })`Move`,
      onConfirm: () =>
        void tet
          .moveThread(ref, from, space.id, preview)
          .catch((error: unknown) =>
            Dialog.alert(
              failed,
              isTetConflict(error)
                ? gt`The conversation or its access changed. Review the move again.`
                : gt`Try again.`,
            ),
          ),
    });
  };
  return async (space: TetSpace) => {
    if (asking.current) return;
    asking.current = true;
    try {
      await confirm(space, await tet.previewMove(ref, from, space.id));
    } catch (error) {
      Dialog.alert(
        failed,
        isTetConflict(error)
          ? gt`Wait for the conversation to finish before moving it.`
          : gt`Try again.`,
      );
    }
    asking.current = false;
  };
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
  onSelect,
  remoteTabs = false,
}: ThreadMenuProps & {
  readonly spaces: readonly TetSpace[];
  readonly archivedSpaces: readonly TetSpace[];
  readonly spaceId: string | undefined;
  /** The list hides this thread's title, so nothing here may show it. */
  readonly masked?: boolean;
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
  const move = useMoveThread(thread, spaceId);
  const navigation = useNavigation();
  const canContinueElsewhere = useCanMoveThreads(environmentId) && live;
  const movable = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().grant === "online" && !tet.isTetContactThread(environmentId, threadId),
  );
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
  const targets = (of: readonly TetSpace[]) =>
    of
      .filter((space) => space.id !== spaceId)
      .map((space) => ({
        id: `move:${space.id}`,
        title: space.name ?? space.id,
        onPress: () => void move(space),
      }));
  const everyday = targets(spaces);
  const archived = targets(archivedSpaces);
  // Nobody knows which Space a masked thread would leave.
  if (movable && own && !masked && everyday.length + archived.length) {
    items.push({
      id: "move",
      title: gt`Move to…`,
      icon: "folder",
      items: [
        ...everyday,
        ...(archived.length
          ? [
              {
                id: "move-archived",
                title: gt`Archived Spaces`,
                icon: "archivebox",
                items: archived,
              },
            ]
          : []),
      ],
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
  if (onSelect) {
    items.push({
      id: "select",
      title: gt({ context: "verb, enters multi-select mode for threads" })`Select`,
      icon: "checkmark.circle",
      onPress: onSelect,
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
