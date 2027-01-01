import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore, type ReactElement } from "react";
import { Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Dialog from "../components/ui/Dialog";
import { useAppForeground } from "../lib/appState";
import { pullsOf, releasesOf } from "./delivery";
import { useLandscapeColors } from "./Landscape";
import { ProjectItem, useEditProject, usePinAction } from "./ProjectActions";
import { readProjectFiles } from "./projectFiles";
import { firstParagraph, projectConversations } from "./projectHome";
import type { TimelineRow } from "./shell";
import { entryItemId, entryPath, type CollectionEntry } from "./spaceCollection";
import { DECISIONS_FILE, readSpaceDecisions } from "./spaceDecisions";
import { PullRow, ReleaseRow } from "./SpaceDelivery";
import { readSpaceDocument } from "./spaceFiles";
import {
  MoreRow,
  Muted,
  noteItem,
  PageList,
  PageRow,
  SectionHeading,
  type PageItem,
} from "./SpaceLists";
import { decisionsOutsideBoard } from "./spaceQueue";
import { SpaceThread, useSpaceThreads } from "./SpaceThread";
import { isClosed, stageOf } from "./taskBoard";
import { nostrekaTetClient as tet, type TetCatalog, type TetSpace } from "./tetClient";
import { LoadFailed, useTetRead } from "./TetPage";
import { useOpenWaiting, useWaitingTitle } from "./TetWaiting";
import { ThreadsMissing } from "./ThreadHistory";
import { ThreadSwipeList } from "./ThreadSwipe";
import { useOpenFromPage } from "./useOpenFromPage";
import { useProjectThreads } from "./useProjectThreads";
import { useThreadSpaces } from "./useReading";
import { useTaskBoard } from "./useTaskBoard";

export function ProjectHome({
  project,
  catalog,
  header,
  tasks,
  reports,
  taskStatus,
}: {
  project: TetSpace;
  catalog: TetCatalog;
  header: ReactElement;
  tasks: PageItem[];
  reports: PageItem[];
  taskStatus: ReactElement | null;
}) {
  const spaceId = project.id;
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const focused = useIsFocused();
  const visible = useAppForeground() && focused;
  const online = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant === "online");
  const places = useThreadSpaces();
  const show = useOpenFromPage();
  const waiting = useOpenWaiting(show);
  const waitingTitle = useWaitingTitle();
  const { context, waitingFor, rowTime, openThread } = useSpaceThreads(
    visible,
    focused,
    show,
    places,
  );
  const history = useProjectThreads(
    catalog,
    new Set([spaceId]),
    waitingFor.projectRows,
    places,
    context,
    visible,
  );
  const { latest: conversation, open, closed: settled } = projectConversations(history.rows);
  const closed = [...settled, ...history.imported].sort((a, b) => b.time - a.time);
  const latest =
    !conversation || (closed[0] && closed[0].time > conversation.time) ? closed[0] : conversation;
  const openImported = (chat: (typeof history.imported)[number]) =>
    navigation.navigate("TetHistory", { ref: chat.ref, spaceId: chat.spaceId });
  const [showClosed, setShowClosed] = useState(false);
  const [showPulls, setShowPulls] = useState(false);
  const [showReleases, setShowReleases] = useState(false);
  const board = useTaskBoard(spaceId, !!project.kataProject && !!catalog.taskBoard);
  const work = board.board?.tasks.filter((task) => task.project === spaceId) ?? [];
  const pulls = pullsOf(work);
  const releases = releasesOf(pulls);
  const decisions = useTetRead(
    useCallback((signal: AbortSignal) => readSpaceDecisions(spaceId, signal), [spaceId]),
    true,
    project.activityAt,
  );
  const decided = decisions.last?.decisions.filter((row) => row.spaceId === spaceId) ?? [];
  const unparsed = decisions.last?.scopes.some(
    (scope) => scope.spaceId === spaceId && scope.unparsed,
  );
  const pins = project.pinnedFiles ?? [];
  const pin = usePinAction();
  const { edit, busy } = useEditProject();
  const files = useTetRead(
    useCallback(
      (signal: AbortSignal, revision: string) => {
        const { ids }: { ids: string[] } = JSON.parse(revision);
        return readProjectFiles(spaceId, ids, signal);
      },
      [spaceId],
    ),
    true,
    JSON.stringify({ ids: pins, activity: project.activityAt }),
  );
  const status = files.last?.status;
  const revision = status?.revisionId;
  const written = useTetRead(
    useCallback(
      async (signal: AbortSignal) => {
        if (!revision) return null;
        const result = await readSpaceDocument(spaceId, "status.md", signal, revision);
        if (!("text" in result)) throw new Error("Cannot read status.md as text");
        return firstParagraph(result.text);
      },
      [spaceId, revision],
    ),
  );
  const items: PageItem[] = [];
  const heading = (key: string, title: string) =>
    items.push({ key, kind: "heading", render: () => <SectionHeading title={title} /> });
  const more = (key: string, label: string, onPress: () => void) =>
    items.push({ key, kind: "more", render: () => <MoreRow label={label} onPress={onPress} /> });
  const fact = (key: string, label: string, title: string, onPress: () => void, date?: string) =>
    items.push({
      key,
      kind: "row",
      render: () => <PageRow title={title} subtitle={label} trailing={date} onPress={onPress} />,
    });
  const dateOf = (file: CollectionEntry) =>
    rowTime({ date: new Date(file.at).toISOString(), time: file.at });
  const openFile = (file: CollectionEntry) => {
    const path = entryPath(file);
    if (path && !file.folder && path.toLowerCase().endsWith(".md")) {
      navigation.navigate("TetDocument", {
        spaceId,
        name: path,
        itemId: entryItemId(file),
        revisionId: file.revisionId,
      });
    } else navigation.navigate("SpaceFile", { entry: file });
  };
  if (status) {
    if (written.last)
      items.push(
        noteItem(
          "written",
          <Text style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>{written.last}</Text>,
        ),
      );
    if (written.status && online) items.push(noteItem("written/status", written.status));
    items.push({
      key: "status-file",
      kind: "row",
      render: () => (
        <PageRow title={status.name} trailing={dateOf(status)} onPress={() => openFile(status)} />
      ),
    });
  }
  const questions = open.filter((row) => row.questions);
  const others = waitingFor.others.filter((item) => item.spaceId === spaceId);
  const pending = work.filter(
    (task) => !isClosed(task) && (stageOf(task) === "decide" || stageOf(task) === "accept"),
  );
  const outside = decisionsOutsideBoard(
    others.filter((item) => item.kind === "decision"),
    board.board,
  );
  for (const item of others) {
    if (item.kind === "decision" && !outside.includes(item)) continue;
    fact("waiting/" + item.id, gt`Waiting for you`, waitingTitle(item), () => waiting.open(item));
  }
  for (const task of pending) {
    const date = task.at ?? task.updatedAt;
    fact(
      "waiting/task/" + task.ref,
      gt`Waiting for you`,
      task.title,
      () => navigation.navigate("TetTask", { spaceId, issue: task.ref }),
      rowTime({ date, time: Date.parse(date) }),
    );
  }
  for (const row of questions) {
    if (row === latest) continue;
    fact(
      "waiting/" + row.thread.environmentId + "/" + row.thread.id,
      gt`Waiting for you`,
      row.thread.title,
      () => openThread(row.thread),
      rowTime(row),
    );
  }
  if (latest && "ref" in latest)
    fact(
      "latest",
      gt`Last conversation`,
      latest.title || gt`History`,
      () => openImported(latest),
      latest.time ? rowTime(latest) : undefined,
    );
  else if (latest)
    fact(
      "latest",
      latest.questions
        ? [gt`Waiting for you`, gt`Last conversation`].join(" · ")
        : gt`Last conversation`,
      latest.thread.title,
      () => openThread(latest.thread),
      rowTime(latest),
    );
  const file = files.last?.latest;
  if (file) fact("last-file", gt`Last file`, file.name, () => openFile(file), dateOf(file));
  if (items.length)
    items.unshift({
      key: "state",
      kind: "heading",
      render: () => <SectionHeading title={gt`Current state`} />,
    });
  const threadItem = (row: TimelineRow): PageItem => ({
    key: `thread/${row.thread.environmentId}/${row.thread.id}`,
    kind: "thread",
    render: () => (
      <SpaceThread
        row={row}
        context={{ ...context, onUnarchive: history.unarchive }}
        time={rowTime(row)}
        visible={visible}
        onOpen={openThread}
      />
    ),
  });
  if (open.length) {
    heading("open", gt`Open threads`);
    items.push(...open.map(threadItem));
  }
  if (history.incomplete)
    items.push(noteItem("threads/missing", <ThreadsMissing onRetry={history.retry} />));
  if (decided.length || unparsed) {
    heading("decisions", gt({ context: "what is settled and applies in a Space" })`Decisions`);
    for (const { slug, title, excerpt } of decided.slice(-5).reverse()) {
      items.push({
        key: "decision/" + slug,
        kind: "row",
        render: () => (
          <PageRow
            title={title}
            subtitle={excerpt}
            onPress={() =>
              navigation.navigate("TetDocument", { spaceId, name: DECISIONS_FILE, anchor: slug })
            }
          />
        ),
      });
    }
    more("decisions/all", gt`All decisions`, () =>
      navigation.navigate("TetDocument", { spaceId, name: DECISIONS_FILE }),
    );
  }
  if (online && decisions.status) items.push(noteItem("decisions/status", decisions.status));
  if (decisions.last?.partial)
    items.push(noteItem("decisions/partial", <LoadFailed onRetry={decisions.reload} />));
  if (files.last?.items.length) heading("documents", gt`Important documents`);
  const kept = pins.filter((id) => !files.last?.gone.includes(id));
  for (const entry of files.last?.items ?? []) {
    const id = entryItemId(entry);
    const pinned = !!id && pins.includes(id);
    const toggle = () => {
      if (!id) return;
      if (!pinned && kept.length >= 20) {
        Dialog.alert(gt`Important documents`, gt`You can pin up to 20 files. Unpin one first.`);
        return;
      }
      void edit(project, { pinnedFiles: pinned ? kept.filter((x) => x !== id) : [...kept, id] });
    };
    items.push({
      key: "document/" + entry.key,
      kind: "row",
      render: () => (
        <ProjectItem
          title={entry.name}
          subtitle={[
            pinned ? gt({ context: "thread state" })`Pinned` : null,
            entry.source === "library" ? gt`From a conversation` : entry.folder,
          ]
            .filter(Boolean)
            .join(" · ")}
          trailing={dateOf(entry)}
          actions={id && online ? [pin(pinned, busy, toggle)] : []}
          onPress={() => openFile(entry)}
        />
      ),
    });
  }
  if (online && files.status) items.push(noteItem("files/status", files.status));
  if (files.last?.incomplete)
    items.push(
      noteItem(
        "files/partial",
        <>
          <Muted>{gt`Some documents may be missing.`}</Muted>
          <LoadFailed onRetry={files.reload} />
        </>,
      ),
    );
  if (taskStatus) items.push(noteItem("tasks/status", taskStatus));
  if (online && board.status) items.push(noteItem("board/status", board.status));
  if (catalog.decisionsPartial || board.board?.partial)
    items.push(noteItem("tasks/partial", <Muted>{gt`Some tasks may be missing.`}</Muted>));
  if (history.loading) items.push(noteItem("threads/loading", <Muted>{gt`Loading…`}</Muted>));
  if (!items.length && !closed.length && !tasks.length && !pulls.length && !project.archived) {
    items.push(
      noteItem("empty", <Muted>{gt`Start a conversation above or add a file in Files.`}</Muted>),
    );
  }
  more("files", gt`All files`, () => navigation.navigate("SpaceFiles", { spaceId }));
  if (project.parentId)
    more("topics", gt`Project topics`, () =>
      navigation.navigate("Space", {
        spaceId: project.parentId!,
        initialTab: "topics",
        initialProjectFilter: spaceId,
      }),
    );
  items.push(...tasks, ...reports);
  const expandable = (
    key: string,
    label: string,
    count: number,
    expanded: boolean,
    toggle: () => void,
  ) => {
    if (count)
      items.push({
        key,
        kind: "more",
        render: () => (
          <MoreRow label={`${label} (${count})`} expanded={expanded} onPress={toggle} />
        ),
      });
  };
  expandable("pulls", gt`Pull requests`, pulls.length, showPulls, () => setShowPulls(!showPulls));
  if (showPulls)
    for (const pull of pulls)
      items.push({ key: pull.url, kind: "pull", render: () => <PullRow pull={pull} /> });
  expandable("releases", gt`Releases`, releases.length, showReleases, () =>
    setShowReleases(!showReleases),
  );
  if (showReleases)
    for (const release of releases)
      items.push({
        key: release.id,
        kind: "release",
        render: () => <ReleaseRow release={release} spaceId={spaceId} />,
      });
  expandable("closed", gt`Closed conversations`, closed.length, showClosed, () =>
    setShowClosed(!showClosed),
  );
  if (showClosed)
    for (const row of closed) {
      if ("ref" in row)
        items.push({
          key: JSON.stringify(row.ref),
          kind: "row",
          render: () => (
            <PageRow
              title={row.title || gt`History`}
              trailing={row.time ? rowTime(row) : undefined}
              onPress={() => openImported(row)}
            />
          ),
        });
      else items.push(threadItem(row));
    }
  return (
    <>
      <ThreadSwipeList visible={visible} bottom={bottom + 8}>
        {(scrollHandlers) => (
          <PageList
            header={header}
            items={items}
            extraData={context}
            scrollHandlers={scrollHandlers}
          />
        )}
      </ThreadSwipeList>
      {waiting.sheet}
    </>
  );
}
