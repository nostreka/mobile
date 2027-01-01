import {
  useFocusEffect,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { Keyboard, Pressable, ScrollView, Text, View, type LayoutRectangle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brandHeading } from "../components/brandAssets";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { Sheet } from "../components/ui/Sheet";
import { Toast } from "../components/ui/Toast";
import * as Dialog from "../components/ui/Dialog";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useHardwareBack } from "../lib/backHandler";
import { PullList, ReleaseList, useReleaseSummary } from "./SpaceDelivery";
import { IconMenu } from "./SpaceFileRows";
import { SpaceFileList } from "./SpaceFiles";
import { ProjectItem, useEditProject, usePinAction } from "./ProjectActions";
import { projectGroups } from "./projectHome";
import { useProjectThreads } from "./useProjectThreads";
import { ThreadsMissing } from "./ThreadHistory";
import { DockIcon, SearchBox } from "./TetControls";
import { foldTopicText } from "./spaceTopics";
import { SpaceTopics } from "./SpaceTopics";
import type { DeleteSpaceResult, SpaceDeletePreviewResult } from "./spaceFiles";
import { displaySpaceName, labeledSpaceName } from "../i18n/spaceName";
import { useAppForeground } from "../lib/appState";
import { spaceFieldDraftKey } from "../state/new-task-draft-key";
import { updateComposerDraftSettings, useComposerDraft } from "../state/use-composer-drafts";
import { DeliveryGrants } from "./DeliveryGrants";
import { useLandscapeColors } from "./Landscape";
import { sendOutgoing } from "./queueAnswers";
import type { TimelineRow } from "./shell";
import { StartThreadField } from "./StartThreadField";
import { openNewProject } from "./ThreadProject";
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
  WaitingBadge,
  type PageItem,
} from "./SpaceLists";
import {
  ALL_SPACES,
  boardSpaces,
  spaceThreads,
  splitProjects,
  type SpaceDocuments,
  type SpaceTasks,
} from "./spaceActivity";
import { SpaceQueue, type QueueNotice } from "./SpaceQueue";
import { decisionsOutsideBoard } from "./spaceQueue";
import { useSpaceThreads, SpaceThread } from "./SpaceThread";
import { START_VIEW, TaskBoardView } from "./TaskBoard";
import {
  isClosed,
  matchesFilters,
  stageOf,
  type BoardTask,
  type TaskStage,
  type TaskView,
} from "./taskBoard";
import { StageMark, STAGES } from "./TaskState";
import { LoadFailed, TetFrame, useTetRead } from "./TetPage";
import { Toggle } from "./TetReminderEditor";
import { useOpenWaiting } from "./TetWaiting";
import {
  isTetCallError,
  nostrekaTetClient as tet,
  type CaretakerChange,
  type CaretakerMode,
  type TetSpace,
  type TetWaitingItem,
} from "./tetClient";
import { ThreadSwipeList } from "./ThreadSwipe";
import { useOpenFromPage } from "./useOpenFromPage";
import { useReportItems } from "./ReportSection";
import { useThreadSpaces } from "./useReading";
import { useCaretaker, useCaretakerState, useTaskBoard, useTaskCount } from "./useTaskBoard";

/** A home from before these two reads refuses the methods themselves. */
const isUnknownMethod = (error: unknown) => isTetCallError(error) && error.status === 403;

type SpaceTab = "start" | "tasks" | "pulls" | "releases" | "topics" | "files";
const NOTICE_MS = 6_500;

export function SpacePageScreen({
  route,
}: StaticScreenProps<{
  spaceId: string;
  initialTab?: SpaceTab;
  initialProjectFilter?: string;
  initialView?: "decisions";
  openReports?: boolean;
}>) {
  return <SpacePage {...route.params} />;
}

export function SpacePage({
  spaceId,
  initialTab,
  initialProjectFilter,
  initialView,
  openReports,
}: {
  spaceId: string;
  initialTab?: SpaceTab;
  initialProjectFilter?: string;
  initialView?: "decisions";
  openReports?: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const focused = useIsFocused();
  const visible = useAppForeground() && focused;
  const open = useOpenFromPage();
  const waiting = useOpenWaiting(open);
  const { catalog, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const places = useThreadSpaces();
  const { spaces, archivedSpaces, projectsOf, findSpace, owningSpaceOf, isPrivate } = places;
  const all = spaceId === ALL_SPACES;
  const space = findSpace(spaceId);
  const name = displaySpaceName(space, gt);
  const projects = all
    ? boardSpaces(catalog, spaceId).flatMap((id) => projectsOf(id))
    : projectsOf(spaceId);

  const { context, waitingFor, rowTime, openThread } = useSpaceThreads(
    visible,
    focused,
    open,
    places,
  );
  const { now } = context;
  const isHere = (id: string) => all || owningSpaceOf(id) === spaceId;
  const rows = waitingFor.rows.filter((row) => isHere(waitingFor.spaceOfRow(row)));
  const { working, finished } = spaceThreads(rows, waitingFor.isCaretaker);
  const asking = waitingFor.asking.filter((row) => isHere(waitingFor.spaceOfRow(row)));
  const others = waitingFor.others.filter((item) => isHere(item.spaceId));
  const decisions = others.filter((item) => item.kind === "decision");
  useFocusEffect(useCallback(() => sendOutgoing, []));

  // A change in the catalog reads the lists again. It misses tasks without a thread, so time does too.
  const inside = new Set([
    ...(all ? spaces.map(({ id }) => id) : [spaceId]),
    ...projects.map((project) => project.id),
  ]);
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
      hasBoard || all ? null : tet.call<SpaceTasks>("spaceTasks", spaceId, {}, signal),
    [spaceId, hasBoard, all],
  );
  const documentSpaces = all ? spaces.map(({ id }) => id).join("\n") : spaceId;
  const readDocuments = useCallback(
    (signal: AbortSignal) => readSpaceDocuments(documentSpaces.split("\n"), signal),
    [documentSpaces],
  );
  const tasks = useTetRead(readTasks, true, revision);
  const documents = useTetRead(readDocuments, true, revision);
  const canCareFor = (entry: TetSpace | undefined) =>
    catalog?.caretaker === true &&
    entry !== undefined &&
    // Work goes on in an archived Space, but nothing starts there by itself.
    !entry.archived &&
    !entry.kataProject;
  const canCare = canCareFor(space);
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
    loading: !all && projects.length > 0 && !hasBoard && status === null,
    incomplete:
      tasks.last?.partial === true ||
      // The board has what is cut here.
      (!catalog?.taskBoard && taskProjects?.some((project) => project.truncated) === true),
    onAll: catalog?.taskBoard ? () => navigation.navigate("TetTasks", { spaceId }) : undefined,
  });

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
  const decisionLine = (item: TetWaitingItem) => {
    const source = findSpace(item.spaceId);
    const project = source?.name;
    if (item.kind !== "decision" || item.masked || !project) return undefined;
    const line = item.accept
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
  const projectHome = catalog?.projectHomeVersion === 1;
  const children = (catalog?.spaces.filter((entry) => entry.parentId === spaceId) ?? []).map(
    (project) => (space?.archived ? { ...project, archived: false } : project),
  );
  const held = splitProjects(children, board || tasks.last ? counts : null, touched, names.compare);
  const activity = useProjectThreads(
    catalog,
    new Set(projectHome ? children.map((p) => p.id) : []),
    waitingFor.projectRows,
    places,
    context,
    visible && projectHome,
  );
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const { edit, busy } = useEditProject();
  const pin = usePinAction();
  const groups = projectGroups(
    children,
    query,
    [...activity.rows.filter((row) => !row.caretaker), ...activity.imported],
    names.compare,
  );
  const projectItem = (project: TetSpace, group = ""): PageItem => {
    const count = counts.get(project.id);
    const props = {
      title: project.name ?? project.id,
      trailing: project.archived
        ? gt({ context: "an archived project" })`Archived`
        : count
          ? formatOpen(count)
          : undefined,
      onPress: () => navigation.navigate("TetProject", { spaceId: project.id }),
    };
    return {
      key: `project/${group}/${project.id}`,
      kind: "row",
      render: () =>
        !projectHome ? (
          <PageRow {...props} />
        ) : (
          <ProjectItem
            {...props}
            subtitle={groups.matches ? project.description : undefined}
            actions={
              grant !== "online" || space?.archived
                ? []
                : [
                    pin(
                      !!project.pinned,
                      busy,
                      () => void edit(project, { pinned: !project.pinned }),
                    ),
                    {
                      id: "archive",
                      title: project.archived
                        ? gt`Restore`
                        : gt({ context: "verb, thread action" })`Archive`,
                      icon: project.archived ? "arrow.uturn.backward" : "archivebox",
                      disabled: busy,
                      onPress: () => void edit(project, { archived: !project.archived }),
                    },
                  ]
            }
          />
        ),
    };
  };

  const countTasks = useTaskCount();
  const [chosenTab, setTab] = useState<SpaceTab>(initialTab ?? "start");
  const tab = hasBoard || chosenTab === "files" || chosenTab === "topics" ? chosenTab : "start";
  const [taskView, setTaskView] = useState<TaskView>(START_VIEW);
  const [careFor, setCareFor] = useState<string | null>(null);
  const goToSpace = (id: string) => {
    if (id === spaceId) return;
    Keyboard.dismiss();
    // The other Space has other projects.
    setTaskView((view) => ({ ...view, filters: { ...view.filters, project: undefined } }));
    setShowQuiet(false);
    setQuery("");
    setShowAll(false);
    setShowArchive(false);
    navigation.setParams({
      spaceId: id,
      initialProjectFilter: undefined,
      initialView: undefined,
      openReports: false,
    });
  };
  const openTasksAt = (view: Partial<TaskView>) => {
    setTaskView({ ...START_VIEW, ...view });
    setTab("tasks");
  };
  const leavesTab = tab !== "start";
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

  const loadingBoard = hasBoard && !board && boardError === undefined && grant === "online";
  const spaceNameOf = (row: TimelineRow) =>
    all ? displaySpaceName(findSpace(waitingFor.spaceOfRow(row)), gt) : undefined;
  const incomplete =
    (hasBoard && board?.partial) ||
    (grant === "online" && catalog?.decisionsPartial && projects.length > 0);
  const listed = all ? finished.filter((row) => row.new) : finished;
  const finishedItems = listed.map((row) =>
    threadItem(row, () => (
      <SpaceThread
        row={row}
        time={rowTime(row)}
        context={context}
        visible={visible}
        space={spaceNameOf(row)}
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
          space={spaceNameOf(row)}
          onOpen={openThread}
        />
      )),
    ),
  ];
  const spaceItems: PageItem[] = all
    ? [
        {
          key: "spaces",
          kind: "heading",
          render: () => <SpaceLinesHeading withTasks={hasBoard} />,
        },
        ...spaces.map((entry) => ({
          key: `space/${entry.id}`,
          kind: "space",
          render: () => (
            <SpaceLine
              spaceId={entry.id}
              name={displaySpaceName(entry, gt) ?? entry.id}
              canCare={canCareFor(entry)}
              revision={revision}
              working={working.filter((row) => waitingFor.spaceOfRow(row) === entry.id).length}
              tasks={
                hasBoard
                  ? openTasks.filter((task) => owningSpaceOf(task.project) === entry.id)
                  : undefined
              }
              onOpen={() => goToSpace(entry.id)}
              onCare={() => setCareFor(entry.id)}
              onStage={(stage) => {
                goToSpace(entry.id);
                openTasksAt({ filters: { stage } });
              }}
            />
          ),
        })),
      ]
    : [];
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
  const {
    items: reportItems,
    accessKey,
    overlay: reportOverlay,
  } = useReportItems(
    spaceId,
    revision,
    canCare ? caretaker.state?.mode : null,
    caretaker.state?.work,
    reloadBoard,
    openReports,
    tab === "start",
  );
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
          subtitle={
            document.spaceId === spaceId
              ? undefined
              : displaySpaceName(findSpace(document.spaceId), gt)
          }
          onPress={() => navigation.navigate("TetDocument", document)}
        />
      ),
    })),
    {
      key: "topics",
      kind: "more",
      render: () => <MoreRow label={gt`Browse topics`} onPress={() => setTab("topics")} />,
    },
    {
      key: "files",
      kind: "more",
      render: () => <MoreRow label={gt`All files`} onPress={() => setTab("files")} />,
    },
    ...(documents.last?.partial
      ? [noteItem("documents/incomplete", <Muted>{gt`Some documents may be missing.`}</Muted>)]
      : []),
  ];
  const projectItems: PageItem[] = projectHome
    ? []
    : [
        ...(held.busy.length || held.quiet.length
          ? [heading("projects", gt({ context: "projects inside a Space" })`Projects`)]
          : []),
        ...held.busy.map((project) => projectItem(project)),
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
        ...(showQuiet ? held.quiet.map((project) => projectItem(project)) : []),
      ];
  if (projectHome && children.length) {
    projectItems.push(heading("projects", gt({ context: "projects inside a Space" })`Projects`));
    if (children.length > 6 || query)
      projectItems.push({
        key: "projects/search",
        kind: "search",
        render: () => (
          <View style={{ flexDirection: "row", marginHorizontal: 16 }}>
            <SearchBox
              label={gt({ context: "projects inside a Space" })`Search projects`}
              query={query}
              onChange={setQuery}
            />
          </View>
        ),
      });
    if (groups.matches) {
      projectItems.push(...groups.matches.map((p) => projectItem(p, "matches")));
      if (!groups.matches.length)
        projectItems.push(noteItem("projects/none", <Muted>{gt`No matches.`}</Muted>));
    } else {
      const section = (
        key: string,
        title: string,
        list: readonly TetSpace[],
        expanded?: boolean,
        toggle?: () => void,
      ) => {
        if (!list.length) return;
        projectItems.push(
          toggle
            ? {
                key,
                kind: "more",
                render: () => (
                  <MoreRow
                    label={`${title} (${list.length})`}
                    expanded={expanded!}
                    onPress={toggle}
                  />
                ),
              }
            : heading(key, title),
        );
        if (expanded !== false) projectItems.push(...list.map((p) => projectItem(p, key)));
      };
      section("pinned", gt({ context: "group of projects" })`Pinned`, groups.pinned);
      section("recent", gt`Recently used`, groups.recent);
      if (activity.incomplete)
        projectItems.push(
          noteItem("projects/missing", <ThreadsMissing onRetry={activity.retry} />),
        );
      section(
        "all",
        gt({ context: "projects inside a Space" })`All projects`,
        groups.all,
        showAll,
        () => setShowAll(!showAll),
      );
      section("archive", gt`Archive`, groups.archive, showArchive, () =>
        setShowArchive(!showArchive),
      );
    }
  }
  const taskItems: PageItem[] = !hasBoard
    ? taskList
    : board && !all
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
      : [];
  const items: PageItem[] = [
    ...statusItems,
    ...(incomplete
      ? [noteItem("decisions/incomplete", <Muted>{gt`Some tasks may be missing.`}</Muted>)]
      : []),
    ...workingItems,
    ...(listed.length
      ? [heading("finished", all ? gt`Finished, not read yet` : gt`Open threads`, listed.length)]
      : []),
    ...finishedItems,
    ...spaceItems,
    ...caretakerItems,
    ...releaseItems,
    ...taskItems,
    ...reportItems,
    ...documentItems,
    ...(all ? [] : projectItems),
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
    ...(catalog?.projectsVersion === 1 &&
    !all &&
    !space?.parentId &&
    !space?.archived &&
    grant === "online"
      ? [
          {
            id: "new-project",
            title: gt({ context: "projects inside a Space" })`New project`,
            icon: "folder.badge.plus" as const,
            onPress: () =>
              openNewProject(spaceId, (id) => navigation.navigate("TetProject", { spaceId: id })),
          },
        ]
      : []),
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
    { id: "topics", label: gt`Topics` },
    { id: "files", label: gt`Files` },
  ];

  return (
    <TetFrame
      title={name ?? gt`Spaces`}
      heading={
        spaces.length > 1 || all ? (
          <SpaceSwitch
            searchable={projectHome}
            spaces={[
              ...spaces,
              ...archivedSpaces.filter(({ id }) => id === spaceId || waitingFor.counts.has(id)),
            ]}
            counts={waitingFor.counts}
            selected={spaceId}
            onSelect={goToSpace}
          />
        ) : undefined
      }
      onBack={leavesTab ? () => setTab("start") : undefined}
      avoidKeyboard={tab !== "start"}
      action={
        menu.length ? <IconMenu icon="ellipsis" label={gt`Space actions`} items={menu} /> : null
      }
    >
      <LeaveTabOnBack active={leavesTab} onLeave={() => setTab("start")} />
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
      ) : tab === "topics" ? (
        all ? (
          <PageList
            items={spaces.map((entry) => ({
              key: entry.id,
              kind: "row",
              render: () => (
                <PageRow
                  title={displaySpaceName(entry, gt) ?? entry.id}
                  onPress={() =>
                    navigation.navigate("Space", { spaceId: entry.id, initialTab: "topics" })
                  }
                />
              ),
            }))}
          />
        ) : (
          <SpaceTopics
            key={spaceId}
            spaceId={spaceId}
            spaceName={name ?? spaceId}
            initialProjectFilter={initialProjectFilter}
            initialView={initialView}
            onOpenFiles={() => setTab("files")}
          />
        )
      ) : tab === "files" ? (
        all ? (
          <PageList
            items={spaces.map((entry) => ({
              key: entry.id,
              kind: "row",
              render: () => (
                <PageRow
                  title={displaySpaceName(entry, gt) ?? entry.id}
                  onPress={() => navigation.navigate("SpaceFiles", { spaceId: entry.id })}
                />
              ),
            }))}
          />
        ) : (
          <SpaceFileList key={spaceId} embedded spaceId={spaceId} />
        )
      ) : (
        <ThreadSwipeList visible={visible} bottom={bottom + 8}>
          {(scrollHandlers) => (
            <PageList
              // Another Space starts at its top.
              key={accessKey}
              writes
              items={items}
              extraData={context}
              scrollHandlers={scrollHandlers}
              header={
                <View style={{ paddingHorizontal: 12, gap: 8 }}>
                  {space?.archived ? <Muted>{gt`Archived.`}</Muted> : null}
                  {catalog ? (
                    all ? (
                      <StartInSpace home={catalog.homeEnvironmentId} spaces={spaces} />
                    ) : (
                      <StartThreadField
                        home={catalog.homeEnvironmentId}
                        spaceId={space?.parentId ?? spaceId}
                        projectId={
                          catalog.projectsVersion === 1 && space?.parentId ? space.id : null
                        }
                        statusQuestion={
                          projects.length > 0 && name?.trim()
                            ? gt`How do things stand in the Space ${{ name: name.trim() }}?`
                            : null
                        }
                      />
                    )
                  ) : null}
                  <SpaceQueue
                    spaceId={spaceId}
                    asking={asking}
                    others={[
                      ...others.filter((item) => item.kind !== "decision"),
                      // Until the board is here, nobody knows which of these it holds.
                      ...(loadingBoard
                        ? []
                        : decisionsOutsideBoard(decisions, hasBoard ? board : undefined)),
                    ]}
                    board={board}
                    loading={loadingBoard && decisions.length > 0}
                    rowTime={rowTime}
                    context={context}
                    visible={visible}
                    isPrivate={isPrivate}
                    detailOf={decisionLine}
                    onOpenThread={openThread}
                    onOpenOther={waiting.open}
                    onNotice={showNotice}
                  />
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
      {reportOverlay}
      {waiting.sheet}
      {careFor ? (
        <CaretakerSheet
          spaceId={careFor}
          name={displaySpaceName(findSpace(careFor), gt) ?? careFor}
          onClose={() => setCareFor(null)}
        />
      ) : null}
    </TetFrame>
  );
}

/**
 * Stands before the tab's content. The newest listener gets Back first, so a selection in the tab
 * ends before the tab does, also after the page was covered and all listeners register again.
 */
function LeaveTabOnBack({ active, onLeave }: { active: boolean; onLeave: () => void }) {
  useHardwareBack(active, () => {
    onLeave();
    return true;
  });
  return null;
}

/** The newest documents of the Spaces. One that cannot be read makes the list partial. */
async function readSpaceDocuments(
  ids: readonly string[],
  signal: AbortSignal,
): Promise<SpaceDocuments> {
  const results = await Promise.allSettled(
    ids.map((id) => tet.call<SpaceDocuments>("spaceDocuments", id, {}, signal)),
  );
  const read = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const [first] = results;
  if (!read.length && first?.status === "rejected") throw first.reason;
  return {
    documents: read
      .flatMap(({ documents }) => documents)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    partial: read.length < results.length || read.some(({ partial }) => partial),
  };
}

/** Every Space at once, then each, with the number that waits there. */
function SpaceSwitch({
  searchable,
  spaces,
  counts,
  selected,
  onSelect,
}: {
  spaces: readonly TetSpace[];
  counts: ReadonlyMap<string, number>;
  searchable: boolean;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const places = useRef(new Map<string, LayoutRectangle>());
  const seen = useRef({ from: 0, width: 0 });
  /** Moves only as far as it takes to show the whole name, so that the others stay in reach. */
  const reveal = (id: string) => {
    const place = places.current.get(id);
    const { from, width } = seen.current;
    if (!place || !width) return;
    const end = place.x + place.width;
    if (place.x >= from && end <= from + width) return;
    scroll.current?.scrollTo({ x: place.x < from ? place.x : end - width });
  };
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const [search, setSearch] = useState<string | null>(null);
  const compact = searchable && spaces.length > 4;
  const { edit, busy } = useEditProject();
  const pin = usePinAction();
  const canEdit = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant === "online");
  const ordered = compact
    ? [...spaces].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
    : spaces;
  const matches = ordered.filter((space) =>
    foldTopicText(labeledSpaceName(space, gt) ?? space.id).includes(
      foldTopicText(search?.trim() ?? ""),
    ),
  );
  const choices = [
    { id: ALL_SPACES, name: gt({ context: "every Space at once" })`All`, count: total },
    ...ordered.map((space) => ({
      id: space.id,
      name: labeledSpaceName(space, gt) ?? space.id,
      count: counts.get(space.id) ?? 0,
    })),
  ];
  const near = choices
    .filter((choice, index) => index > 0 && (index <= 6 || choice.id === selected))
    .sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
  const tab = ({ id, name, count }: (typeof choices)[number]) => {
    const on = id === selected;
    return (
      <Pressable
        key={id}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={count ? gt`${{ name }}, waiting for you: ${{ count }}` : name}
        onPress={() => {
          if (!compact) reveal(id);
          onSelect(id);
        }}
        onLayout={({ nativeEvent }) => {
          places.current.set(id, nativeEvent.layout);
          if (on && !compact) reveal(id);
        }}
        style={{
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 8,
        }}
      >
        <Text
          numberOfLines={1}
          style={[
            brandHeading,
            {
              maxWidth: 220,
              color: on ? colors.accent : colors.text,
              fontSize: 16.25,
              letterSpacing: -0.52,
            },
          ]}
        >
          {name}
        </Text>
        {count ? <WaitingBadge count={count} /> : null}
      </Pressable>
    );
  };
  return (
    <>
      {compact && choices[0] ? tab(choices[0]) : null}
      <ScrollView
        key={compact ? selected : undefined}
        ref={scroll}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => {
          seen.current.from = nativeEvent.contentOffset.x;
        }}
        onLayout={({ nativeEvent }) => {
          seen.current.width = nativeEvent.layout.width;
          if (!compact) reveal(selected);
        }}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingRight: 12 }}
      >
        {(compact ? near : choices).map(tab)}
      </ScrollView>
      {compact ? (
        <DockIcon icon="magnifyingglass" label={gt`Search Spaces`} onPress={() => setSearch("")} />
      ) : null}
      {compact && search !== null ? (
        <Sheet title={gt`Spaces`} onClose={() => setSearch(null)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            style={{ backgroundColor: colors.paper }}
            contentContainerStyle={{ paddingVertical: 16 }}
          >
            <View style={{ flexDirection: "row", marginHorizontal: 16 }}>
              <SearchBox label={gt`Search Spaces`} query={search} onChange={setSearch} />
            </View>
            {matches.map((space) => {
              const count = counts.get(space.id);
              return (
                <ProjectItem
                  key={space.id}
                  title={labeledSpaceName(space, gt) ?? space.id}
                  subtitle={space.pinned ? gt({ context: "thread state" })`Pinned` : undefined}
                  trailing={count ? String(count) : undefined}
                  onPress={() => {
                    setSearch(null);
                    onSelect(space.id);
                  }}
                  actions={
                    canEdit
                      ? [
                          pin(
                            !!space.pinned,
                            busy,
                            () => void edit(space, { pinned: !space.pinned }),
                          ),
                        ]
                      : []
                  }
                />
              );
            })}
            {!matches.length ? (
              <View style={{ padding: 16 }}>
                <Muted>{gt`No matches.`}</Muted>
              </View>
            ) : null}
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}

/** Starts a thread from the page of all Spaces, where the person says which one it belongs to. */
function StartInSpace({ home, spaces }: { home: string; spaces: readonly TetSpace[] }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const draftKey = spaceFieldDraftKey(home, ALL_SPACES);
  // Kept with the text, so that another tab or a restart does not turn it into a message for Personal.
  const chosen = useComposerDraft(draftKey).spaceId ?? "personal";
  const space = spaces.find(({ id }) => id === chosen);
  const lostSpace = !space && chosen !== "personal";
  const name = displaySpaceName(space, gt) ?? (lostSpace ? gt`Choose a Space` : gt`Personal`);
  const choices: AppBarMenuItem[] = spaces.map((entry) => ({
    id: entry.id,
    title: displaySpaceName(entry, gt) ?? entry.id,
    selected: entry.id === chosen,
    onPress: () =>
      updateComposerDraftSettings(draftKey, {
        spaceId: entry.id === "personal" ? undefined : entry.id,
      }),
  }));
  return (
    <StartThreadField
      home={home}
      field={ALL_SPACES}
      spaceId={chosen}
      lostSpace={lostSpace}
      statusQuestion={gt`How do things stand in all my Spaces?`}
    >
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Space for the new thread, ${{ name }}`}
        actions={menuActionsFromAppBarItems(choices)}
        onPressAction={({ nativeEvent }) =>
          findAppBarMenuItem(choices, nativeEvent.event)?.onPress()
        }
      >
        <View style={{ height: 48, flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text
            numberOfLines={1}
            style={{ maxWidth: 110, color: colors.muted, fontSize: 14, fontWeight: "500" }}
          >
            {name}
          </Text>
          <SymbolView name="chevron.down" size={11} tintColor={colors.muted} />
        </View>
      </Menu>
    </StartThreadField>
  );
}

const LINE_STAGES = ["working", "waiting", "check"] as const;
const LINE_CELL = 58;

function SpaceLinesHeading({ withTasks }: { withTasks: boolean }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const labels = {
    working: gt({ context: "tasks an agent works on" })`In progress`,
    waiting: gt({ context: "tasks that wait for a result" })`Pending`,
    check: gt({ context: "task stage" })`To verify`,
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", paddingRight: 16 }}>
      <View style={{ flex: 1 }}>
        <SectionHeading title={gt`Spaces`} />
      </View>
      {withTasks
        ? LINE_STAGES.map((stage) => (
            <Text
              key={stage}
              // Each number says this itself.
              accessibilityElementsHidden
              importantForAccessibility="no"
              numberOfLines={2}
              adjustsFontSizeToFit
              style={{
                width: LINE_CELL,
                paddingBottom: 8,
                textAlign: "center",
                color: colors.muted,
                fontSize: 11,
                lineHeight: 13,
              }}
            >
              {labels[stage]}
            </Text>
          ))
        : null}
    </View>
  );
}

/** One Space on the page of all of them: who works there and how many tasks stand where. */
function SpaceLine({
  spaceId,
  name,
  canCare,
  revision,
  working,
  tasks,
  onOpen,
  onCare,
  onStage,
}: {
  spaceId: string;
  name: string;
  canCare: boolean;
  revision: string;
  working: number;
  /** Open tasks. Missing for a home without a board. */
  tasks: readonly BoardTask[] | undefined;
  onOpen: () => void;
  onCare: () => void;
  onStage: (stage: TaskStage) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const mode = useCaretaker(spaceId, canCare, revision).state?.mode;
  const care =
    mode &&
    {
      off: gt`Caretaker off`,
      care: gt`Caretaker looks after`,
      act: gt`Caretaker gets on with it`,
    }[mode];
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        marginHorizontal: 16,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
      }}
    >
      <View style={{ flex: 1, paddingBottom: working ? 9 : 0 }}>
        <Pressable
          accessibilityRole="button"
          onPress={onOpen}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text style={{ color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
            {name}
          </Text>
        </Pressable>
        {care ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name}, ${care}`}
            onPress={onCare}
            style={{
              minHeight: 44,
              marginTop: -8,
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
            }}
          >
            <Text style={{ flexShrink: 1, color: colors.accent, fontSize: 13, lineHeight: 17 }}>
              {care}
            </Text>
            <SymbolView name="chevron.down" size={10} tintColor={colors.accent} />
          </Pressable>
        ) : null}
        {working ? (
          <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 17 }}>
            {gt`${plural(
              { count: working },
              {
                one: part`${{ count: working }} thread at work`,
                other: part`${{ count: working }} threads at work`,
              },
            )}`}
          </Text>
        ) : null}
      </View>
      {tasks
        ? LINE_STAGES.map((stage) => {
            const count = tasks.filter((task) => stageOf(task) === stage).length;
            return (
              <Pressable
                key={stage}
                accessibilityRole="button"
                accessibilityLabel={`${name}, ${m(STAGES[stage].label)}, ${count}`}
                disabled={!count}
                onPress={() => onStage(stage)}
                style={{
                  width: LINE_CELL,
                  minHeight: 44,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    color: count ? colors.accent : colors.muted,
                    fontSize: 15,
                    fontWeight: count ? "600" : "400",
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {count || "–"}
                </Text>
              </Pressable>
            );
          })
        : null}
    </View>
  );
}

/** The settings of one caretaker, over the page of all Spaces. */
function CaretakerSheet({
  spaceId,
  name,
  onClose,
}: {
  spaceId: string;
  name: string;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { saveError, choose } = useCaretaker(spaceId, true);
  return (
    <Sheet title={gt`Caretaker · ${{ name }}`} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ paddingBottom: 32 }}
      >
        <CaretakerSection
          spaceId={spaceId}
          saveError={saveError}
          onChoose={(change) => void choose(change)}
        />
      </ScrollView>
    </Sheet>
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
            <StageMark look={STAGES[stage]} size={14} />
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
      ? gt`Only the reviews below run by themselves. You hand tasks to agents. Ongoing conversations can still record observations. The caretaker won’t start work on them automatically.`
      : gt`Nothing starts by itself. You hand tasks to agents. Ongoing conversations can still record observations. The caretaker won’t start work on them automatically.`,
    care: gt`Finishes what was started, checks what looks done, assesses reports, tidies up old tasks and releases changes. Of new tasks it starts only the ones first in line.`,
    act: gt`Does the same and picks the next tasks from the list by itself, until you switch it back. It also repairs small confirmed problems from reports.`,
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
      <DeliveryGrants key={spaceId} spaceId={spaceId} />
    </View>
  );
}
