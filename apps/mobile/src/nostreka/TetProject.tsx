import { displaySpaceName, labeledSpaceName, pageSpaceName } from "../i18n/spaceName";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { Sheet } from "../components/ui/Sheet";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { environmentThreadShells, steadyNavigationThreadShellsAtom } from "../state/threads";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { IconMenu } from "./SpaceFileRows";
import { StartThreadField } from "./StartThreadField";
import { openMoveProject } from "./ThreadProject";
import { emptyPage, mergeHits, type SearchPage } from "./fileSearch";
import { TetFile } from "./TetAttachment";
import { TetMarkdown, TetTime } from "./TetMessage";
import { TetDocumentText } from "./TetDocumentText";
import { isDecisionsFile } from "./spaceDecisions";
import { readSpaceDocument } from "./spaceFiles";
import {
  MoreRow,
  Muted,
  noteItem,
  PageList,
  PageRow,
  placeholders,
  SectionHeading,
  useTaskList,
  type PageItem,
} from "./SpaceLists";
import { CitedDocument } from "./CitedDocument";
import type { Citation } from "./citedSource";
import { DecisionOrFile, DocumentDecisions } from "./DocumentDecisions";
import { DocumentLinksView, SourceLink } from "./DocumentLinks";
import type { LinkedSource } from "./documentLinks";
import { TaskPulls } from "./SpaceDelivery";
import { useReportItems } from "./ReportSection";
import { ProjectHome } from "./ProjectHomeList";
import { SpacePage } from "./SpacePage";
import { boardTaskOf, commonSettings, isClosed, type BoardTask } from "./taskBoard";
import { TaskPreferences, TaskSwitches } from "./TaskSettings";
import { stageLook, StageMark, TaskState } from "./TaskState";
import { ALL_SPACES, type ProjectTask, type ProjectTasks } from "./spaceActivity";
import { Heading, LoadFailed, Row, TetFrame, TetPage, useTetRead } from "./TetPage";
import { nostrekaTetClient as tet, isSpace, isTetCallError, type TetSpace } from "./tetClient";
import { linkedTasks, taskCanShowThread } from "./taskLinks";
import { useThreadSpaces, useThreadListFilter } from "./useReading";
import {
  useCaretaker,
  readTask,
  useEditedTask,
  useKnownTasks,
  useTaskChanges,
  useTaskRevision,
} from "./useTaskBoard";
import { bytesToBase64 } from "./remoteClient";

type Proposal = { id: string; reason: string; duplicate?: string; evidence: string };
type Detail = ProjectTask &
  Partial<BoardTask> & {
    body: string;
    proposal?: Proposal;
    /** An older home sends none. */
    source?: LinkedSource;
    /** Whether the home knows `trust`. An older home does not say. */
    canTrust?: boolean;
    comments?: ReadonlyArray<{ author: string; body: string; createdAt: string }>;
  };
/** Without a revision it is the current version. */
type DocumentRef = {
  name: string;
  revisionId?: string | undefined;
  itemId?: string | undefined;
};
type DocumentData =
  | { text: string }
  | { base64: string; mime: string }
  | Exclude<Awaited<ReturnType<typeof readSpaceDocument>>, { text: string }>;

export function LinkedTasks({
  environmentId,
  threadId,
  placedThreadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  /** The thread the home places in a Space: a subagent belongs where its root does. */
  placedThreadId: ThreadId;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const { grant, catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const children = useAtomValue(
    environmentThreadShells.descendantSubagentsAtom({ environmentId, threadId }),
  );
  const { spaceOf, findSpace } = useThreadSpaces();
  const space = spaceOf(environmentId, placedThreadId);
  if (!space || !catalog?.taskLinks || grant !== "online") return null;
  const groups = linkedTasks(
    catalog.taskLinks,
    space,
    [threadId, ...children.map((child) => child.id)],
    catalog.spaces,
  );
  return (
    <>
      {[...groups].map(([spaceId, tasks]) => {
        const project = findSpace(spaceId);
        if (!project?.kataProject) return null;
        const count = tasks.filter((t) => !t.closed).length;
        return (
          <Row
            key={spaceId}
            title={[gt`Tasks`, labeledSpaceName(project, gt), count].join(" · ")}
            onPress={() => {
              const first = tasks[0];
              if (tasks.length === 1 && first)
                navigation.navigate("TetTask", { spaceId, issue: first.issue });
              else
                navigation.navigate("TetProject", { spaceId, issues: tasks.map((t) => t.issue) });
            }}
          />
        );
      })}
    </>
  );
}

export function ProjectLink({ spaceId }: { spaceId: string }) {
  const navigation = useNavigation();
  const gt = useGT();
  return (
    <Action
      label={gt`Tasks and documents`}
      onPress={() => navigation.navigate("TetProject", { spaceId })}
    />
  );
}

function ProjectRow({
  project,
  onOpenTasks,
  onOpenFiles,
  home,
}: {
  home: boolean;
  project: TetSpace;
  onOpenTasks: () => void;
  onOpenFiles: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const name = displaySpaceName(project, gt) ?? project.id;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderBottomColor: colors.line,
        borderBottomWidth: 1,
        gap: 8,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={home || project.kataProject ? onOpenTasks : onOpenFiles}
        style={{ flex: 1, minHeight: 44, paddingVertical: 10, justifyContent: "center" }}
      >
        <Text style={{ fontWeight: "600", color: colors.accent, fontSize: 16 }}>{name}</Text>
      </Pressable>
      <Action
        label={gt`Files`}
        accessibilityLabel={gt`Files in ${{ name }}`}
        onPress={onOpenFiles}
      />
    </View>
  );
}

/** Lists every Space's projects so tasks and files stay reachable when Space lists show Spaces only. */
export function SpaceProjectsSheet({ onClose }: { onClose: () => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { spaces, projectsOf } = useThreadSpaces();
  const home = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.projectHomeVersion === 1,
  );
  const sections = spaces
    .map((space) => {
      const children = projectsOf(space.id);
      return { space, items: children.length ? children : space.kataProject ? [space] : [] };
    })
    .filter((section) => section.items.length > 0);
  const openTasks = (spaceId: string) => {
    onClose();
    navigation.navigate("TetProject", { spaceId });
  };
  const openFiles = (spaceId: string) => {
    onClose();
    navigation.navigate("SpaceFiles", { spaceId });
  };
  return (
    <Sheet title={gt({ context: "projects inside a Space" })`Projects`} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
      >
        {sections.map(({ space, items }) => (
          <View key={space.id}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                navigation.navigate("Space", { spaceId: space.id });
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                minHeight: 44,
              }}
            >
              <Heading>{displaySpaceName(space, gt) ?? space.id}</Heading>
              <SymbolView name="chevron.right" size={14} tintColor={colors.muted} />
            </Pressable>
            {items.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                home={home}
                onOpenTasks={() => openTasks(project.id)}
                onOpenFiles={() => openFiles(project.id)}
              />
            ))}
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

export function TetProjectScreen({
  route,
}: StaticScreenProps<{ spaceId: string; issues?: string[] }>) {
  const { spaceId, issues } = route.params;
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { catalog, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const space = catalog?.spaces.find((s) => s.id === spaceId);
  if (issues) {
    const linked =
      catalog?.taskLinks?.filter(
        (link) => link.spaceId === spaceId && issues.includes(link.issue),
      ) ?? [];
    return (
      <TetPage title={pageSpaceName(space, catalog?.spaces, gt) ?? gt`Tasks`}>
        {grant !== "online" ? (
          <Text style={{ color: colors.muted }}>{gt`Offline`}</Text>
        ) : (
          <>
            <ProjectLink spaceId={spaceId} />
            {linked.length === 0 && (
              <Text style={{ color: colors.muted }}>{gt`No tasks to show.`}</Text>
            )}
            {linked.map((link) => (
              <Row
                key={link.issue}
                title={[`#${link.issue}`, link.title].filter(Boolean).join(" · ")}
                subtitle={link.closed ? gt`Closed` : gt`Open`}
                onPress={() => navigation.navigate("TetTask", { spaceId, issue: link.issue })}
              />
            ))}
          </>
        )}
      </TetPage>
    );
  }
  // A Space of its own, without tasks, has the page that shows what goes on in it.
  if (spaceId === ALL_SPACES || (space && isSpace(space) && !space.kataProject))
    return <SpacePage spaceId={spaceId} />;
  return <ProjectPage spaceId={spaceId} />;
}

const NO_TASKS: ProjectTasks = { inProgress: [], ready: [], closed: [], truncated: false };

/** A project keeps only its own tasks and documents, and leads back to its Space. */
function ProjectPage({ spaceId }: { spaceId: string }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { findSpace, projectsOf, projectsVersion, spaces, archivedSpaces } = useThreadSpaces();
  const project = findSpace(spaceId);
  const holder = project?.parentId ? findSpace(project.parentId) : undefined;
  const catalog = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().catalog);
  // A home without Tasks gives its projects IDs of their own. One that only lost Tasks for now still answers with an error.
  const hasTasks = !project || !!project.kataProject || spaceId.startsWith("kata-");
  const readTasks = useCallback(
    async (signal: AbortSignal): Promise<ProjectTasks & { open?: number }> =>
      hasTasks ? tet.call("projectTasks", spaceId, {}, signal) : NO_TASKS,
    [spaceId, hasTasks],
  );
  const home = catalog?.projectHomeVersion === 1 && holder && project;
  const legacyDocuments = !home && hasTasks;
  const readDocuments = useCallback(
    async (signal: AbortSignal): Promise<DocumentRef[]> =>
      legacyDocuments ? tet.call("projectDocuments", spaceId, {}, signal) : [],
    [spaceId, legacyDocuments],
  );
  const linksFiles = !home && projectsVersion === 1 && !!holder;
  const readLinkedFiles = useCallback(
    async (signal: AbortSignal): Promise<SearchPage> =>
      linksFiles ? tet.call("fileSearch", spaceId, { query: "", limit: 20 }, signal) : emptyPage,
    [spaceId, linksFiles],
  );
  const tasks = useTetRead(readTasks, true);
  const documents = useTetRead(readDocuments, true);
  const linkedFiles = useTetRead(readLinkedFiles, true);
  const delivered = mergeHits(
    [],
    linkedFiles.last?.items.filter((item) => item.collection === "delivery") ?? [],
  );
  const name = project?.name ?? gt`Tasks and documents`;
  const data = tasks.last;
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const failed = tasks.lastError !== undefined || documents.lastError !== undefined;
  const settled = failed || grant !== "online";
  const status = failed ? (
    <LoadFailed
      onRetry={() => {
        tasks.reload();
        documents.reload();
      }}
    />
  ) : tasks.last && documents.last ? null : (
    tasks.status
  );
  const hasBoard = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.taskBoard === true,
  );
  const taskList = useTaskList({
    projects: data ? [{ ...data, id: spaceId, name }] : null,
    loading: !home && !settled,
    // The board has what is cut here.
    incomplete: data?.truncated === true && !hasBoard,
    onAll: hasBoard ? () => navigation.navigate("TetTasks", { spaceId }) : undefined,
  });
  const revision = useTaskRevision(spaceId);
  const supportsCare = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.caretaker,
  );
  const canCare = !!holder && !holder.archived && !holder.kataProject && supportsCare === true;
  const caretaker = useCaretaker(holder?.id, canCare, revision);
  const mode = canCare ? caretaker.state?.mode : holder || !project?.parentId ? null : undefined;
  const {
    items: reportItems,
    accessKey,
    overlay,
  } = useReportItems(spaceId, revision, mode, caretaker.state?.work, tasks.reload);
  const inner = projectsOf(spaceId);
  const heading = (key: string, title: string): PageItem => ({
    key,
    kind: "heading",
    render: () => <SectionHeading title={title} />,
  });
  const items: PageItem[] = [
    ...taskList,
    ...(settled && status ? [noteItem("status", status)] : []),
    ...reportItems,
    ...(documents.last?.length
      ? [heading("documents", gt`Documents`)]
      : !documents.last && !settled
        ? [heading("documents", gt`Documents`), ...placeholders("documents", 3, gt`Loading…`)]
        : []),
    ...(documents.last ?? []).map((document) => ({
      key: `document/${document.name}`,
      kind: "row",
      render: () => (
        <PageRow
          title={document.name}
          onPress={() => navigation.navigate("TetDocument", { spaceId, ...document })}
        />
      ),
    })),
    ...(holder
      ? [
          {
            key: "topics",
            kind: "more",
            render: () => (
              <MoreRow
                label={gt`Project topics`}
                onPress={() =>
                  navigation.navigate("Space", {
                    spaceId: holder.id,
                    initialTab: "topics",
                    initialProjectFilter: spaceId,
                  })
                }
              />
            ),
          },
        ]
      : []),
    ...(delivered.length
      ? [
          heading("linked-files", gt`Files from conversations`),
          ...delivered.map((entry) => ({
            key: `linked/${entry.key}`,
            kind: "row" as const,
            render: () => (
              <PageRow
                title={entry.name}
                onPress={() => navigation.navigate("SpaceFiles", { spaceId, show: entry })}
              />
            ),
          })),
        ]
      : []),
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
    ...(inner.length
      ? [heading("projects", gt({ context: "projects inside a Space" })`Projects`)]
      : []),
    ...inner.map((child) => ({
      key: `project/${child.id}`,
      kind: "row",
      render: () => (
        <PageRow
          title={child.name ?? child.id}
          onPress={() =>
            navigation.dispatch(StackActions.push("TetProject", { spaceId: child.id }))
          }
        />
      ),
    })),
  ];
  const canMoveProject =
    projectsVersion === 1 &&
    !!holder &&
    grant === "online" &&
    [...spaces, ...archivedSpaces].some((s) => s.id !== holder.id);
  const header = (
    <View style={{ paddingHorizontal: 16, gap: 8 }}>
      {holder ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => navigation.navigate("Space", { spaceId: holder.id }, { pop: true })}
          style={{
            flexDirection: "row",
            alignItems: "center",
            alignSelf: "flex-start",
            gap: 5,
            minHeight: 44,
            marginTop: -8,
          }}
        >
          <SymbolView name="chevron.left" size={13} tintColor={colors.accent} />
          <Text style={{ color: colors.accent, fontWeight: "600", flexShrink: 1 }}>
            {holder.name ?? holder.id}
          </Text>
        </Pressable>
      ) : null}
      {projectsVersion === 1 && holder && !project?.archived && catalog ? (
        <StartThreadField
          home={catalog.homeEnvironmentId}
          spaceId={holder.id}
          projectId={spaceId}
          field={spaceId}
          statusQuestion={null}
        />
      ) : null}
      {!home || project?.archived ? (
        <Text style={{ color: colors.muted, lineHeight: 20 }}>
          {project?.archived ? gt`Archived.` : null}
          {project?.archived ? " " : null}
          {projectsVersion === 1
            ? null
            : gt`The project where agents keep the tasks and documents of its repositories.`}
        </Text>
      ) : null}
    </View>
  );
  return (
    <TetFrame
      title={name}
      action={
        canMoveProject ? (
          <IconMenu
            icon="ellipsis"
            label={gt`Project actions`}
            items={[
              {
                id: "move-project",
                title: gt`Move project…`,
                icon: "folder",
                onPress: () =>
                  openMoveProject({
                    projectId: spaceId,
                    projectName: name,
                    fromSpaceId: holder.id,
                  }),
              },
            ]}
          />
        ) : null
      }
    >
      {home && catalog ? (
        <ProjectHome
          key={accessKey}
          project={home}
          catalog={catalog}
          header={header}
          tasks={taskList}
          reports={reportItems}
          taskStatus={tasks.status}
        />
      ) : (
        <PageList key={accessKey} items={items} header={header} />
      )}
      {overlay}
    </TetFrame>
  );
}

export function TetDocumentScreen({
  route,
}: StaticScreenProps<
  DocumentRef & { spaceId: string; anchor?: string; fromTopics?: boolean; cited?: Citation }
>) {
  const { spaceId, name, revisionId, itemId, anchor, fromTopics, cited } = route.params;
  const navigation = useNavigation();
  const colors = useLandscapeColors();
  const gt = useGT();
  const file = (
    <DocumentFile spaceId={spaceId} name={name} revisionId={revisionId} itemId={itemId} />
  );
  return (
    <TetPage title={name}>
      {fromTopics ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Back to topics`}
          onPress={() => navigation.goBack()}
          style={{
            flexDirection: "row",
            alignItems: "center",
            alignSelf: "flex-start",
            gap: 4,
            minHeight: 44,
          }}
        >
          <SymbolView name="chevron.left" size={13} tintColor={colors.accent} />
          <Text style={{ color: colors.accent, fontWeight: "600" }}>{gt`Topics`}</Text>
        </Pressable>
      ) : null}
      {cited ? (
        <CitedDocument spaceId={spaceId} cited={cited}>
          {(source) => (
            <DocumentFile
              spaceId={spaceId}
              name={source.name}
              revisionId={source.revisionId}
              itemId={source.itemId}
            />
          )}
        </CitedDocument>
      ) : !isDecisionsFile(name) ? (
        <>
          <DocumentDecisions spaceId={spaceId} name={name} itemId={itemId} />
          {file}
        </>
      ) : anchor ? (
        <DecisionOrFile spaceId={spaceId} slug={anchor}>
          {file}
        </DecisionOrFile>
      ) : (
        file
      )}
    </TetPage>
  );
}

function DocumentFile({ spaceId, name, revisionId, itemId }: DocumentRef & { spaceId: string }) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const project = useSyncExternalStore(
    tet.subscribe,
    () => !!tet.getSnapshot().catalog?.spaces.find((space) => space.id === spaceId)?.kataProject,
  );
  const read = useCallback(
    (signal: AbortSignal): Promise<DocumentData> =>
      project
        ? tet.call(
            "projectDocuments",
            spaceId,
            { name, ...(itemId ? { itemId } : {}), ...(revisionId ? { revisionId } : {}) },
            signal,
          )
        : // The home reads the version of a link. A list of files names the version it was read with.
          readSpaceDocument(spaceId, name, signal, itemId ? revisionId : ""),
    [project, spaceId, name, revisionId, itemId],
  );
  const { data, status } = useTetRead(read);
  return (
    <>
      {status}
      {data &&
        ("text" in data && name.toLowerCase().endsWith(".md") ? (
          data.text ? (
            <TetDocumentText text={data.text} spaceId={spaceId} document={name} />
          ) : (
            <Text style={{ color: colors.muted }}>{gt`Empty file`}</Text>
          )
        ) : (
          <TetFile
            disabled={false}
            file={{ name, mime: "mime" in data ? data.mime : "text/html" }}
            load={async (signal) =>
              "load" in data
                ? data.load(signal)
                : {
                    base64:
                      "base64" in data
                        ? data.base64
                        : bytesToBase64(new TextEncoder().encode(data.text)),
                  }
            }
          />
        ))}
      {data ? <DocumentLinksView spaceId={spaceId} name={name} itemId={itemId} /> : null}
    </>
  );
}

export function TetTaskScreen({ route }: StaticScreenProps<{ spaceId: string; issue: string }>) {
  const { spaceId, issue } = route.params;
  const gt = useGT();
  const colors = useLandscapeColors();
  const read = useCallback(
    (signal: AbortSignal) => readTask<Detail>(spaceId, issue, signal),
    [spaceId, issue],
  );
  const { last: data, status, reload } = useTetRead(read, true, useTaskRevision(spaceId));
  const catalog = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().catalog);
  const link = catalog?.taskLinks?.find((row) => row.spaceId === spaceId && row.issue === issue);
  const { change, toast } = useTaskChanges(spaceId, reload);
  // Undefined from a home that has no task board yet.
  const task = useEditedTask(boardTaskOf(data, spaceId, issue), data?.readAt ?? 0);
  return (
    <View style={{ flex: 1 }}>
      <TetPage title={`#${issue}`}>
        {status}
        {data && (
          <>
            <Heading>{data.title}</Heading>
            {task ? (
              <View
                style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}
              >
                <StageMark look={stageLook(task)} size={15} />
                {task.at ? <TetTime at={task.at} /> : null}
              </View>
            ) : null}
            {data.owner && <Text style={{ color: colors.muted }}>{data.owner}</Text>}
            {data.source ? <SourceLink source={data.source} /> : null}
            {data.proposal && (
              <Decision
                key={data.proposal.id}
                proposal={data.proposal}
                spaceId={spaceId}
                reload={reload}
              />
            )}
            {task ? (
              <>
                {data.proposal ? null : <TaskState task={task} onAnswered={reload} />}
                <TaskSwitches task={task} onChange={(set) => change([task], set)} />
                {isClosed(task) ? null : (
                  <TaskPreferences
                    settings={commonSettings([task])}
                    tasks={[task]}
                    canTrust={data.canTrust === true}
                    onChange={(set) => change([task], set)}
                  />
                )}
              </>
            ) : null}
            {(task?.body ?? data.body) ? (
              <>
                {task ? (
                  <Heading>{gt({
                    context: "the text that describes a task",
                  })`Description`}</Heading>
                ) : null}
                <TetMarkdown text={task?.body ?? data.body} spaceId={spaceId} />
              </>
            ) : null}
            {data.comments?.length ? (
              <View style={{ gap: 12 }}>
                <Heading>{gt`Latest comments`}</Heading>
                {data.comments.map((comment) => (
                  <View key={`${comment.createdAt}/${comment.author}`} style={{ gap: 4 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Text style={{ color: colors.text, fontWeight: "600", flexShrink: 1 }}>
                        {comment.author === "owner" ? gt`You` : comment.author}
                      </Text>
                      <TetTime at={comment.createdAt} />
                    </View>
                    <TetMarkdown text={comment.body} spaceId={spaceId} />
                  </View>
                ))}
              </View>
            ) : null}
            {task ? <TaskPulls task={task} /> : null}
            {data.caseOwner ? (
              <RelatedThreads
                title={gt({ context: "the thread that leads a task" })`Lead thread`}
                spaceId={spaceId}
                ids={[data.caseOwner]}
              />
            ) : null}
            <RelatedThreads
              title={gt`Related threads`}
              spaceId={spaceId}
              ids={data.threadIds ?? link?.threadIds ?? []}
            />
            {task && (task.parent || task.children?.total) ? (
              <RelatedTasks spaceId={spaceId} task={task} />
            ) : null}
            <ProjectLink spaceId={spaceId} />
          </>
        )}
      </TetPage>
      {toast()}
    </View>
  );
}

/** The task this one is part of, and its own parts, by name once their board has been read. */
function RelatedTasks({ spaceId, task }: { spaceId: string; task: BoardTask }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { findSpace } = useThreadSpaces();
  // A related task can be in another project of the same Space.
  const known = useKnownTasks([findSpace(spaceId)?.parentId ?? spaceId, spaceId]);
  const row = (related: BoardTask) => (
    <Row
      key={related.uid}
      title={related.title}
      subtitle={m(stageLook(related).label)}
      onPress={() =>
        navigation.dispatch(
          StackActions.push("TetTask", { spaceId: related.project, issue: related.ref }),
        )
      }
    />
  );
  const parent = known.find(({ uid }) => uid === task.parent);
  const children = known.filter((child) => child.parent === task.uid);
  const { total = 0, open = 0 } = task.children ?? {};
  return (
    <>
      {parent ? (
        <View>
          <Heading>{gt`Part of`}</Heading>
          {row(parent)}
        </View>
      ) : null}
      {total ? (
        <View>
          <Heading>{gt`Subtasks`}</Heading>
          <Muted>{gt`${{ closed: total - open }} of ${{ total }} subtasks closed`}</Muted>
          {children.map(row)}
        </View>
      ) : null}
    </>
  );
}

function RelatedThreads({
  title: heading,
  spaceId,
  ids,
}: {
  title: string;
  spaceId: string;
  ids: readonly string[];
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const select = useSelectWorkspaceDetail();
  const filter = useThreadListFilter();
  const { findSpace, spaceOf } = useThreadSpaces();
  const project = findSpace(spaceId);
  // A task names threads from any Space; show only those its own Space may see.
  const threads = filter(useAtomValue(steadyNavigationThreadShellsAtom)).filter(
    (thread) =>
      ids.includes(thread.id) &&
      taskCanShowThread(project, spaceOf(thread.environmentId, thread.id)),
  );
  if (!ids.length) return null;
  return (
    <View>
      <Heading>{heading}</Heading>
      {threads.map(({ environmentId, id, title }) => (
        <Row
          key={JSON.stringify([environmentId, id])}
          title={title}
          onPress={() => select({ name: "Thread", params: { environmentId, threadId: id } })}
        />
      ))}
      {ids.some((id) => !threads.some((thread) => thread.id === id)) && (
        <Text style={{ color: colors.muted }}>
          {ids.length === 1 ? gt`This thread is unavailable.` : gt`Some threads are unavailable.`}
        </Text>
      )}
    </View>
  );
}

const isStaleProposal = (error: unknown) => isTetCallError(error) && error.status === 409;

function Decision({
  proposal,
  spaceId,
  reload,
}: {
  proposal: Proposal;
  spaceId: string;
  reload: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const resolve = async (action: "close" | "keep") => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await tet.call("resolveTaskProposal", spaceId, { id: proposal.id, action });
      reload();
    } catch (error) {
      if (isStaleProposal(error)) reload();
      else setFailed(true);
    }
    setBusy(false);
  };
  return (
    <View style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}>
      <Heading>
        {proposal.duplicate
          ? gt`Close as a duplicate of #${{ issue: proposal.duplicate }}?`
          : proposal.reason === "done"
            ? gt`Close as completed?`
            : gt`Close as obsolete?`}
      </Heading>
      <Text style={{ color: colors.text }}>{proposal.evidence}</Text>
      {failed && (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.danger }}
        >{gt`Could not confirm the action. Try again.`}</Text>
      )}
      <View style={[styles.actions, { flexWrap: "wrap" }]}>
        <Action disabled={busy} label={gt`Keep open`} onPress={() => void resolve("keep")} />
        <Action label={gt`Close task`} disabled={busy} onPress={() => void resolve("close")} />
      </View>
    </View>
  );
}
