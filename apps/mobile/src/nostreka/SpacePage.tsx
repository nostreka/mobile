import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { IDLE_THREAD_SELECTION } from "@t3tools/client-runtime/state/thread-selection";
import { part, plural, useGT } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Keyboard, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { Toast } from "../components/ui/Toast";
import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import { useThreadListActions } from "../features/home/useThreadListActions";
import * as Dialog from "../components/ui/Dialog";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useHardwareBack } from "../lib/backHandler";
import { PullList, ReleaseList, useReleaseSummary } from "./SpaceDelivery";
import { IconMenu, SpaceFileList } from "./SpaceFiles";
import type { DeleteSpaceResult, SpaceDeletePreviewResult } from "./spaceFiles";
import { displaySpaceName } from "../i18n/spaceName";
import { useAppForeground } from "../lib/appState";
import { useNowMinuteMs } from "../lib/clock";
import { steadyNavigationThreadShellsAtom, useThreadListOnScreen } from "../state/threads";
import { useLaunchingThreads } from "../state/use-pending-new-tasks";
import { useLandscapeColors } from "./Landscape";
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
import { spaceThreads, splitProjects, type SpaceDocuments, type SpaceTasks } from "./spaceActivity";
import { SpaceQueue, type QueueNotice } from "./SpaceQueue";
import { decisionsOutsideBoard } from "./spaceQueue";
import { AskingThread, SpaceThread } from "./SpaceThread";
import { START_VIEW, TaskBoardView } from "./TaskBoard";
import {
  isClosed,
  matchesFilters,
  stageOf,
  type BoardTask,
  type TaskStage,
  type TaskView,
} from "./taskBoard";
import { StageMark } from "./TaskState";
import { LoadFailed, TetFrame, useTetRead } from "./TetPage";
import { Toggle } from "./TetReminderEditor";
import { TetWaitingRow, useOpenWaiting } from "./TetWaiting";
import {
  isTetCallError,
  isTetContactThreadIn,
  nostrekaTetClient as tet,
  tetWaiting,
  type CaretakerChange,
  type CaretakerMode,
  type TetSpace,
  type TetWaitingItem,
} from "./tetClient";
import { useDraftedThreads } from "./threadDrafts";
import { useRowTime, type ThreadRowContext } from "./ThreadRow";
import { ThreadSwipeList } from "./ThreadSwipe";
import { useConnectSession } from "./useConnectSession";
import { useOpenFromPage } from "./useOpenFromPage";
import { useHiddenTetThreads, useReading, useThreadSpaces } from "./useReading";
import { useCaretaker, useCaretakerState, useTaskBoard, useTaskCount } from "./useTaskBoard";

/** A home from before these two reads refuses the methods themselves. */
const isUnknownMethod = (error: unknown) => isTetCallError(error) && error.status === 403;

type SpaceTab = "start" | "tasks" | "pulls" | "releases" | "files";
const NOTICE_MS = 6_500;

export function SpacePageScreen({ route }: StaticScreenProps<{ spaceId: string }>) {
  return <SpacePage spaceId={route.params.spaceId} />;
}

export function SpacePage({ spaceId }: { spaceId: string }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const focused = useIsFocused();
  const visible = useAppForeground() && focused;
  const open = useOpenFromPage();
  const waiting = useOpenWaiting(open);
  const { catalog, contact, grant, caretakerThreads } = useSyncExternalStore(
    tet.subscribe,
    tet.getSnapshot,
  );
  const { spaces, archivedSpaces, projectsOf, findSpace, owningSpaceOf, spaceOf, isPrivate } =
    useThreadSpaces();
  const space = findSpace(spaceId);
  const name = displaySpaceName(space, gt);
  const projects = projectsOf(spaceId);

  useThreadListOnScreen(focused);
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
    archivedSpaces,
    spaceOf,
    actions: useThreadListActions(),
    drafted: useDraftedThreads(),
    selectedKey: null,
    now,
    selection: IDLE_THREAD_SELECTION,
  };
  const isCaretaker = (environmentId: string, threadId: string) =>
    isTetContactThreadIn(caretakerThreads, environmentId, threadId);
  const hidden = useHiddenTetThreads();
  const spaceHidden =
    hidden === null ? null : hidden.filter((ref) => !isCaretaker(ref.environmentId, ref.threadId));
  const threads = visibleHostThreads(
    useLaunchingThreads(useAtomValueWhileVisible(steadyNavigationThreadShellsAtom, visible)),
    spaceHidden,
    state,
  ).filter((thread) => {
    // Without one, the thread has left for a Space the home has yet to name.
    const at = spaceOf(thread.environmentId, thread.id);
    return at && owningSpaceOf(at.id) === spaceId;
  });
  const list = timeline(
    threads,
    "all",
    shownState,
    isPrivate,
    tetWaiting({ catalog, contact, grant }, now).filter(
      (item) => owningSpaceOf(item.spaceId) === spaceId,
    ),
  );
  const { asking, working, finished } = spaceThreads(list.rows, isCaretaker);
  const questions = list.waiting.filter((item) => item.kind !== "decision");
  const decisions = list.waiting.filter((item) => item.kind === "decision");
  const yours = asking.length + list.waiting.length + finished.length;

  // A change in the catalog reads the lists again. It misses tasks without a thread, so time does too.
  const inside = new Set([spaceId, ...projects.map((project) => project.id)]);
  const revision = JSON.stringify([
    now,
    [...inside],
    catalog?.taskLinks?.filter((link) => inside.has(link.spaceId)),
    decisions.map((item) => item.id),
  ]);
  // An older home, or a Space without projects, has only the start and the files.
  const hasBoard = catalog?.taskBoard === true && projects.length > 0;
  const {
    board,
    lastError: boardError,
    status: boardStatus,
    reload: reloadBoard,
  } = useTaskBoard(spaceId, hasBoard);
  const readTasks = useCallback(
    async (signal: AbortSignal) =>
      hasBoard ? null : tet.call<SpaceTasks>("spaceTasks", spaceId, {}, signal),
    [spaceId, hasBoard],
  );
  const readDocuments = useCallback(
    (signal: AbortSignal) => tet.call<SpaceDocuments>("spaceDocuments", spaceId, {}, signal),
    [spaceId],
  );
  const tasks = useTetRead(readTasks, true, revision);
  const documents = useTetRead(readDocuments, true, revision);
  const canCare =
    catalog?.caretaker === true &&
    projects.length > 0 &&
    space !== undefined &&
    // Work goes on in an archived Space, but nothing starts there by itself.
    !space.archived &&
    !space.kataProject;
  const caretaker = useCaretaker(spaceId, canCare, revision);
  // An answer can still name a project that has been archived or has left the Space since.
  const taskProjects = tasks.last?.projects.filter((project) => inside.has(project.id));
  const failed = tasks.lastError ?? documents.lastError ?? boardError;
  // One line is enough, whichever of the two reads has something to say.
  const status = isUnknownMethod(failed) ? (
    <Muted>{gt`Update Nostreka AI on the computer where Tet runs to see tasks and recent documents here.`}</Muted>
  ) : failed !== undefined ? (
    <LoadFailed
      onRetry={() => {
        tasks.reload();
        documents.reload();
        caretaker.reload();
        if (boardError !== undefined) reloadBoard();
      }}
    />
  ) : grant !== "online" && !((hasBoard ? board : tasks.last) && documents.last) ? (
    tasks.status
  ) : null;
  const taskList = useTaskList({
    projects: taskProjects ?? null,
    loading: projects.length > 0 && !hasBoard && status === null,
    incomplete:
      tasks.last?.partial === true ||
      // The board has what is cut here.
      (!catalog?.taskBoard && taskProjects?.some((project) => project.truncated) === true),
    onAll: catalog?.taskBoard ? () => navigation.navigate("TetTasks", { spaceId }) : undefined,
  });

  const openThread = (thread: EnvironmentThreadShell) => {
    Keyboard.dismiss();
    const { environmentId, id: threadId } = thread;
    open({ name: "Thread", params: { environmentId, threadId } });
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
    const source = findSpace(item.spaceId);
    const project = source?.name;
    if (item.masked || !project) return undefined;
    const line =
      item.kind === "decision" && item.accept
        ? gt`A task in the project ${{ project }} is ready for you to try.`
        : gt`A task in the project ${{ project }} is waiting for your decision.`;
    return source.archived && !space?.archived ? `${gt`Archived.`} ${line}` : line;
  };
  const recent =
    documents.last?.documents.filter((document) => inside.has(document.spaceId)).slice(0, 5) ?? [];
  const formatOpen = useOpenCount();
  const [showQuiet, setShowQuiet] = useState(false);
  const openTasks = board?.tasks.filter((task) => !isClosed(task)) ?? [];
  const counts = new Map<string, number | undefined>(
    board
      ? board.projects.map(({ id }) => [id, openTasks.filter((task) => task.project === id).length])
      : tasks.last?.projects.map((project) => [project.id, project.open]),
  );
  // Until the tasks arrive, a project counts as busy when a thread or a decision touches it.
  const touched = new Set([
    ...(catalog?.taskLinks ?? []).flatMap((link) => (link.closed ? [] : [link.spaceId])),
    ...decisions.map((item) => item.spaceId),
  ]);
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const held = splitProjects(
    // In an archived Space only the page itself says so.
    (catalog?.spaces.filter((entry) => entry.parentId === spaceId) ?? []).map((project) =>
      space?.archived ? { ...project, archived: false } : project,
    ),
    board || tasks.last ? counts : null,
    touched,
    names.compare,
  );
  const projectItem = (project: TetSpace): PageItem => {
    const count = counts.get(project.id);
    return {
      key: `project/${project.id}`,
      kind: "row",
      render: () => (
        <PageRow
          title={project.name ?? project.id}
          trailing={
            project.archived
              ? gt({ context: "an archived project" })`Archived`
              : count
                ? formatOpen(count)
                : undefined
          }
          onPress={() => navigation.navigate("TetProject", { spaceId: project.id })}
        />
      ),
    };
  };

  const countTasks = useTaskCount();
  const [chosenTab, setTab] = useState<SpaceTab>("start");
  const tab = hasBoard || chosenTab === "files" ? chosenTab : "start";
  const [taskView, setTaskView] = useState<TaskView>(START_VIEW);
  const openTasksAt = (view: Partial<TaskView>) => {
    setTaskView({ ...START_VIEW, ...view });
    setTab("tasks");
  };
  const leavesTab = tab !== "start";
  useHardwareBack(leavesTab, () => {
    setTab("start");
    return true;
  });
  const [notice, setNotice] = useState<QueueNotice | null>(null);
  const noticeEnd = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showNotice = (next: QueueNotice | null) => {
    clearTimeout(noticeEnd.current);
    setNotice(next);
    if (next) noticeEnd.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };
  const releaseItems = useReleaseSummary(spaceId, board, () => setTab("releases"));
  const inStage = (stage: TaskStage) => openTasks.filter((task) => stageOf(task) === stage);
  const today = { closedToday: true } as const;
  const closedToday = board?.tasks.filter((task) => matchesFilters(task, today, now)).length ?? 0;

  const askingItems = asking.map((row) =>
    threadItem(row, () => (
      <AskingThread
        row={row}
        time={rowTime(row)}
        context={context}
        visible={visible}
        isPrivate={isPrivate}
        onOpen={openThread}
      />
    )),
  );
  const questionItems = questions.map((item) => waitingRow(item));
  const remaining = decisionsOutsideBoard(decisions, hasBoard ? board : undefined);
  const incomplete =
    (hasBoard && board?.partial) ||
    (grant === "online" && catalog?.decisionsPartial && projects.length > 0);
  const decisionItems = [
    ...remaining.map((item) => waitingRow(item, decisionLine(item))),
    ...(incomplete
      ? [noteItem("decisions/incomplete", <Muted>{gt`Some tasks may be missing.`}</Muted>)]
      : []),
  ];
  const finishedItems = finished.map((row) =>
    threadItem(row, () => (
      <SpaceThread
        row={row}
        time={rowTime(row)}
        context={context}
        visible={visible}
        onSettle={() => void context.actions.settleThread(row.thread)}
        onOpen={openThread}
      />
    )),
  );
  const workingItems = [
    ...(working.length ? [heading("working", gt`Agents at work`, working.length)] : []),
    ...working.map((row) =>
      threadItem(row, () => (
        <SpaceThread
          row={row}
          time={rowTime(row)}
          context={context}
          visible={visible}
          onOpen={openThread}
        />
      )),
    ),
  ];
  const stageRow = (stage: TaskStage, title: string): PageItem => ({
    key: `caretaker/${stage}`,
    kind: "row",
    render: () => (
      <PageRow
        title={title}
        trailing={countTasks(inStage(stage).length)}
        onPress={() => openTasksAt({ filters: { stage } })}
      />
    ),
  });
  const caretakerItems: PageItem[] = caretaker.state
    ? [
        {
          key: "caretaker",
          kind: "heading",
          render: () => (
            <SectionHeading
              title={gt`Caretaker`}
              action={
                hasBoard ? { label: gt`Pull requests`, onPress: () => setTab("pulls") } : undefined
              }
            />
          ),
        },
        ...(board
          ? [
              stageRow("check", gt({ context: "task stage" })`To verify`),
              stageRow("release", gt({ context: "task stage" })`To release`),
              {
                key: "caretaker/closed",
                kind: "row",
                render: () => (
                  <PageRow
                    title={gt`Closed today`}
                    trailing={countTasks(closedToday)}
                    onPress={() => openTasksAt({ tab: "closed", filters: today })}
                  />
                ),
              },
            ]
          : []),
        {
          key: "caretaker/control",
          kind: "caretaker",
          render: () => (
            <CaretakerSection
              spaceId={spaceId}
              saveError={caretaker.saveError}
              onChoose={(change) => void caretaker.choose(change)}
            />
          ),
        },
      ]
    : [];
  const statusItems = status ? [noteItem("status", status)] : [];
  const documentItems: PageItem[] = [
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
      render: () => <MoreRow label={gt`All files`} onPress={() => setTab("files")} />,
    },
    ...(documents.last?.partial
      ? [noteItem("documents/incomplete", <Muted>{gt`Some documents may be missing.`}</Muted>)]
      : []),
  ];
  const projectItems: PageItem[] = [
    ...(held.busy.length || held.quiet.length
      ? [heading("projects", gt({ context: "projects inside a Space" })`Projects`)]
      : []),
    ...held.busy.map(projectItem),
    ...(held.quiet.length
      ? [
          {
            key: "projects/quiet",
            kind: "more",
            render: () => (
              <MoreRow
                label={
                  held.quiet.some((project) => project.archived)
                    ? gt`Quiet and archived projects (${{ count: held.quiet.length }})`
                    : gt`Quiet projects (${{ count: held.quiet.length }})`
                }
                expanded={showQuiet}
                onPress={() => setShowQuiet(!showQuiet)}
              />
            ),
          },
        ]
      : []),
    ...(showQuiet ? held.quiet.map(projectItem) : []),
  ];
  const items: PageItem[] = hasBoard
    ? [
        ...statusItems,
        ...(remaining.length
          ? [heading("yours", board ? gt`From other projects` : gt`Your turn`, remaining.length)]
          : []),
        ...decisionItems,
        ...(asking.length || questions.length
          ? [heading("asking", gt`Waiting for your answer`, asking.length + questions.length)]
          : []),
        ...askingItems,
        ...questionItems,
        ...caretakerItems,
        ...releaseItems,
        ...(board
          ? [
              {
                key: "tasks",
                kind: "heading",
                render: () => (
                  <SectionHeading
                    title={gt`Tasks`}
                    action={{ label: formatOpen(openTasks.length), onPress: () => openTasksAt({}) }}
                  />
                ),
              },
              {
                key: "tasks/stages",
                kind: "stages",
                render: () => (
                  <StageCounts
                    tasks={openTasks}
                    onOpen={(stage) => openTasksAt({ filters: { stage } })}
                  />
                ),
              },
            ]
          : []),
        ...workingItems,
        ...(finished.length ? [heading("finished", gt`Finished threads`, finished.length)] : []),
        ...finishedItems,
        ...projectItems,
        ...documentItems,
      ]
    : [
        ...(yours ? [heading("yours", gt`Your turn`, yours)] : []),
        ...askingItems,
        ...questionItems,
        ...decisionItems,
        ...finishedItems,
        ...workingItems,
        ...caretakerItems,
        ...taskList,
        ...statusItems,
        ...documentItems,
        ...projectItems,
      ];
  const canDeleteSpace =
    grant === "online" && space !== undefined && space.id !== "personal" && !space.kataProject;

  const deleteSpace = () => {
    if (!space) return;
    const handlePreview = (preview: SpaceDeletePreviewResult) => {
      if (!preview.available) {
        const computer = preview.computer?.name || gt`The storage computer`;
        Dialog.alert(
          gt`Delete the Space “${{ name: space.name }}”?`,
          gt`${{ computer }} is offline, so we can’t check whether the Space is empty.`,
        );
        return;
      }
      const { projects: pCount, threads: tCount, files: fCount, saved: sCount } = preview.blockers;
      const total = pCount + tCount + fCount + sCount;
      if (preview.personal || preview.isProject || total > 0) {
        const parts = [
          pCount ? gt`Projects: ${{ count: pCount }}` : null,
          tCount ? gt`Threads: ${{ count: tCount }}` : null,
          fCount ? gt`Files: ${{ count: fCount }}` : null,
          sCount ? gt`Saved: ${{ count: sCount }}` : null,
        ].filter(Boolean);
        Dialog.alert(
          gt`Delete the Space “${{ name: space.name }}”?`,
          [gt`This Space can’t be deleted because it isn’t empty.`, parts.join(" · ")]
            .filter(Boolean)
            .join("\n\n"),
        );
        return;
      }
      const finishDelete = (versions: number) =>
        void tet
          .call<DeleteSpaceResult>("deleteSpace", spaceId, { id: spaceId, versions })
          .then((res) => {
            if (res.outcome === "changed") {
              handlePreview(res.preview);
              return;
            }
            const place =
              res.computer?.name && res.folder
                ? `${res.computer.name} · ${res.folder}`
                : res.folder || res.computer?.name || "";
            if (navigation.canGoBack()) navigation.goBack();
            Dialog.alert(
              gt`Deleted the Space “${{ name: space.name }}”`,
              place
                ? gt`Its folder is still on disk: ${{ place }}`
                : gt`Its folder is still on disk.`,
            );
          })
          .catch(() => {
            Dialog.alert(gt`Delete Space`, gt`Could not delete this Space. Try again.`);
          });
      if (!preview.versions) {
        finishDelete(0);
        return;
      }
      void Dialog.confirm({
        title: gt`Delete the Space “${{ name: space.name }}”?`,
        message: gt`Saved file versions that will be lost: ${{ count: preview.versions }}. The folder on disk stays.`,
        confirmText: gt`Delete Space`,
        destructive: true,
        onConfirm: () => finishDelete(preview.versions),
      });
    };
    void tet
      .call<SpaceDeletePreviewResult>("spaceDeletePreview", spaceId, { id: spaceId })
      .then(handlePreview)
      .catch((cause) => {
        Dialog.alert(
          gt`Delete Space`,
          isUnknownMethod(cause)
            ? gt`Update Nostreka AI on the computer where Tet runs to delete Spaces safely.`
            : gt`Could not check whether this Space is empty. Try again.`,
        );
      });
  };

  const menu: AppBarMenuItem[] = [
    ...(hasBoard
      ? [
          {
            id: "answers",
            title: gt`Your answers`,
            icon: "text.bubble" as const,
            onPress: () => navigation.navigate("SpaceAnswers", { spaceId }),
          },
          {
            id: "schedule",
            title: gt`Release schedule`,
            icon: "clock" as const,
            onPress: () => navigation.navigate("SpaceSchedule", { spaceId }),
          },
        ]
      : []),
    ...(canDeleteSpace
      ? [
          {
            id: "delete-space",
            title: gt`Delete Space`,
            icon: "trash" as const,
            destructive: true,
            onPress: deleteSpace,
          },
        ]
      : []),
  ];
  const boardPart = {
    board,
    status:
      boardError !== undefined
        ? noteItem("status", <LoadFailed onRetry={reloadBoard} />)
        : grant !== "online" && boardStatus
          ? noteItem("status", boardStatus)
          : null,
  };
  const tabs: ReadonlyArray<{ id: SpaceTab; label: string; count?: number | undefined }> = [
    { id: "start", label: gt({ context: "the first tab of a Space" })`Home` },
    ...(hasBoard
      ? ([
          { id: "tasks", label: gt`Tasks`, count: board && openTasks.length },
          { id: "pulls", label: gt({ context: "short for pull requests" })`PRs` },
          { id: "releases", label: gt`Releases` },
        ] as const)
      : []),
    { id: "files", label: gt`Files` },
  ];

  return (
    <TetFrame
      title={name ?? gt`Spaces`}
      onBack={leavesTab ? () => setTab("start") : undefined}
      avoidKeyboard={tab !== "start"}
      action={
        menu.length ? <IconMenu icon="ellipsis" label={gt`Space actions`} items={menu} /> : null
      }
    >
      <SpaceTabs
        tabs={tabs}
        selected={tab}
        onSelect={(next) => {
          Keyboard.dismiss();
          setTab(next);
        }}
      />
      {tab === "tasks" ? (
        <View style={{ flex: 1, paddingTop: 8 }}>
          <TaskBoardView spaceId={spaceId} view={taskView} setView={setTaskView} />
        </View>
      ) : tab === "pulls" ? (
        <PullList {...boardPart} />
      ) : tab === "releases" ? (
        <ReleaseList spaceId={spaceId} {...boardPart} />
      ) : tab === "files" ? (
        <SpaceFileList embedded spaceId={spaceId} />
      ) : (
        <ThreadSwipeList visible={visible} bottom={bottom + 8}>
          {(scrollHandlers) => (
            <PageList
              writes
              items={items}
              extraData={context}
              scrollHandlers={scrollHandlers}
              header={
                <View style={{ paddingHorizontal: 12, gap: 8 }}>
                  {space?.archived ? <Muted>{gt`Archived.`}</Muted> : null}
                  {catalog ? (
                    <StartThreadField
                      home={catalog.homeEnvironmentId}
                      spaceId={spaceId}
                      spaceName={name}
                      hasProjects={projects.length > 0}
                    />
                  ) : null}
                  {board ? (
                    <SpaceQueue
                      spaceId={spaceId}
                      board={board}
                      rowTime={rowTime}
                      onNotice={showNotice}
                    />
                  ) : null}
                </View>
              }
            />
          )}
        </ThreadSwipeList>
      )}
      {notice ? (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: 12, right: 12, bottom: Math.max(bottom, 8) }}
        >
          <Toast
            key={notice.message}
            message={notice.message}
            {...(notice.undo
              ? {
                  action: {
                    label: gt`Undo`,
                    onPress: () => {
                      notice.undo?.();
                      showNotice(null);
                    },
                  },
                }
              : {})}
            dismissMode="swipe"
            onDismiss={() => showNotice(null)}
          />
        </View>
      ) : null}
      {waiting.sheet}
    </TetFrame>
  );
}

function SpaceTabs({
  tabs,
  selected,
  onSelect,
}: {
  tabs: ReadonlyArray<{ id: SpaceTab; label: string; count?: number | undefined }>;
  selected: SpaceTab;
  onSelect: (tab: SpaceTab) => void;
}) {
  const colors = useLandscapeColors();
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: colors.line }}>
      {/* Large text and long translations need more than the width of a phone. */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: tabs.length > 2 ? "space-between" : "flex-start",
          paddingHorizontal: 9,
        }}
      >
        {tabs.map(({ id, label, count }) => {
          const on = id === selected;
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
              onPress={() => onSelect(id)}
              style={{
                minHeight: 44,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 8,
                borderBottomWidth: 2,
                borderBottomColor: on ? colors.accent : "transparent",
              }}
            >
              <Text
                style={{
                  color: on ? colors.accent : colors.muted,
                  fontSize: 14,
                  fontWeight: on ? "600" : "500",
                }}
              >
                {label}
              </Text>
              {count === undefined ? null : (
                <Text style={{ color: colors.muted, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                  {count}
                </Text>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** How many tasks stand in the stages people look for most. Each opens the tasks filtered. */
function StageCounts({
  tasks,
  onOpen,
}: {
  tasks: readonly BoardTask[];
  onOpen: (stage: TaskStage) => void;
}) {
  const colors = useLandscapeColors();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 8 }}>
      {(["ready", "check", "waiting", "paused"] as const).map((stage) => {
        const count = tasks.filter((task) => stageOf(task) === stage).length;
        return (
          <Pressable
            key={stage}
            accessibilityRole="button"
            onPress={() => onOpen(stage)}
            style={{
              flexGrow: 1,
              flexBasis: "46%",
              minHeight: 44,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingHorizontal: 8,
            }}
          >
            <StageMark stage={stage} size={14} />
            <Text
              style={{
                color: colors.text,
                fontSize: 14,
                fontWeight: "600",
                fontVariant: ["tabular-nums"],
              }}
            >
              {count}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const THREAD_LIMITS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

function CaretakerSection({
  spaceId,
  saveError,
  onChoose,
}: {
  spaceId: string;
  saveError: boolean;
  onChoose: (change: CaretakerChange) => void;
}) {
  const state = useCaretakerState(spaceId);
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const options: ReadonlyArray<{ readonly value: CaretakerMode; readonly label: string }> = [
    { value: "off", label: gt({ context: "caretaker mode" })`Off` },
    { value: "care", label: gt({ context: "caretaker mode" })`Looks after` },
    { value: "act", label: gt({ context: "caretaker mode" })`Gets on with it` },
  ];
  if (!state) return null;
  const descriptions: Record<CaretakerMode, string> = {
    off: state.reviews
      ? gt`Only the reviews below run by themselves. You hand tasks to agents.`
      : gt`Nothing starts by itself. You hand tasks to agents.`,
    care: gt`Finishes what was started, checks what looks done, tidies up old tasks and releases changes. Of new tasks it starts only the ones first in line.`,
    act: gt`Does the same and picks the next tasks from the list by itself, until you switch it back.`,
  };
  const tasks = state.work.flatMap((row) => row.tasks);
  const [firstTask] = tasks;
  const on = state.mode !== "off" || state.reviews === true;
  const workLine =
    tasks.length === 0
      ? null
      : on
        ? tasks.length === 1 && firstTask
          ? gt`Working on: ${{ title: firstTask.title }}.`
          : gt`Working on ${plural(
              { count: tasks.length },
              {
                one: part`${{ count: tasks.length }} task`,
                other: part`${{ count: tasks.length }} tasks`,
              },
            )} now.`
        : gt`Threads that already started will finish ${plural(
            { count: tasks.length },
            {
              one: part`${{ count: tasks.length }} task`,
              other: part`${{ count: tasks.length }} tasks`,
            },
          )}.`;
  const restMs = state.rest ? Date.parse(state.rest) : Number.NaN;
  const restTime = Number.isFinite(restMs)
    ? new Date(restMs).toLocaleTimeString(locale, { timeStyle: "short" })
    : null;
  const hint = [
    descriptions[state.mode],
    workLine,
    on && state.host === false
      ? gt`It can’t start new work right now: no computer is ready or the models are at their limits. It keeps trying.`
      : null,
    on && restTime
      ? gt`After a failed try it starts nothing new until ${{ time: restTime }}.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  const threadsLabel = gt`Threads at once`;
  const threadChoices: AppBarMenuItem[] = THREAD_LIMITS.map((count) => ({
    id: String(count),
    title: String(count),
    selected: count === state.threads,
    onPress: () => onChoose({ threads: count }),
  }));
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 8 }}>
      <SegmentedControl
        options={options}
        selected={state.mode}
        onSelect={(mode) => onChoose({ mode })}
      />
      <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, lineHeight: 20 }}>
        {hint}
      </Text>
      {state.reviews !== undefined ? (
        <View>
          <Toggle
            label={gt`Review agents' pull requests`}
            value={state.reviews}
            disabled={false}
            onChange={(reviews) => onChoose({ reviews })}
          />
          <Text style={{ color: colors.muted, lineHeight: 20 }}>
            {gt`A fresh agent looks at every pull request that agents hand over. This uses your model limits.`}
          </Text>
        </View>
      ) : null}
      {on && state.threads !== undefined ? (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${threadsLabel}, ${state.threads}`}
          title={threadsLabel}
          actions={menuActionsFromAppBarItems(threadChoices)}
          onPressAction={({ nativeEvent }) =>
            findAppBarMenuItem(threadChoices, nativeEvent.event)?.onPress()
          }
        >
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              columnGap: 12,
              rowGap: 4,
              minHeight: 44,
              paddingVertical: 6,
            }}
          >
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: "500", flexShrink: 1 }}>
              {threadsLabel}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
              <Text
                style={{
                  color: colors.muted,
                  fontSize: 15,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {state.threads}
              </Text>
              <SymbolView name="chevron.down" size={12} tintColor={colors.muted} />
            </View>
          </View>
        </Menu>
      ) : null}
      {saveError ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {gt`Couldn’t confirm the change. This is how it is now.`}
        </Text>
      ) : null}
    </View>
  );
}
