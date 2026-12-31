import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { use, useState, useSyncExternalStore, type ReactNode } from "react";
import { Text, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { projectlessDraftKey } from "../state/new-task-draft-key";
import {
  getComposerDraftSnapshot,
  setComposerDraftText,
  updateComposerDraftSettings,
} from "../state/use-composer-drafts";
import { useLandscapeColors } from "./Landscape";
import type { landscapePalette } from "./landscapePalette";
import { giveAnswer, undoAnswer, useQueueAnswers } from "./queueAnswers";
import {
  AnswerField,
  AnswerFooter,
  ChoiceList,
  SentAnswer,
  useSettledTap,
  useTrustAnswer,
} from "./QuickAnswer";
import { questionOf, taskChoices, taskItem, withNote, type Choice } from "./spaceQueue";
import { stageOf, taskKey, type BoardTask, type TaskStage } from "./taskBoard";
import { Action } from "./TetControls";
import { nostrekaTetClient as tet } from "./tetClient";
import { useOpenFromPage } from "./useOpenFromPage";
import { LeaveSheetContext } from "./leaveSheet";
import { useThreadSpaces } from "./useReading";
import {
  answerDraftKey,
  sendTaskAnswer,
  useCaretaker,
  type AnswerProblem,
  type GivenAnswer,
} from "./useTaskBoard";

export type Tone = {
  [K in keyof ReturnType<typeof landscapePalette>]: ReturnType<
    typeof landscapePalette
  >[K] extends string
    ? K
    : never;
}[keyof ReturnType<typeof landscapePalette>];

interface StageLook {
  readonly label: string | Msg;
  readonly icon: AppSymbolName;
  readonly tone: Tone;
}

export const STAGES: Record<TaskStage, StageLook> = {
  ready: { label: msg({ context: "task stage" })`Ready`, icon: "circle.dashed", tone: "muted" },
  assigned: {
    label: msg({ context: "task stage" })`Assigned`,
    icon: "person.crop.circle",
    tone: "muted",
  },
  working: { label: msg({ context: "task stage" })`In progress`, icon: "play", tone: "accent" },
  review: {
    label: msg({ context: "task stage" })`In review`,
    icon: "person.2",
    tone: "review",
  },
  waiting: {
    label: msg({ context: "task stage" })`Waiting for a result`,
    icon: "clock",
    tone: "question",
  },
  check: {
    label: msg({ context: "task stage" })`To verify`,
    icon: "magnifyingglass",
    tone: "review",
  },
  live: { label: msg({ context: "task stage" })`Live`, icon: "cloud", tone: "success" },
  release: {
    label: msg({ context: "task stage" })`To release`,
    icon: "arrow.up.circle",
    tone: "question",
  },
  decide: {
    label: msg({ context: "task stage" })`Your decision`,
    icon: "questionmark.bubble",
    tone: "decision",
  },
  accept: {
    label: msg({ context: "task stage" })`Ready for you to try`,
    icon: "flask",
    tone: "accent",
  },
  answered: {
    label: msg({ context: "task stage" })`Decided`,
    icon: "checkmark.circle",
    tone: "success",
  },
  blocked: { label: msg({ context: "task stage" })`Blocked`, icon: "slash.circle", tone: "danger" },
  paused: { label: msg({ context: "task stage" })`Paused`, icon: "pause", tone: "question" },
  done: {
    label: msg({ context: "task stage" })`Closed`,
    icon: "checkmark.circle.fill",
    tone: "success",
  },
};

const CONSULTING: StageLook = {
  label: msg({ context: "task stage" })`Waiting for the lead thread`,
  icon: "bubble.left.and.bubble.right",
  tone: "question",
};

export const stageLook = (task: BoardTask): StageLook =>
  stageOf(task) === "waiting" && task.consulting === true ? CONSULTING : STAGES[stageOf(task)];

export function StageMark({ look, size = 13 }: { look: StageLook; size?: number }) {
  const m = useMessages();
  const colors = useLandscapeColors();
  const { label, icon, tone } = look;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}>
      <SymbolView name={icon} size={size} tintColor={colors[tone]} />
      <Text style={{ color: colors[tone], fontSize: size, fontWeight: "600", flexShrink: 1 }}>
        {m(label)}
      </Text>
    </View>
  );
}

export interface AnswerQueue {
  readonly problem: AnswerProblem | undefined;
  readonly onGive: (given: GivenAnswer) => void;
  /** Puts the task off, where there is another one to go to. */
  readonly onLater: (() => void) | undefined;
  /** The answer that went out last, for as long as it can be taken back. */
  readonly sent: ReactNode;
}

/** What is true now and what comes next, with the person's answer when the task waits for one. */
export function TaskState({
  task,
  onAnswered,
  queue,
}: {
  task: BoardTask;
  onAnswered?: (task: BoardTask) => void;
  /** The queue around the question, which sends the answer itself. */
  queue?: AnswerQueue;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  // Kept here, because the form leaves when the task turns out to be in another stage.
  const [own, setOwn] = useState<AnswerProblem | null>(null);
  const problem = own ?? queue?.problem;
  const draftKey = answerDraftKey(task.project, task.ref);
  const { text: draft, asked: draftFor } = useSyncExternalStore(tet.subscribeDrafts, () =>
    tet.getDraft(draftKey),
  );
  const stage = stageOf(task);
  const asks = stage === "decide" || stage === "accept";
  const frame = queue
    ? { gap: 12 }
    : {
        gap: 12,
        padding: 14,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: asks ? colors[STAGES[stage].tone] : colors.rim,
        backgroundColor: colors.quiet,
      };
  return (
    <View style={{ gap: 10 }}>
      {/* Beside an answer to an older question, the form says so itself. */}
      {problem &&
      problem.kind !== "unconfirmed" &&
      !(asks && draft.trim() && draftFor !== task.asked) ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {problem.kind === "subtasks"
            ? gt`The task still has open subtasks.`
            : gt`The task changed in the meantime. This is how it stands now.`}
        </Text>
      ) : null}
      {asks ? (
        <View style={frame}>
          <TaskQuestion task={task} />
          <TaskAnswer
            task={task}
            accepts={stage === "accept"}
            // Another question can come up while this one has not been confirmed.
            unconfirmed={problem?.kind === "unconfirmed" && problem.asked === task.asked}
            onProblem={setOwn}
            onAnswered={onAnswered}
            queue={queue}
          />
        </View>
      ) : (
        <>
          {task.text ? (
            <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
              {task.text}
            </Text>
          ) : null}
          {task.next ? (
            <View style={frame}>
              <Text style={{ color: colors.muted, fontSize: 13, fontWeight: "600" }}>
                {gt`Next step`}
              </Text>
              <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
                {task.next}
              </Text>
            </View>
          ) : null}
        </>
      )}
      {!asks && draft ? (
        <View style={{ gap: 4 }}>
          <Text style={{ color: colors.muted, fontSize: 13, fontWeight: "600" }}>
            {gt`Your unsent answer`}
          </Text>
          <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
            {draft}
          </Text>
          <View style={{ alignSelf: "flex-start", marginLeft: -8 }}>
            <Action
              label={gt({ context: "verb, deletes a draft" })`Discard`}
              onPress={() => tet.setTaskAnswer("", undefined, draftKey)}
            />
          </View>
        </View>
      ) : null}
      {stage === "answered" ? <HandOver task={task} /> : null}
    </View>
  );
}

/** What the person has to answer or try, set apart from what surrounds it. */
function TaskQuestion({ task }: { task: BoardTask }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const around = (text: string) =>
    text ? (
      <Text selectable style={{ color: colors.muted, fontSize: 15, lineHeight: 21 }}>
        {text}
      </Text>
    ) : null;
  if (stageOf(task) === "accept")
    return (
      <View style={{ gap: 8 }}>
        {around(task.text ?? "")}
        {task.next ? (
          <>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: "600" }}>
              {gt({ context: "heading above what to try in a finished task" })`Try this`}
            </Text>
            <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>
              {task.next}
            </Text>
          </>
        ) : null}
      </View>
    );
  const { before, question, after } = questionOf(task);
  return (
    <View style={{ gap: 8 }}>
      {around(before)}
      {question ? (
        <Text
          selectable
          style={{ color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: "600" }}
        >
          {question}
        </Text>
      ) : null}
      {around(after)}
    </View>
  );
}

/** Nothing wakes the agent that worked on the task, so the next step is right here. */
function HandOver({ task: { project, ref, uid, title, together } }: { task: BoardTask }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const open = useOpenFromPage();
  const leaveSheet = use(LeaveSheetContext);
  const catalog = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().catalog);
  const { findSpace, owningSpaceOf } = useThreadSpaces();
  const owningSpace = findSpace(owningSpaceOf(project));
  const canCare =
    catalog?.caretaker === true &&
    owningSpace !== undefined &&
    // The caretaker takes nothing up in an archived Space, so the person hands the task over.
    !owningSpace.archived &&
    !owningSpace.kataProject;
  const { state: caretaker } = useCaretaker(owningSpace?.id, canCare);
  const start = () => {
    // One draft for each task, so coming back to it does not leave another behind.
    const draftId = projectlessDraftKey(`task-${uid}`);
    if (!getComposerDraftSnapshot(draftId).text.trim()) {
      const task = `${findSpace(project)?.kataProject ?? project}#${ref}: ${title}`;
      setComposerDraftText(draftId, gt`Take on the task ${{ task }}`);
      const spaceId = owningSpaceOf(project);
      const projectEntry = findSpace(project);
      updateComposerDraftSettings(draftId, {
        spaceId: spaceId === "personal" ? undefined : spaceId,
        spaceProjectId:
          catalog?.projectsVersion === 1 && projectEntry?.parentId ? projectEntry.id : undefined,
      });
    }
    leaveSheet?.();
    open({ name: "Thread", params: { draft: { projectless: true, draftId } } });
  };
  const active = caretaker && caretaker.mode !== "off";
  if (active && together === undefined) {
    return (
      <Text style={{ color: colors.muted, lineHeight: 20 }}>
        {gt`The caretaker takes this up in a moment.`}
      </Text>
    );
  }
  return (
    <View style={{ gap: 8, alignItems: "flex-start" }}>
      <Text style={{ color: colors.muted, lineHeight: 20 }}>
        {active
          ? gt`Your answer is on the task. Go on in the conversation that asked, or hand it to an agent.`
          : gt`An agent takes this up when you hand it over.`}
      </Text>
      <Button tone="primary" label={gt`Hand to an agent`} onPress={start} />
    </View>
  );
}

function TaskAnswer({
  task,
  accepts,
  unconfirmed,
  onProblem,
  onAnswered,
  queue,
}: {
  task: BoardTask;
  accepts: boolean;
  unconfirmed: boolean;
  onProblem: (problem: AnswerProblem | null) => void;
  onAnswered: ((task: BoardTask) => void) | undefined;
  queue: AnswerQueue | undefined;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { project, ref, asked } = task;
  // Saved with Tet's drafts, so the text outlives a lost connection and a restart.
  const draftKey = answerDraftKey(project, ref);
  const draft = useSyncExternalStore(tet.subscribeDrafts, () => tet.getDraft(draftKey));
  const { text } = draft;
  const written = text.trim() !== "";
  // Another question can replace this one under the person's finger.
  const outdated = written && draft.asked !== undefined && draft.asked !== asked;
  const [sending, setSending] = useState<"accept" | "answer" | null>(null);
  const trust = useTrustAnswer();
  const { owningSpaceOf } = useThreadSpaces();
  const { outgoing, answered } = useQueueAnswers();
  // Outside the queue: it can be taken back for a moment, then it goes out.
  const answeredHere = !queue && answered.has(taskKey(task));
  const canUndo = answeredHere && outgoing?.answer.id === taskKey(task);
  const tap = useSettledTap();
  const give = (given: GivenAnswer) => {
    if (sending || answeredHere) return;
    if (queue) return queue.onGive(given);
    void (async () => {
      setSending(given.accepted ? "accept" : "answer");
      onProblem(null);
      const { task: now, problem } = await sendTaskAnswer(task, given);
      setSending(null);
      if (problem) onProblem(problem);
      else if (now) onAnswered?.(now);
    })();
  };
  const handOver = () => {
    const given = { accepted: false, text: withNote(trust.text, text), involve: "trust" } as const;
    if (sending || answeredHere) return;
    if (queue) return queue.onGive(given);
    onProblem(null);
    // Shared with the queue, so leaving the task neither loses the answer nor the way to take it back.
    giveAnswer({
      answer: {
        id: taskKey(task),
        item: taskItem(task),
        spaceId: owningSpaceOf(project),
        title: task.title,
        text: given.text,
      },
      send: async () => {
        const { task: now, problem } = await sendTaskAnswer(task, given);
        if (now && !problem) onAnswered?.(now);
        return problem;
      },
      onFailed: onProblem,
    });
  };
  const agree: Choice = {
    label: gt`I agree with the recommendation`,
    value: gt({
      context: "sent to an agent as the person's answer",
    })`I agree with your recommendation.`,
    recommended: false,
  };
  const offered = taskChoices(task);
  const choices = accepts ? [] : offered.length ? offered : [agree];
  const choose = ({ value }: Choice) =>
    tap(() => give({ accepted: false, text: withNote(value, text) }));
  const [only] = choices;
  const blocked = sending !== null || answeredHere || outdated;
  const label = accepts
    ? gt`Something to fix? Describe it…`
    : gt`Add a note or answer in your own words…`;
  return (
    <View style={{ gap: 10 }}>
      {accepts ? (
        <Button
          tone="primary"
          icon="checkmark"
          label={gt({ context: "verb, the person accepts a finished task" })`Accept`}
          // What still has to change speaks against accepting.
          {...(written ? { accessibilityHint: gt`Clear your comments to accept.` } : {})}
          loading={sending === "accept"}
          disabled={sending !== null || answeredHere || written}
          onPress={() => tap(() => give({ accepted: true, text: "" }))}
        />
      ) : choices.length > 1 ? (
        <ChoiceList choices={choices} disabled={blocked} onChoose={choose} />
      ) : only ? (
        <View style={{ gap: 6 }}>
          <Button
            tone="primary"
            icon="checkmark"
            label={only.label}
            disabled={blocked}
            onPress={() => choose(only)}
          />
          {only.hint ? (
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{only.hint}</Text>
          ) : null}
        </View>
      ) : null}
      {accepts ? null : (
        <Button
          tone="outline"
          label={trust.label}
          loading={answeredHere && !canUndo}
          disabled={blocked}
          onPress={() => tap(handOver)}
        />
      )}
      <AnswerField
        label={label}
        value={text}
        editable={sending === null && !answeredHere}
        onChange={(value) => tet.setTaskAnswer(value, text ? draft.asked : asked, draftKey)}
      />
      {outdated ? (
        <View style={{ alignItems: "flex-start" }}>
          <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
            {gt`The question changed after you wrote this.`}
          </Text>
          <View style={{ marginLeft: -8 }}>
            <Action
              label={gt`Use my text for the new question`}
              onPress={() => tet.setTaskAnswer(text, asked, draftKey)}
            />
          </View>
        </View>
      ) : null}
      {unconfirmed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {written
            ? gt`Could not confirm that your answer was saved. Your text is still here, so you can try again.`
            : gt`Could not confirm that your answer was saved. Try again.`}
        </Text>
      ) : null}
      <AnswerFooter
        onLater={queue?.onLater}
        sent={
          canUndo ? <SentAnswer text={outgoing.answer.text} onUndo={undoAnswer} /> : queue?.sent
        }
      >
        {written ? (
          <Button
            tone="primary"
            label={
              accepts
                ? gt({ context: "verb, returns a finished task for changes" })`Send back`
                : gt({ context: "verb, sends a message" })`Send`
            }
            loading={sending === "answer"}
            disabled={blocked}
            onPress={() => tap(() => give({ accepted: false, text: text.trim() }))}
          />
        ) : null}
      </AnswerFooter>
    </View>
  );
}
