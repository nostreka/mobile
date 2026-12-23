import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useCallback, useSyncExternalStore } from "react";
import { Keyboard, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import { useThreadListActions } from "../features/home/useThreadListActions";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { displaySpaceName } from "../i18n/spaceName";
import { useNowMinuteMs } from "../lib/clock";
import { steadyNavigationThreadShellsAtom, useThreadListOnScreen } from "../state/threads";
import { useLaunchingThreads } from "../state/use-pending-new-tasks";
import { timeline, visibleHostThreads, type TimelineRow } from "./shell";
import { StartThreadField } from "./StartThreadField";
import {
  MoreRow,
  Muted,
  noteItem,
  PageList,
  PageRow,
  placeholders,
  SectionHeading,
  useOpenCount,
  useTaskList,
  type PageItem,
} from "./SpaceLists";
import { spaceThreads, type SpaceDocuments, type SpaceTasks } from "./spaceActivity";
import { AskingThread, WorkingThread } from "./SpaceThread";
import { TetFrame, useTetRead } from "./TetPage";
import { TetWaitingRow, useOpenWaiting } from "./TetWaiting";
import {
  isTetCallError,
  nostrekaTetClient as tet,
  tetWaiting,
  type TetWaitingItem,
} from "./tetClient";
import { useDraftedThreads } from "./threadDrafts";
import { ThreadRow, useRowTime, type ThreadRowContext } from "./ThreadRow";
import { ThreadSwipeList } from "./ThreadSwipe";
import { useConnectSession } from "./useConnectSession";
import { useHiddenTetThreads, useReading, useThreadSpaces } from "./useReading";

/** A home from before these two reads refuses the methods themselves. */
const isUnknownMethod = (error: unknown) => isTetCallError(error) && error.status === 403;

export function SpacePageScreen({ route }: StaticScreenProps<{ spaceId: string }>) {
  return <SpacePage spaceId={route.params.spaceId} />;
}

export function SpacePage({ spaceId }: { spaceId: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const visible = useIsFocused();
  const select = useSelectWorkspaceDetail();
  const waiting = useOpenWaiting();
  const { catalog, contact, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const { spaces, projectsOf, findSpace, owningSpaceOf, spaceOf, isPrivate } = useThreadSpaces();
  const name = displaySpaceName(findSpace(spaceId), gt);
  const projects = projectsOf(spaceId);

  useThreadListOnScreen(visible);
  const now = useNowMinuteMs(visible);
  const { hosts, state, shownState } = useReading();
  const session = useConnectSession();
  const rowTime = useRowTime(now);
  const context: ThreadRowContext = {
    hosts,
    live: (id) => state(id) === "live",
    shownState,
    connected:
      session.phase === "connected" || hosts.some((host) => state(host.environmentId) === "live"),
    spaces,
    spaceOf,
    actions: useThreadListActions(),
    drafted: useDraftedThreads(),
    selectedKey: null,
    now,
  };
  const threads = visibleHostThreads(
    useLaunchingThreads(useAtomValueWhileVisible(steadyNavigationThreadShellsAtom, visible)),
    useHiddenTetThreads(),
    state,
  ).filter((thread) => (spaceOf(thread.environmentId, thread.id)?.id ?? "personal") === spaceId);
  const list = timeline(
    threads,
    "all",
    shownState,
    isPrivate,
    tetWaiting({ catalog, contact, grant }, now).filter(
      (item) => owningSpaceOf(item.spaceId) === spaceId,
    ),
  );
  const { asking, working, finished } = spaceThreads(list.rows, new Date(now).toISOString());
  const questions = list.waiting.filter((item) => item.kind !== "decision");
  const decisions = list.waiting.filter((item) => item.kind === "decision");
  const yours = asking.length + list.waiting.length + finished.length;

  // What agents do to tasks reaches the catalog, so a change there reads the lists again.
  const inside = new Set([spaceId, ...projects.map((project) => project.id)]);
  const revision = JSON.stringify([
    [...inside],
    catalog?.taskLinks?.filter((link) => inside.has(link.spaceId)),
    decisions.map((item) => item.id),
  ]);
  const readTasks = useCallback(
    (signal: AbortSignal) => tet.call<SpaceTasks>("spaceTasks", spaceId, {}, signal),
    [spaceId],
  );
  const readDocuments = useCallback(
    (signal: AbortSignal) => tet.call<SpaceDocuments>("spaceDocuments", spaceId, {}, signal),
    [spaceId],
  );
  const tasks = useTetRead(readTasks, true, revision);
  const documents = useTetRead(readDocuments, true, revision);
  const outdated = isUnknownMethod(tasks.error) || isUnknownMethod(documents.error);
  // One line is enough, whichever of the two reads has something to say.
  const status = outdated ? (
    <Muted>{gt`Update Nostreka AI on the computer where Tet runs to see tasks and recent documents here.`}</Muted>
  ) : tasks.error !== undefined ? (
    tasks.status
  ) : documents.error !== undefined ? (
    documents.status
  ) : grant !== "online" && !(tasks.last && documents.last) ? (
    tasks.status
  ) : null;
  const taskList = useTaskList({
    projects: tasks.last?.projects ?? null,
    loading: projects.length > 0 && status === null,
    incomplete:
      tasks.last !== undefined &&
      (tasks.last.partial || tasks.last.projects.some((project) => project.truncated)),
  });

  const openThread = (thread: EnvironmentThreadShell) => {
    Keyboard.dismiss();
    const { environmentId, id: threadId } = thread;
    select({ name: "Thread", params: { environmentId, threadId } });
  };
  const threadItem = (row: TimelineRow, render: PageItem["render"]): PageItem => ({
    key: `thread/${row.thread.environmentId}/${row.thread.id}`,
    kind: "thread",
    render,
  });
  const heading = (key: string, title: string, count?: number): PageItem => ({
    key,
    kind: "heading",
    render: () => <SectionHeading title={title} count={count?.toString()} />,
  });
  const waitingRow = (item: TetWaitingItem, detail?: string): PageItem => ({
    key: item.id,
    kind: "waiting",
    render: () => (
      <TetWaitingRow
        item={item}
        space={undefined}
        detail={detail}
        onOpen={() => waiting.open(item)}
      />
    ),
  });
  const decisionLine = (item: TetWaitingItem) => {
    const project = findSpace(item.spaceId)?.name;
    return item.masked || !project
      ? undefined
      : gt`A task in the project ${{ project }} is waiting for your decision.`;
  };
  const recent = documents.last?.documents.slice(0, 5) ?? [];
  const formatOpen = useOpenCount();
  const openCount = (id: string) => {
    const count = tasks.last?.projects.find((project) => project.id === id)?.open;
    return count === undefined ? undefined : formatOpen(count);
  };

  const items: PageItem[] = [
    ...(yours ? [heading("yours", gt`Your turn`, yours)] : []),
    ...asking.map((row) =>
      threadItem(row, () => (
        <AskingThread
          row={row}
          time={rowTime(row)}
          context={context}
          visible={visible}
          onOpen={openThread}
        />
      )),
    ),
    ...questions.map((item) => waitingRow(item)),
    ...decisions.map((item) => waitingRow(item, decisionLine(item))),
    ...(grant === "online" && catalog?.decisionsPartial && projects.length
      ? [noteItem("decisions/incomplete", <Muted>{gt`Some tasks may be missing.`}</Muted>)]
      : []),
    ...finished.map((row) =>
      threadItem(row, () => (
        <ThreadRow
          {...context}
          row={row}
          time={rowTime(row)}
          first
          last
          detail={
            (!row.masked && row.value === "failed" && row.thread.runtime?.lastError) || undefined
          }
          onSettle={() => void context.actions.settleThread(row.thread)}
          onPress={openThread}
        />
      )),
    ),
    ...(working.length ? [heading("working", gt`Agents at work`, working.length)] : []),
    ...working.map((row) =>
      threadItem(row, () => (
        <WorkingThread
          row={row}
          time={rowTime(row)}
          context={context}
          visible={visible}
          onOpen={openThread}
        />
      )),
    ),
    ...taskList,
    ...(status ? [noteItem("status", status)] : []),
    ...(recent.length
      ? [heading("documents", gt`Recent documents`)]
      : !documents.last && status === null
        ? [
            heading("documents", gt`Recent documents`),
            ...placeholders("documents", 3, gt`Loading…`),
          ]
        : []),
    ...recent.map((document) => ({
      key: `document/${document.spaceId}/${document.name}`,
      kind: "row",
      render: () => (
        <PageRow
          title={document.name}
          subtitle={document.spaceId === spaceId ? undefined : findSpace(document.spaceId)?.name}
          onPress={() => navigation.navigate("TetDocument", document)}
        />
      ),
    })),
    {
      key: "files",
      kind: "more",
      render: () => (
        <MoreRow
          label={gt`All files`}
          onPress={() => navigation.navigate("SpaceFiles", { spaceId })}
        />
      ),
    },
    ...(documents.last?.partial
      ? [noteItem("documents/incomplete", <Muted>{gt`Some documents may be missing.`}</Muted>)]
      : []),
    ...(projects.length
      ? [heading("projects", gt({ context: "projects inside a Space" })`Projects`)]
      : []),
    ...projects.map((project) => ({
      key: `project/${project.id}`,
      kind: "row",
      render: () => (
        <PageRow
          title={project.name ?? project.id}
          trailing={openCount(project.id)}
          onPress={() => navigation.navigate("TetProject", { spaceId: project.id })}
        />
      ),
    })),
  ];
  return (
    <TetFrame title={name ?? gt`Spaces`}>
      <ThreadSwipeList visible={visible} bottom={bottom + 8}>
        {(scrollHandlers) => (
          <PageList
            items={items}
            extraData={context}
            scrollHandlers={scrollHandlers}
            header={
              <View style={{ paddingHorizontal: 12 }}>
                <StartThreadField spaceId={spaceId} spaceName={name ?? ""} />
              </View>
            }
          />
        )}
      </ThreadSwipeList>
      {waiting.sheet}
    </TetFrame>
  );
}
