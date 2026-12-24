import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Text, TextInput, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { useLandscapeColors } from "./Landscape";
import type { landscapePalette } from "./landscapePalette";
import { stageOf, type BoardTask, type TaskStage } from "./taskBoard";
import { styles } from "./TetControls";
import { isTetConflict, nostrekaTetClient as tet } from "./tetClient";
import { rememberTasks } from "./useTaskBoard";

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

/** What is true now and what comes next, with the person's answer when the task waits for one. */
export function TaskState({
  task,
  onAnswered,
  onUnsure,
}: {
  task: BoardTask;
  onAnswered?: () => void;
  /** An answer got lost, and the home may have taken it. */
  onUnsure?: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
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
              onAnswered={onAnswered}
              onUnsure={onUnsure}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function TaskAnswer({
  task: { project, ref },
  accepts,
  onAnswered,
  onUnsure,
}: {
  task: BoardTask;
  accepts: boolean;
  onAnswered: (() => void) | undefined;
  onUnsure: (() => void) | undefined;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  // Saved with Tet's drafts, so the text outlives a lost connection and a restart.
  const draftKey = `task/${JSON.stringify([project, ref])}`;
  const text = useSyncExternalStore(tet.subscribeDrafts, () => tet.getDraft(draftKey).text);
  const [declining, setDeclining] = useState(accepts && text !== "");
  const [sending, setSending] = useState<"accept" | "answer" | null>(null);
  const [failed, setFailed] = useState<"conflict" | "unsent" | null>(null);
  const writes = !accepts || declining;
  const send = async (action: "accept" | "answer") => {
    if (sending) return;
    setSending(action);
    setFailed(null);
    const params = { project, ref, action, ...(action === "answer" ? { text: text.trim() } : {}) };
    const task = await tet
      .call<BoardTask>("answerTask", project, params)
      .catch((error: unknown) => (isTetConflict(error) ? "conflict" : "unsent"));
    setSending(null);
    if (typeof task === "string") {
      setFailed(task);
      onUnsure?.();
      return;
    }
    rememberTasks([task]);
    tet.setText("", draftKey);
    onAnswered?.();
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
      {failed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {failed === "conflict"
            ? gt`The task was closed in the meantime or still has open subtasks.`
            : writes
              ? gt`Could not send your answer. Your text is still here, so you can try again.`
              : gt`Could not send your answer. Try again.`}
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
                  setFailed(null);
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
                setFailed(null);
                setDeclining(true);
              }}
            />
          </>
        )}
      </View>
    </View>
  );
}
