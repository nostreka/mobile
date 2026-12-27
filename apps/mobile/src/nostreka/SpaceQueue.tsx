import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { appAtomRegistry } from "../state/atom-registry";
import { useLandscapeColors } from "./Landscape";
import { Muted, noteItem, PageList, PageRow } from "./SpaceLists";
import { isPostponed, nextInQueue, queueOf, type Postponed, type QueueKind } from "./spaceQueue";
import { stageOf, taskKey, type BoardTask, type TaskBoard } from "./taskBoard";
import { TaskState, type GivenAnswer } from "./TaskState";
import { styles } from "./TetControls";
import { nostrekaTetClient as tet } from "./tetClient";
import { TetFrame } from "./TetPage";
import type { useRowTime } from "./ThreadRow";
import { answerDraftKey, useTaskBoard } from "./useTaskBoard";

interface SavedAnswer extends GivenAnswer {
  readonly task: BoardTask;
}
interface QueueState {
  readonly kind?: QueueKind;
  /** The task on screen in each queue. Without one, it is the first that is not put off. */
  readonly at: Readonly<Partial<Record<QueueKind, string>>>;
  readonly later: Postponed;
  /** What the person answered since the app started, the newest first. */
  readonly answers: readonly SavedAnswer[];
}
const EMPTY: QueueState = { at: {}, later: new Map(), answers: [] };

/** By home and Space, so that a look at a task or another page loses nothing. */
const queuesAtom = Atom.make<ReadonlyMap<string, QueueState>>(new Map()).pipe(Atom.keepAlive);

function useQueueState(spaceId: string) {
  const home = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.homeEnvironmentId,
  );
  const key = JSON.stringify([home, spaceId]);
  const state = useAtomValue(queuesAtom).get(key) ?? EMPTY;
  const update = (change: (state: QueueState) => QueueState) =>
    appAtomRegistry.update(queuesAtom, (queues) =>
      new Map(queues).set(key, change(queues.get(key) ?? EMPTY)),
    );
  return [state, update] as const;
}

const draftOf = (task: BoardTask) =>
  tet.getDraft(answerDraftKey(task.project, task.ref)).text.trim();

/** Everything answered here since the app started, then what still waits for an agent to take it up. */
function useAnswers(spaceId: string, board: TaskBoard | undefined): readonly SavedAnswer[] {
  const [{ answers }] = useQueueState(spaceId);
  const known = new Set(answers.map(({ task }) => taskKey(task)));
  const waiting = (board?.tasks ?? []).filter(
    (task) => stageOf(task) === "answered" && !known.has(taskKey(task)),
  );
  return [...answers, ...waiting.map((task) => ({ task, accepted: false, text: task.text ?? "" }))];
}

export interface QueueNotice {
  readonly message: string;
  readonly undo?: () => void;
}

/** The person's turn: one decision or one result at a time, answered right here. */
export function SpaceQueue({
  spaceId,
  board,
  rowTime,
  onNotice,
}: {
  spaceId: string;
  board: TaskBoard;
  rowTime: ReturnType<typeof useRowTime>;
  onNotice: (notice: QueueNotice) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const [state, update] = useQueueState(spaceId);
  const [listed, setListed] = useState(false);
  const [folded, setFolded] = useState(false);
  const answers = useAnswers(spaceId, board);
  const { tasks } = board;
  const queues = { decide: queueOf(tasks, "decide"), accept: queueOf(tasks, "accept") };
  const kind = state.kind ?? (queues.decide.length || !queues.accept.length ? "decide" : "accept");
  const other = kind === "decide" ? "accept" : "decide";
  const queue = queues[kind];
  const at = state.at[kind];
  const chosen = tasks.find((task) => taskKey(task) === at);
  const drafted = new Set(
    useSyncExternalStore(tet.subscribeDrafts, () =>
      [...queue, ...(chosen ? [chosen] : [])].filter(draftOf).map(taskKey).join("\n"),
    ).split("\n"),
  );
  // A task answered elsewhere while the person was writing stays until they have seen that.
  const current =
    chosen && (queue.includes(chosen) || drafted.has(taskKey(chosen)))
      ? chosen
      : queue.find((task) => !isPostponed(task, state.later));
  if (!queue.length && !queues[other].length && !current && !answers.length) return null;

  const show = (task: BoardTask | undefined, next: QueueKind = kind) => {
    setListed(false);
    update((before) => ({
      ...before,
      kind: next,
      at: { ...before.at, [next]: task && taskKey(task) },
    }));
  };
  const position = current ? queue.indexOf(current) : -1;
  const step = (by: 1 | -1) =>
    show(
      position < 0
        ? queue[by > 0 ? 0 : queue.length - 1]
        : queue[(position + by + queue.length) % queue.length],
    );
  const answered = (task: BoardTask, given: GivenAnswer) => {
    const key = taskKey(task);
    const last = !queue.some((waiting) => taskKey(waiting) !== key);
    update((before) => {
      const later = new Map(before.later);
      later.delete(key);
      const next = nextInQueue(queue, key, later);
      return {
        ...before,
        later,
        answers: [{ ...given, task }, ...before.answers],
        // Gone to another task while this answer was on its way, the person stays there.
        ...((before.at[kind] ?? key) === key
          ? { at: { ...before.at, [kind]: next && taskKey(next) } }
          : {}),
        ...((before.kind ?? kind) === kind && last && queues[other].length ? { kind: other } : {}),
      };
    });
    const issue = task.ref;
    onNotice({
      message: given.accepted
        ? gt`Result accepted · #${{ issue }}`
        : kind === "accept"
          ? gt`Sent back · #${{ issue }}`
          : gt`Answer saved · #${{ issue }}`,
    });
  };
  const postpone = (task: BoardTask) => {
    const key = taskKey(task);
    const later = new Map(state.later).set(key, task.asked ?? "");
    const next = nextInQueue(queue, key, later);
    update((before) => ({
      ...before,
      kind,
      later: new Map(before.later).set(key, task.asked ?? ""),
      at: { ...before.at, [kind]: next && taskKey(next) },
    }));
    const issue = task.ref;
    onNotice({
      message: draftOf(task)
        ? gt`Put off · #${{ issue }} · Draft kept`
        : gt`Put off · #${{ issue }}`,
      undo: () => {
        update((before) => {
          const restored = new Map(before.later);
          restored.delete(key);
          return { ...before, later: restored };
        });
        show(task);
      },
    });
  };

  const title = gt`Your turn`;
  const projectOf = (task: BoardTask) => board.projects.find(({ id }) => id === task.project)?.name;
  const timeOf = (task: BoardTask) => {
    const date = task.at ?? task.updatedAt;
    return rowTime({ date, time: Date.parse(date) });
  };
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
      {folded ? null : (
        <>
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
          {queue.length > 1 ? (
            <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={listed ? gt`Back to the task` : gt`Task list`}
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
                  {listed ? gt`Back to the task` : gt`Task list`}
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
              {queue.map((task, index) => (
                <QueueRow
                  key={taskKey(task)}
                  number={index + 1}
                  title={task.title}
                  selected={task === current}
                  mark={
                    drafted.has(taskKey(task))
                      ? "draft"
                      : isPostponed(task, state.later)
                        ? "later"
                        : undefined
                  }
                  onPress={() => show(task)}
                />
              ))}
            </View>
          ) : current ? (
            <View key={taskKey(current)} style={{ gap: 4 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={current.title}
                onPress={() =>
                  navigation.navigate("TetTask", { spaceId: current.project, issue: current.ref })
                }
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
                  {current.title}
                </Text>
                <View style={{ paddingTop: 5 }}>
                  <SymbolView name="chevron.right" size={13} tintColor={colors.muted} />
                </View>
              </Pressable>
              <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 6 }}>
                {[
                  [projectOf(current), `#${current.ref}`].filter(Boolean).join(" "),
                  timeOf(current),
                  isPostponed(current, state.later) &&
                    gt({ context: "a task the person put off" })`Put off`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <TaskState
                flat
                task={current}
                onAnswered={answered}
                {...(position >= 0 && !isPostponed(current, state.later)
                  ? { onLater: () => postpone(current) }
                  : {})}
              />
              {position < 0 && queue.length ? (
                <Button tone="outline" label={gt`Next task`} onPress={() => step(1)} />
              ) : null}
            </View>
          ) : (
            <View style={{ alignItems: "flex-start", gap: 8, paddingVertical: 10 }}>
              <Muted>
                {queue.length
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
            </View>
          )}
        </>
      )}
      <View style={{ height: 1, marginTop: 8, backgroundColor: colors.line }} />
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
          ...answers.map(({ task, accepted, text }, index) => ({
            key: `${taskKey(task)}/${answers.length - index}`,
            kind: "row",
            render: () => (
              <PageRow
                title={task.title}
                subtitle={accepted ? gt`Result accepted` : text}
                onPress={() =>
                  navigation.navigate("TetTask", { spaceId: task.project, issue: task.ref })
                }
              />
            ),
          })),
        ]}
      />
    </TetFrame>
  );
}
