import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { use, useState, useSyncExternalStore } from "react";
import { Text, TextInput, View } from "react-native";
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
import { boardTaskOf, isClosed, stageOf, type BoardTask, type TaskStage } from "./taskBoard";
import { styles } from "./TetControls";
import { isTetConflict, nostrekaTetClient as tet } from "./tetClient";
import { useOpenFromPage } from "./useOpenFromPage";
import { LeaveSheetContext } from "./useOpenTetLink";
import { useThreadSpaces } from "./useReading";
import {
  answerDraftKey,
  hasAnswer,
  inOrder,
  readTask,
  rememberTasks,
  useCaretaker,
} from "./useTaskBoard";

type Tone = {
  [K in keyof ReturnType<typeof landscapePalette>]: ReturnType<
    typeof landscapePalette
  >[K] extends string
    ? K
    : never;
}[keyof ReturnType<typeof landscapePalette>];

export const STAGES: Record<TaskStage, { label: string | Msg; icon: AppSymbolName; tone: Tone }> = {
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

export function StageMark({ task, size = 13 }: { task: BoardTask; size?: number }) {
  const m = useMessages();
  const colors = useLandscapeColors();
  const { label, icon, tone } = STAGES[stageOf(task)];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}>
      <SymbolView name={icon} size={size} tintColor={colors[tone]} />
      <Text style={{ color: colors[tone], fontSize: size, fontWeight: "600", flexShrink: 1 }}>
        {m(label)}
      </Text>
    </View>
  );
}

/** Why the home did not take an answer. */
type Conflict = "changed" | "subtasks";

/** What is true now and what comes next, with the person's answer when the task waits for one. */
export function TaskState({
  task,
  onAnswered,
}: {
  task: BoardTask;
  onAnswered?: (task: BoardTask) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  // Kept here, because the form leaves when the task turns out to be in another stage.
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const draftKey = answerDraftKey(task.project, task.ref);
  const draft = useSyncExternalStore(tet.subscribeDrafts, () => tet.getDraft(draftKey).text);
  const stage = stageOf(task);
  const asks = stage === "decide" || stage === "accept";
  const nextLabel =
    stage === "decide"
      ? null
      : stage === "accept"
        ? gt({ context: "heading above what to try in a finished task" })`Try this`
        : gt`Next step`;
  return (
    <View style={{ gap: 10 }}>
      {conflict ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {conflict === "subtasks"
            ? gt`The task still has open subtasks.`
            : gt`The task changed in the meantime. This is how it stands now.`}
        </Text>
      ) : null}
      {task.text ? (
        <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
          {task.text}
        </Text>
      ) : null}
      {task.next || asks ? (
        <View
          style={{
            gap: 8,
            padding: 14,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: asks ? colors[STAGES[stage].tone] : colors.rim,
            backgroundColor: colors.quiet,
          }}
        >
          {nextLabel && task.next ? (
            <Text style={{ color: colors.muted, fontSize: 13, fontWeight: "600" }}>
              {nextLabel}
            </Text>
          ) : null}
          {task.next ? (
            <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
              {task.next}
            </Text>
          ) : null}
          {asks ? (
            <TaskAnswer
              key={stage}
              task={task}
              accepts={stage === "accept"}
              onConflict={setConflict}
              onAnswered={onAnswered}
            />
          ) : null}
        </View>
      ) : null}
      {conflict && !asks && draft ? (
        <View style={{ gap: 4 }}>
          <Text style={{ color: colors.muted, fontSize: 13, fontWeight: "600" }}>
            {gt`Your answer`}
          </Text>
          <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
            {draft}
          </Text>
        </View>
      ) : null}
      {stage === "answered" ? <HandOver task={task} /> : null}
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
      updateComposerDraftSettings(draftId, {
        spaceId: spaceId === "personal" ? undefined : spaceId,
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
  task: { project, ref, asked },
  accepts,
  onConflict,
  onAnswered,
}: {
  task: BoardTask;
  accepts: boolean;
  onConflict: (conflict: Conflict | null) => void;
  onAnswered: ((task: BoardTask) => void) | undefined;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  // Saved with Tet's drafts, so the text outlives a lost connection and a restart.
  const draftKey = answerDraftKey(project, ref);
  const text = useSyncExternalStore(tet.subscribeDrafts, () => tet.getDraft(draftKey).text);
  const [declining, setDeclining] = useState(accepts && text !== "");
  const [sending, setSending] = useState<"accept" | "answer" | null>(null);
  // The question whose answer got no reply. Trying again must not give the words to a newer one.
  const [lost, setLost] = useState<{ asked: string | undefined } | null>(null);
  const unconfirmed = lost !== null && lost.asked === asked;
  const writes = !accepts || declining;
  const send = async (action: "accept" | "answer") => {
    if (sending) return;
    setSending(action);
    setLost(null);
    onConflict(null);
    const params = {
      project,
      ref,
      action,
      asked,
      ...(action === "answer" ? { text: text.trim() } : {}),
    };
    const answer = await inOrder(() => tet.call<BoardTask>("answerTask", project, params)).catch(
      (error: unknown) => (isTetConflict(error) ? "conflict" : "unconfirmed"),
    );
    setSending(null);
    if (typeof answer !== "string") {
      rememberTasks([answer]);
      // Written on while it was on its way, the text is a new one.
      if (tet.getDraft(draftKey).text === text) tet.setText("", draftKey);
      onAnswered?.(answer);
      return;
    }
    if (answer === "conflict") onConflict("changed");
    else setLost({ asked });
    // The home may have taken an answer whose reply got lost, or another device changed the task.
    const detail = await readTask(project, ref).catch(() => null);
    const task = boardTaskOf(detail, project, ref);
    if (!task) return;
    rememberTasks([task]);
    if (answer === "conflict") {
      if (action === "accept" && task.asked === asked && task.children?.open)
        onConflict("subtasks");
      return;
    }
    if (action === "accept" ? isClosed(task) : hasAnswer(task, text)) onAnswered?.(task);
    else if (task.asked !== asked) {
      setLost(null);
      onConflict("changed");
    }
  };
  const label = accepts ? gt`What still needs to change?` : gt`Your answer`;
  return (
    <View style={{ gap: 10 }}>
      {writes ? (
        <TextInput
          accessibilityLabel={label}
          placeholder={label}
          placeholderTextColor={colors.muted}
          multiline
          // The home refuses a longer answer.
          maxLength={10_000}
          autoFocus={declining}
          editable={sending === null}
          value={text}
          onChangeText={(value) => tet.setText(value, draftKey)}
          style={[
            styles.input,
            {
              minHeight: 76,
              maxHeight: 200,
              borderRadius: 14,
              textAlignVertical: "top",
              color: colors.text,
              backgroundColor: colors.paper,
              borderWidth: 1,
              borderColor: colors.rim,
            },
          ]}
        />
      ) : null}
      {unconfirmed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {writes
            ? gt`Could not confirm that your answer was saved. Your text is still here, so you can try again.`
            : gt`Could not confirm that your answer was saved. Try again.`}
        </Text>
      ) : null}
      <View style={styles.buttons}>
        {writes ? (
          <>
            <Button
              tone="primary"
              label={accepts ? gt({ context: "verb, sends a message" })`Send` : gt`Save decision`}
              loading={sending === "answer"}
              disabled={sending !== null || !text.trim()}
              onPress={() => void send("answer")}
            />
            {accepts ? (
              <Button
                tone="text"
                label={gt`Cancel`}
                disabled={sending !== null}
                onPress={() => {
                  setDeclining(false);
                  setLost(null);
                }}
              />
            ) : null}
          </>
        ) : (
          <>
            <Button
              tone="primary"
              label={gt({ context: "verb, the person accepts a finished task" })`Accept`}
              loading={sending === "accept"}
              disabled={sending !== null}
              onPress={() => void send("accept")}
            />
            <Button
              tone="outline"
              label={gt({ context: "the person does not accept a finished task yet" })`Not yet`}
              disabled={sending !== null}
              onPress={() => {
                setLost(null);
                setDeclining(true);
              }}
            />
          </>
        )}
      </View>
    </View>
  );
}
