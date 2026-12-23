import { displaySpaceName, pageSpaceName } from "../i18n/spaceName";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Sheet } from "../components/ui/Sheet";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { environmentThreadShells, steadyNavigationThreadShellsAtom } from "../state/threads";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { TetFile } from "./TetAttachment";
import { TetMarkdown } from "./TetMessage";
import { Heading, Row, TetPage, useTetRead } from "./TetPage";
import { nostrekaTetClient as tet, isTetCallError, type TetSpace } from "./tetClient";
import { linkedTasks, taskCanShowThread } from "./taskLinks";
import { useThreadSpaces, useThreadListFilter } from "./useReading";
import { bytesToBase64 } from "./remoteClient";

type Task = { ref: string; title: string; owner?: string; threadIds?: string[]; message?: string };
type Tasks = { inProgress: Task[]; ready: Task[]; closed: Task[]; truncated: boolean };
type Proposal = { id: string; reason: string; duplicate?: string; evidence: string };
type Detail = Task & { body: string; proposal?: Proposal };
type DocumentRef = { name: string; revisionId: string };
type DocumentData = DocumentRef & ({ text: string } | { base64: string; mime: string });

export function LinkedTasks({
  environmentId,
  threadId,
  rootThreadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  /** The home places whole conversations, so a subagent belongs where its root does. */
  rootThreadId: ThreadId;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const { grant, catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const children = useAtomValue(
    environmentThreadShells.descendantSubagentsAtom({ environmentId, threadId }),
  );
  const { spaceOf, findSpace } = useThreadSpaces();
  const space = spaceOf(environmentId, rootThreadId);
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
        if (!project || project.archived || !project.kataProject) return null;
        const count = tasks.filter((t) => !t.closed).length;
        return (
          <Row
            key={spaceId}
            title={[gt`Tasks`, project.name, count].join(" · ")}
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
}: {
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
        onPress={project.kataProject ? onOpenTasks : onOpenFiles}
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
            <Heading>{displaySpaceName(space, gt) ?? space.id}</Heading>
            {items.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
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
  const { projectsOf } = useThreadSpaces();
  const space = catalog?.spaces.find((s) => s.id === spaceId);
  const childProjects = projectsOf(spaceId);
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
  const filesLink = (
    <View style={{ alignItems: "flex-start", marginStart: -8 }}>
      <Action label={gt`Files`} onPress={() => navigation.navigate("SpaceFiles", { spaceId })} />
    </View>
  );
  const projectList = childProjects.length ? (
    <View>
      <Heading>{gt({ context: "projects inside a Space" })`Projects`}</Heading>
      {childProjects.map((project) => (
        <ProjectRow
          key={project.id}
          project={project}
          onOpenTasks={() =>
            navigation.dispatch(StackActions.push("TetProject", { spaceId: project.id }))
          }
          onOpenFiles={() => navigation.navigate("SpaceFiles", { spaceId: project.id })}
        />
      ))}
    </View>
  ) : null;
  if (childProjects.length > 0 && !space?.kataProject) {
    return (
      <TetPage
        title={
          pageSpaceName(space, catalog?.spaces, gt) ??
          gt({ context: "projects inside a Space" })`Projects`
        }
      >
        {filesLink}
        {projectList}
      </TetPage>
    );
  }
  return (
    <TetPage title={pageSpaceName(space, catalog?.spaces, gt) ?? gt`Tasks and documents`}>
      {filesLink}
      <ProjectTasks spaceId={spaceId} />
      <Documents spaceId={spaceId} />
      {projectList}
    </TetPage>
  );
}

function ProjectTasks({ spaceId }: { spaceId: string }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const read = useCallback(
    (signal: AbortSignal) => tet.call<Tasks>("projectTasks", spaceId, {}, signal),
    [spaceId],
  );
  const { data, status } = useTetRead(read);
  const groups = {
    inProgress: gt`In progress`,
    ready: gt`Ready to start`,
    closed: gt`Recently closed`,
  };
  return (
    <View>
      <Heading>{gt`Tasks`}</Heading>
      {status}
      {data && (
        <>
          {!data.inProgress.length && !data.ready.length && !data.closed.length && (
            <Text style={{ color: colors.muted }}>{gt`No tasks to show.`}</Text>
          )}
          {(["inProgress", "ready", "closed"] as const).map((key) =>
            data[key].length ? (
              <View key={key}>
                <Heading>{groups[key]}</Heading>
                {data[key].map((task) => (
                  <Row
                    key={task.ref}
                    title={task.title}
                    subtitle={[`#${task.ref}`, task.owner, task.message]
                      .filter(Boolean)
                      .join(" · ")}
                    onPress={() => navigation.navigate("TetTask", { spaceId, issue: task.ref })}
                  />
                ))}
              </View>
            ) : null,
          )}
          {data.truncated && (
            <Text style={{ color: colors.question }}>{gt`Some results may be missing.`}</Text>
          )}
        </>
      )}
    </View>
  );
}

function Documents({ spaceId }: { spaceId: string }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const read = useCallback(
    (signal: AbortSignal) => tet.call<DocumentRef[]>("projectDocuments", spaceId, {}, signal),
    [spaceId],
  );
  const { data, status } = useTetRead(read);
  return (
    <View>
      <Heading>{gt`Documents`}</Heading>
      {status}
      {data?.length === 0 && <Text style={{ color: colors.muted }}>{gt`No documents yet.`}</Text>}
      {data?.map((doc) => (
        <Row
          key={doc.name}
          title={doc.name}
          onPress={() => navigation.navigate("TetDocument", { spaceId, ...doc })}
        />
      ))}
    </View>
  );
}

export function TetDocumentScreen({ route }: StaticScreenProps<DocumentRef & { spaceId: string }>) {
  const { spaceId, name, revisionId } = route.params;
  const colors = useLandscapeColors();
  const gt = useGT();
  const read = useCallback(
    (signal: AbortSignal) =>
      tet.call<DocumentData>("projectDocuments", spaceId, { name, revisionId }, signal),
    [spaceId, name, revisionId],
  );
  const { data, status } = useTetRead(read);
  return (
    <TetPage title={name}>
      {status}
      {data &&
        ("text" in data && name.toLowerCase().endsWith(".md") ? (
          data.text ? (
            <TetMarkdown text={data.text} spaceId={spaceId} document={name} />
          ) : (
            <Text style={{ color: colors.muted }}>{gt`Empty file`}</Text>
          )
        ) : (
          <TetFile
            disabled={false}
            file={{ name, mime: "mime" in data ? data.mime : "text/html" }}
            load={async () => ({
              base64:
                "base64" in data ? data.base64 : bytesToBase64(new TextEncoder().encode(data.text)),
            })}
          />
        ))}
    </TetPage>
  );
}

export function TetTaskScreen({ route }: StaticScreenProps<{ spaceId: string; issue: string }>) {
  const { spaceId, issue } = route.params;
  const colors = useLandscapeColors();
  const read = useCallback(
    (signal: AbortSignal) => tet.call<Detail>("projectTasks", spaceId, { issue }, signal),
    [spaceId, issue],
  );
  const { data, status, reload } = useTetRead(read);
  const catalog = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().catalog);
  const link = catalog?.taskLinks?.find((row) => row.spaceId === spaceId && row.issue === issue);
  return (
    <TetPage title={`#${issue}`}>
      {status}
      {data && (
        <>
          <Heading>{data.title}</Heading>
          {data.owner && <Text style={{ color: colors.muted }}>{data.owner}</Text>}
          {data.proposal && (
            <Decision
              key={data.proposal.id}
              proposal={data.proposal}
              spaceId={spaceId}
              reload={reload}
            />
          )}
          {data.body ? <TetMarkdown text={data.body} spaceId={spaceId} /> : null}
          <RelatedThreads spaceId={spaceId} ids={data.threadIds ?? link?.threadIds ?? []} />
          <ProjectLink spaceId={spaceId} />
        </>
      )}
    </TetPage>
  );
}

function RelatedThreads({ spaceId, ids }: { spaceId: string; ids: readonly string[] }) {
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
      taskCanShowThread(project, spaceOf(thread.environmentId, thread.lineage.rootThreadId)),
  );
  if (!ids.length) return null;
  return (
    <View>
      <Heading>{gt`Related threads`}</Heading>
      {threads.map(({ environmentId, id, title }) => (
        <Row
          key={JSON.stringify([environmentId, id])}
          title={title}
          onPress={() => select({ name: "Thread", params: { environmentId, threadId: id } })}
        />
      ))}
      {ids.some((id) => !threads.some((thread) => thread.id === id)) && (
        <Text style={{ color: colors.muted }}>{gt`Some threads are unavailable.`}</Text>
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
