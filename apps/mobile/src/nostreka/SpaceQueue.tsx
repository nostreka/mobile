import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore, type ComponentProps } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { displaySpaceName } from "../i18n/spaceName";
import { appAtomRegistry } from "../state/atom-registry";
import { useLandscapeColors } from "./Landscape";
import type { QueueAnswer } from "./queueAnswerStore";
import { giveAnswer, undoAnswer, useQueueAnswers } from "./queueAnswers";
import { AnswerFooter } from "./QuickAnswer";
import type { TimelineRow } from "./shell";
import { ALL_SPACES } from "./spaceActivity";
import { Muted, noteItem, PageList, PageRow } from "./SpaceLists";
import {
  isPostponed,
  nextInQueue,
  otherItem,
  queueOf,
  taskItem,
  threadItems,
  type Postponed,
  type QueueItem,
  type QueueKind,
} from "./spaceQueue";
import { stageOf, taskKey, type TaskBoard } from "./taskBoard";
import { TaskState } from "./TaskState";
import { Action, styles } from "./TetControls";
import { nostrekaTetClient as tet, type TetWaitingItem } from "./tetClient";
import { TetFrame } from "./TetPage";
import { TetWaitingRow, useWaitingTitle } from "./TetWaiting";
import { ThreadQuestion } from "./ThreadQuestion";
import { computerName, type ThreadRowContext, type useRowTime } from "./ThreadRow";
import { useOpenFromPage } from "./useOpenFromPage";
import { useThreadSpaces } from "./useReading";
import { answerDraftKey, sendTaskAnswer, useTaskBoard } from "./useTaskBoard";

interface QueueState {
  readonly kind?: QueueKind;
  /** What is on screen in each queue. Without one, it is the first that is not put off. */
  readonly at: Readonly<Partial<Record<QueueKind, string>>>;
}
const EMPTY: QueueState = { at: {} };
const NOTHING: Postponed = new Map();

/** By home and Space, so that a look at a task or another page loses nothing. */
const queuesAtom = Atom.make<ReadonlyMap<string, QueueState>>(new Map()).pipe(Atom.keepAlive);
/** By home, because the queue of every Space holds the same items as their own. */
const laterAtom = Atom.make<ReadonlyMap<string, Postponed>>(new Map()).pipe(Atom.keepAlive);

function useQueueState(spaceId: string) {
  const home = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.homeEnvironmentId ?? "",
  );
  const key = JSON.stringify([home, spaceId]);
  const state = useAtomValue(queuesAtom).get(key) ?? EMPTY;
  const later = useAtomValue(laterAtom).get(home) ?? NOTHING;
  const update = (change: (state: QueueState) => QueueState) =>
    appAtomRegistry.update(queuesAtom, (queues) =>
      new Map(queues).set(key, change(queues.get(key) ?? EMPTY)),
    );
  /** Puts an item off for this question. Without one, it comes back. */
  const putOff = (item: string, asked?: string) =>
    appAtomRegistry.update(laterAtom, (homes) => {
      const items = new Map(homes.get(home));
      if (asked === undefined) items.delete(item);
      else items.set(item, asked);
      return new Map(homes).set(home, items);
    });
  return { state, later, update, putOff };
}

const draftOf = (item: QueueItem) =>
  item.kind === "task"
    ? tet.getDraft(answerDraftKey(item.task.project, item.task.ref)).text.trim()
    : "";

interface ListedAnswer {
  readonly item: QueueItem;
  readonly title: string;
  readonly text: string;
}
/** Everything answered here since the app started, then what still waits for an agent to take it up. */
function useAnswers(spaceId: string, board: TaskBoard | undefined): readonly ListedAnswer[] {
  const given = useQueueAnswers().answers.filter(
    (answer) => spaceId === ALL_SPACES || answer.spaceId === spaceId,
  );
  const known = new Set(given.map(({ id }) => id));
  const waiting = (board?.tasks ?? []).filter(
    (task) => stageOf(task) === "answered" && !known.has(taskKey(task)),
  );
  return [
    ...given,
    ...waiting.map((task) => ({
      item: taskItem(task),
      title: task.title,
      text: task.text ?? "",
    })),
  ];
}

export interface QueueNotice {
  readonly message: string;
  readonly undo?: () => void;
}

/** The person's turn: one question or one result at a time, answered right here. */
export function SpaceQueue({
  spaceId,
  asking,
  others,
  board,
  loading,
  rowTime,
  context,
  visible,
  isPrivate,
  detailOf,
  onOpenThread,
  onOpenOther,
  onNotice,
}: {
  spaceId: string;
  /** Threads that ask. */
  asking: readonly TimelineRow[];
  /** What waits elsewhere, and decisions that are not on the board. */
  others: readonly TetWaitingItem[];
  board: TaskBoard | undefined;
  loading: boolean;
  rowTime: ReturnType<typeof useRowTime>;
  context: ThreadRowContext;
  visible: boolean;
  isPrivate: ComponentProps<typeof ThreadQuestion>["isPrivate"];
  detailOf: (item: TetWaitingItem) => string | undefined;
  onOpenThread: (thread: EnvironmentThreadShell) => void;
  onOpenOther: (item: TetWaitingItem) => void;
  onNotice: (notice: QueueNotice) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const titleOfOther = useWaitingTitle();
  const { findSpace, owningSpaceOf } = useThreadSpaces();
  const { state, later, update, putOff } = useQueueState(spaceId);
  const { outgoing, answered, problems } = useQueueAnswers();
  const [listed, setListed] = useState(false);
  const [folded, setFolded] = useState(false);
  const answers = useAnswers(spaceId, board);
  const waitsHere = ({ key }: QueueItem) => !answered.has(key);
  const elsewhere = (kind: QueueKind) =>
    others
      .filter((item) => (item.kind === "decision" && item.accept ? "accept" : "decide") === kind)
      .map(otherItem);
  const tasks = board?.tasks ?? [];
  const queues = {
    decide: [
      ...threadItems(asking),
      ...queueOf(tasks, "decide").filter(waitsHere),
      ...elsewhere("decide"),
    ],
    accept: [...queueOf(tasks, "accept").filter(waitsHere), ...elsewhere("accept")],
  };
  const kind = state.kind ?? (queues.decide.length || !queues.accept.length ? "decide" : "accept");
  const other = kind === "decide" ? "accept" : "decide";
  const queue = queues[kind];
  const at = state.at[kind];
  const atTask = tasks.find((task) => taskKey(task) === at);
  const chosen =
    queue.find(({ key }) => key === at) ??
    (atTask && !answered.has(taskKey(atTask)) ? taskItem(atTask) : undefined);
  const drafts = useSyncExternalStore(tet.subscribeDrafts, () =>
    [...queue, ...(chosen ? [chosen] : [])]
      .filter(draftOf)
      .map(({ key }) => key)
      .join("\n"),
  );
  const drafted = new Set(drafts.split("\n"));
  // A task answered elsewhere while the person was writing stays until they have seen that.
  const current =
    chosen && (queue.includes(chosen) || drafted.has(chosen.key) || problems.has(chosen.key))
      ? chosen
      : queue.find((item) => !isPostponed(item, later));
  if (!queue.length && !queues[other].length && !current && !answers.length && !loading)
    return null;

  const show = (item: QueueItem | undefined, next: QueueKind = kind) => {
    setListed(false);
    setFolded(false);
    update((before) => ({ kind: next, at: { ...before.at, [next]: item?.key } }));
  };
  const position = current ? queue.findIndex(({ key }) => key === current.key) : -1;
  const step = (by: 1 | -1) =>
    show(
      position < 0
        ? queue[by > 0 ? 0 : queue.length - 1]
        : queue[(position + by + queue.length) % queue.length],
    );
  const give = (
    item: QueueItem,
    given: Pick<QueueAnswer, "id" | "text">,
    send: Parameters<typeof giveAnswer>[0]["send"],
  ) => {
    const title = titleOf(item);
    const next = nextInQueue(queue, item.key, later);
    putOff(item.key);
    show(next, !next && queues[other].length ? other : kind);
    giveAnswer({
      answer: { ...given, item, title, spaceId: spaceOfItem(item) },
      send,
      onFailed: (problem) => {
        show(item, kind);
        Dialog.alert(
          title,
          item.kind === "thread"
            ? gt`Could not send your answer. Try again.`
            : problem.kind === "subtasks"
              ? gt`The task still has open subtasks.`
              : problem.kind === "changed"
                ? gt`The task changed in the meantime. This is how it stands now.`
                : gt`Could not confirm that your answer was saved. Try again.`,
        );
      },
    });
  };
  const postpone = (item: QueueItem) => {
    putOff(item.key, item.asked);
    show(nextInQueue(queue, item.key, later));
    const name = item.kind === "task" ? `#${item.task.ref}` : titleOf(item);
    onNotice({
      message: draftOf(item) ? gt`Put off · ${{ name }} · Draft kept` : gt`Put off · ${{ name }}`,
      undo: () => {
        putOff(item.key);
        show(item);
      },
    });
  };
  const spaceOfItem = (item: QueueItem) =>
    owningSpaceOf(
      item.kind === "task"
        ? item.task.project
        : item.kind === "other"
          ? item.item.spaceId
          : (context.spaceOf(item.row.thread.environmentId, item.row.thread.id)?.id ?? "personal"),
    );
  const titleOf = (item: QueueItem) =>
    item.kind === "task"
      ? item.task.title
      : item.kind === "thread"
        ? item.row.thread.title
        : titleOfOther(item.item);
  const open = (item: QueueItem) => {
    if (item.kind === "thread") onOpenThread(item.row.thread);
    else if (item.kind === "other") onOpenOther(item.item);
    else navigation.navigate("TetTask", { spaceId: item.task.project, issue: item.task.ref });
  };
  /** Where a question comes from and since when it waits. */
  const originOf = (item: QueueItem) => {
    const space =
      spaceId === ALL_SPACES ? displaySpaceName(findSpace(spaceOfItem(item)), gt) : undefined;
    if (item.kind === "thread")
      return [
        space,
        gt({ context: "a conversation with an agent" })`Thread`,
        computerName(item.row, context),
        rowTime(item.row),
      ];
    if (item.kind === "other") return [space];
    const { project, ref } = item.task;
    const date = item.task.at ?? item.task.updatedAt;
    const name = board?.projects.find(({ id }) => id === project)?.name;
    return [
      space,
      [name, `#${ref}`].filter(Boolean).join(" "),
      rowTime({ date, time: Date.parse(date) }),
    ];
  };
  const inPlace = position >= 0 && current !== undefined && !isPostponed(current, later);
  const onLater = inPlace ? () => postpone(current) : undefined;
  const sent = outgoing ? (
    <SentAnswer
      text={outgoing.answer.text}
      onUndo={() => {
        const item = undoAnswer();
        if (item)
          show(item, item.kind === "task" && stageOf(item.task) === "accept" ? "accept" : "decide");
      }}
    />
  ) : null;

  const title = gt`Your turn`;
  return (
    <View style={{ paddingHorizontal: 4, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityState={{ expanded: !folded }}
          onPress={() => setFolded(!folded)}
          style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 7 }}
        >
          <Text style={{ color: colors.text, fontSize: 18, fontWeight: "600" }}>{title}</Text>
          <SymbolView
            name={folded ? "chevron.right" : "chevron.down"}
            size={12}
            tintColor={colors.muted}
          />
        </Pressable>
        {answers.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Answers · ${{ count: answers.length }}`}
            onPress={() => navigation.navigate("SpaceAnswers", { spaceId })}
            style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}
          >
            <SymbolView name="text.bubble" size={15} tintColor={colors.muted} />
            <Text style={{ color: colors.muted, fontSize: 13, fontWeight: "600" }}>
              {gt`Answers · ${{ count: answers.length }}`}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {folded ? (
        <AnswerFooter sent={sent} />
      ) : (
        <>
          {queues.accept.length || kind === "accept" ? (
            <SegmentedControl
              role="tab"
              options={[
                {
                  value: "decide" as const,
                  label: gt({
                    context: "tasks that need the person's decision",
                  })`To decide · ${{ count: queues.decide.length }}`,
                },
                {
                  value: "accept" as const,
                  label: gt({
                    context: "finished tasks for the person to accept",
                  })`To accept · ${{ count: queues.accept.length }}`,
                },
              ]}
              selected={kind}
              onSelect={(next) => {
                setListed(false);
                update((before) => ({ ...before, kind: next }));
              }}
            />
          ) : null}
          {queue.length > 1 ? (
            <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={listed ? gt`Back to the question` : gt`Task list`}
                accessibilityState={{ expanded: listed }}
                onPress={() => setListed(!listed)}
                style={{
                  flex: 1,
                  minHeight: 44,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 7,
                }}
              >
                <SymbolView name="list.bullet.indent" size={16} tintColor={colors.accent} />
                <Text style={{ color: colors.accent, fontSize: 14, fontWeight: "600" }}>
                  {listed ? gt`Back to the question` : gt`Task list`}
                </Text>
              </Pressable>
              {listed ? null : (
                <>
                  {position >= 0 ? (
                    <Text
                      style={{ color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] }}
                    >
                      {gt`${{ position: position + 1 }} of ${{ count: queue.length }}`}
                    </Text>
                  ) : null}
                  <StepButton
                    icon="chevron.left"
                    label={gt`Previous task`}
                    onPress={() => step(-1)}
                  />
                  <StepButton icon="chevron.right" label={gt`Next task`} onPress={() => step(1)} />
                </>
              )}
            </View>
          ) : null}
          {listed && queue.length > 1 ? (
            <View>
              {queue.map((item, index) => (
                <QueueRow
                  key={item.key}
                  number={index + 1}
                  title={titleOf(item)}
                  selected={item.key === current?.key}
                  mark={
                    drafted.has(item.key) ? "draft" : isPostponed(item, later) ? "later" : undefined
                  }
                  onPress={() => show(item)}
                />
              ))}
              <AnswerFooter sent={sent} />
            </View>
          ) : current ? (
            <View key={`${current.key}/${current.asked}`} style={{ gap: 4 }}>
              {/* The card of an integration says all this itself. */}
              {current.kind === "other" && current.item.kind === "action" ? null : (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={titleOf(current)}
                    onPress={() => open(current)}
                    style={{ minHeight: 44, flexDirection: "row", gap: 10, paddingTop: 6 }}
                  >
                    <Text
                      style={{
                        flex: 1,
                        color: colors.text,
                        fontSize: 17,
                        lineHeight: 23,
                        fontWeight: "600",
                      }}
                    >
                      {titleOf(current)}
                    </Text>
                    <View style={{ paddingTop: 5 }}>
                      <SymbolView name="chevron.right" size={13} tintColor={colors.muted} />
                    </View>
                  </Pressable>
                  <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>
                    {[
                      ...originOf(current),
                      isPostponed(current, later) &&
                        gt({ context: "a task the person put off" })`Put off`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </>
              )}
              {current.kind === "task" ? (
                <TaskState
                  task={current.task}
                  queue={{
                    problem: problems.get(current.key),
                    onGive: (given) =>
                      give(
                        current,
                        {
                          id: current.key,
                          text: given.accepted ? gt`Result accepted` : given.text,
                        },
                        async () => (await sendTaskAnswer(current.task, given)).problem,
                      ),
                    onLater,
                    sent,
                  }}
                />
              ) : current.kind === "thread" ? (
                <ThreadQuestion
                  row={current.row}
                  context={context}
                  visible={visible}
                  answered={answered}
                  failed={problems.has(current.key)}
                  isPrivate={isPrivate}
                  onOpen={onOpenThread}
                  onGive={({ requestId, text, send }) =>
                    give(current, { id: requestId, text }, send)
                  }
                  onLater={onLater}
                  sent={sent}
                />
              ) : (
                <View style={{ gap: 10 }}>
                  {current.item.kind === "action" ? (
                    <View style={{ marginHorizontal: current.item.masked ? -52 : -14 }}>
                      <TetWaitingRow
                        item={current.item}
                        space={originOf(current)[0]}
                        onOpen={() => open(current)}
                      />
                    </View>
                  ) : (
                    <>
                      {detailOf(current.item) ? <Muted>{detailOf(current.item)}</Muted> : null}
                      <Button
                        tone="outline"
                        label={gt({ context: "verb, opens what waits for the person" })`Open`}
                        onPress={() => open(current)}
                      />
                    </>
                  )}
                  <AnswerFooter onLater={onLater} sent={sent} />
                </View>
              )}
              {position < 0 && queue.length ? (
                <Button tone="outline" label={gt`Next task`} onPress={() => step(1)} />
              ) : null}
            </View>
          ) : (
            <View style={{ alignItems: "flex-start", gap: 8, paddingVertical: 10 }}>
              <Muted>
                {loading
                  ? gt`Loading…`
                  : queue.length
                    ? gt`You put off the rest. It stays on the list.`
                    : kind === "decide"
                      ? gt`Nothing waits for your decision.`
                      : gt`No results wait for you to accept.`}
              </Muted>
              {queue.length ? (
                <Button
                  tone="outline"
                  size="compact"
                  label={gt`Back to what you put off`}
                  onPress={() => show(queue[0])}
                />
              ) : null}
              <AnswerFooter sent={sent} />
            </View>
          )}
        </>
      )}
      <View style={{ height: 1, marginTop: 8, backgroundColor: colors.line }} />
    </View>
  );
}

/** What was answered last, for as long as it can be taken back. */
function SentAnswer({ text, onUndo }: { text: string; onUndo: () => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6 }}
    >
      <SymbolView name="checkmark" size={14} tintColor={colors.success} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.muted, fontSize: 14 }}>
        {text.split("\n")[0]}
      </Text>
      <Action label={gt`Undo`} onPress={onUndo} />
    </View>
  );
}

function StepButton({
  icon,
  label,
  onPress,
}: {
  icon: AppSymbolName;
  label: string;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.action}
    >
      <SymbolView name={icon} size={17} tintColor={colors.accent} />
    </Pressable>
  );
}

function QueueRow({
  number,
  title,
  selected,
  mark,
  onPress,
}: {
  number: number;
  title: string;
  selected: boolean;
  mark: "draft" | "later" | undefined;
  onPress: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const status =
    mark === "draft"
      ? gt({ context: "an unsent answer" })`Draft`
      : mark === "later"
        ? gt({ context: "a task the person put off" })`Put off`
        : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={[title, status].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 46,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 8,
        borderRadius: 10,
        backgroundColor: selected || pressed ? colors.surface : undefined,
      })}
    >
      <View style={{ minWidth: 22, alignItems: "center" }}>
        {mark ? (
          <SymbolView
            name={mark === "draft" ? "square.and.pencil" : "clock"}
            size={15}
            tintColor={mark === "draft" ? colors.accent : colors.muted}
          />
        ) : (
          <Text style={{ color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] }}>
            {number}
          </Text>
        )}
      </View>
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: selected ? colors.accent : colors.text,
          fontSize: 15,
          fontWeight: selected ? "600" : "500",
        }}
      >
        {title}
      </Text>
    </Pressable>
  );
}

/** What the person answered, each leading to its task, where the full answer stays. */
export function SpaceAnswersScreen({ route }: StaticScreenProps<{ spaceId: string }>) {
  const { spaceId } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const open = useOpenFromPage();
  const { board } = useTaskBoard(spaceId);
  const answers = useAnswers(spaceId, board);
  return (
    <TetFrame title={gt`Your answers`}>
      <PageList
        items={[
          noteItem(
            "about",
            <Muted>{gt`Answers since you opened the app, and those no agent has taken up yet.`}</Muted>,
          ),
          ...answers.map(({ item, title, text }, index) => ({
            key: `${item.key}/${answers.length - index}`,
            kind: "row",
            render: () => (
              <PageRow
                title={title}
                subtitle={text}
                onPress={() => {
                  if (item.kind === "task")
                    navigation.navigate("TetTask", {
                      spaceId: item.task.project,
                      issue: item.task.ref,
                    });
                  else if (item.kind === "thread")
                    open({
                      name: "Thread",
                      params: {
                        environmentId: item.row.thread.environmentId,
                        threadId: item.row.thread.id,
                      },
                    });
                }}
              />
            ),
          })),
        ]}
      />
    </TetFrame>
  );
}
