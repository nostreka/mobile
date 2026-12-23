import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";
import { T, useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { TetMarkdown } from "./TetMarkdown";
import { useLandscapeColors } from "./Landscape";
import { nostrekaTetClient as tet, type TetContactQuestion } from "./tetClient";

export function Action({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={styles.action}
    >
      <Text
        style={{
          color: disabled ? colors.muted : colors.accent,
          fontWeight: "600",
          opacity: disabled ? 0.6 : 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

type Question = Omit<PendingUserInputQuestion, "options"> & {
  options: ReadonlyArray<
    PendingUserInputQuestion["options"][number] & { description?: string; preview?: string }
  >;
  question?: string;
  header?: string;
};
export function isQuestion(value: unknown): value is Question {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "options" in value &&
    Array.isArray(value.options)
  );
}

export function useQuestionDraft(request: TetContactQuestion, key = "personal") {
  const questions = request.questions.filter(isQuestion);
  const draft = useSyncExternalStore(tet.subscribeDrafts, () => tet.getDraft(key));
  const fields: Record<string, PendingUserInputDraftAnswer> =
    draft.answers.get(request.id) ??
    Object.fromEntries(questions.map((q) => [q.id, { customAnswer: q.initialAnswer ?? "" }]));
  const setFields = (next: typeof fields) => tet.setAnswer(request.id, next, key);
  const answers =
    questions.length && questions.length === request.questions.length
      ? buildPendingUserInputAnswers(questions, fields)
      : null;
  return { fields, setFields, answers, questions };
}

export function focusNotificationHeading(heading: React.ComponentRef<typeof Text> | null) {
  if (!heading) return;
  const frame = requestAnimationFrame(() =>
    AccessibilityInfo.sendAccessibilityEvent(heading, "focus"),
  );
  return () => cancelAnimationFrame(frame);
}

export function QuestionFields({
  request,
  focused,
  fields,
  setFields,
  disabled,
}: {
  request: TetContactQuestion;
  focused?: boolean;
  disabled: boolean;
} & Pick<ReturnType<typeof useQuestionDraft>, "fields" | "setFields">) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const questions = request.questions.filter(isQuestion);
  return (
    <>
      <Text
        ref={focused ? focusNotificationHeading : undefined}
        style={{ color: colors.text, fontWeight: "600" }}
      >
        {request.prompt}
      </Text>
      {questions.map((q) => (
        <View key={q.id} style={{ gap: 6 }}>
          {q.question && q.question !== request.prompt ? (
            <Text style={{ color: colors.text }}>{q.question}</Text>
          ) : null}
          {q.multiSelect ? (
            <Text style={{ color: colors.muted }}>
              <T>Select all that apply</T>
            </Text>
          ) : null}
          {q.options.map((option) => {
            const value = option.value ?? option.label;
            const selected = fields[q.id]?.selectedOptionValues?.includes(value);
            return (
              <Pressable
                key={value}
                accessibilityRole={q.multiSelect ? "checkbox" : "radio"}
                accessibilityState={{ checked: !!selected, disabled }}
                disabled={disabled}
                onPress={() =>
                  setFields({
                    ...fields,
                    [q.id]: togglePendingUserInputOptionSelection(q, fields[q.id], value),
                  })
                }
                style={{
                  minHeight: 44,
                  justifyContent: "center",
                  paddingVertical: 10,
                  paddingHorizontal: 14,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: selected ? colors.accent : colors.rim,
                  backgroundColor: selected ? colors.surface : undefined,
                }}
              >
                <Text style={{ color: selected ? colors.accent : colors.text }}>
                  {option.label}
                </Text>
                {option.description && option.description !== option.label ? (
                  <Text style={{ color: colors.muted, marginTop: 4 }}>{option.description}</Text>
                ) : null}
                {option.preview ? (
                  <View pointerEvents="none" style={{ marginTop: 6 }}>
                    <TetMarkdown text={option.preview} />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
          {q.allowCustomAnswer === false ? null : (
            <TextInput
              multiline
              accessibilityLabel={q.question || q.header || request.prompt}
              editable={!disabled}
              value={fields[q.id]?.customAnswer}
              placeholder={gt`Your answer`}
              placeholderTextColor={colors.muted}
              style={[styles.input, { backgroundColor: colors.paper, color: colors.text }]}
              onChangeText={(value) =>
                setFields({
                  ...fields,
                  [q.id]: setPendingUserInputCustomAnswer(q, fields[q.id], value),
                })
              }
            />
          )}
        </View>
      ))}
    </>
  );
}

export const styles = StyleSheet.create({
  message: { gap: 5, marginBottom: 10 },
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  action: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  input: {
    minHeight: 46,
    maxHeight: 124,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    borderRadius: 20,
  },
  card: { padding: 14, marginHorizontal: 12, borderRadius: 18, gap: 8 },
});
