import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  normalizeSelectedOptionValues,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputAnswer,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { useLandscapeColors } from "./Landscape";
import { needOf, pageNeedLabel } from "./pageNeed";
import { askedInThread, lostItsPage } from "./remotePages.mjs";
import { useReturnedPage } from "./remotePagesStore";
import { TakeOverPage } from "./TakeOverPage";
import { Action, focusNotificationHeading, styles } from "./TetControls";
import { TetMarkdown } from "./TetMarkdown";
import {
  nostrekaTetClient as tet,
  type AnswerFields,
  type TetContactQuestion,
  type TetThreadRef,
} from "./tetClient";

const AUTO_ADVANCE_MS = 200;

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

/** Lives in the card, so the current question survives hiding the form. */
export function useQuestionDraft(request: TetContactQuestion, key = "personal") {
  const questions = request.questions.filter(isQuestion);
  const draft = useSyncExternalStore(tet.subscribeDrafts, () => tet.getDraft(key));
  const [index, setIndex] = useState(0);
  const fields: AnswerFields =
    draft.answers.get(request.id) ??
    Object.fromEntries(
      questions.map((q) => [
        q.id,
        { customAnswer: q.allowCustomAnswer === false ? "" : (q.initialAnswer ?? "") },
      ]),
    );
  const setFields = (next: AnswerFields) => tet.setAnswer(request.id, next, key);
  const build = (from: AnswerFields) =>
    questions.length && questions.length === request.questions.length
      ? buildPendingUserInputAnswers(questions, from)
      : null;
  return { key, questions, fields, setFields, build, answers: build(fields), index, setIndex };
}

function OptionMark({ selected, multiple }: { selected: boolean; multiple: boolean }) {
  const colors = useLandscapeColors();
  return (
    <View
      style={{
        width: 18,
        height: 18,
        marginTop: 1,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderRadius: multiple ? 4 : 9,
        borderColor: selected ? colors.accent : colors.muted,
        backgroundColor: selected ? colors.accent : colors.paper,
      }}
    >
      {!selected ? null : multiple ? (
        <SymbolView name="checkmark" size={11} tintColor={colors.paper} weight="bold" />
      ) : (
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.paper }} />
      )}
    </View>
  );
}

/** One question at a time. A single choice moves on by itself, as on the desktop. */
export function QuestionForm({
  request,
  draft,
  focused,
  disabled,
  ready,
  sendLabel,
  onSend,
  children,
  thread,
}: {
  request: TetContactQuestion;
  /** The thread that asked, whose page a request can be about. */
  thread?: TetThreadRef | undefined;
  draft: ReturnType<typeof useQuestionDraft>;
  focused?: boolean;
  disabled: boolean;
  /** Whether the answers to all questions can be sent. */
  ready: boolean;
  sendLabel: string;
  onSend: (answers: Record<string, PendingUserInputAnswer>) => void;
  /** Actions beside the button that sends. */
  children?: ReactNode;
}) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const m = useMessages();
  // Handing the page back answers the question. Only an old Browser leaves that to the person.
  const confirms = useReturnedPage(request.id) === "confirm";
  const { key, questions, fields, setFields, build, index, setIndex } = draft;
  const q = questions[index];
  const count = questions.length;
  const last = index === count - 1;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the pending timer once the form closes or can no longer send
  useEffect(() => {
    if (!disabled) return () => clearTimeout(timer.current);
  }, [disabled]);
  const { page } = request;
  const heading = page
    ? pageNeedLabel(needOf(page), m)
    : !q?.header
      ? request.prompt
      : q.header === "Question"
        ? gt`Question`
        : q.header;
  const title = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      {index > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Previous question`}
          disabled={disabled}
          onPress={() => {
            clearTimeout(timer.current);
            setIndex(index - 1);
          }}
          style={[styles.action, { marginStart: -14, marginVertical: -8 }]}
        >
          <SymbolView name="chevron.left" size={16} tintColor={colors.question} />
        </Pressable>
      ) : null}
      <Text
        ref={focused ? focusNotificationHeading : undefined}
        style={{ flex: 1, color: colors.question, fontWeight: "600" }}
      >
        {heading}
      </Text>
      {count > 1 ? (
        <Text style={{ color: colors.question, fontWeight: "500", fontVariant: ["tabular-nums"] }}>
          {`${index + 1}/${count}`}
        </Text>
      ) : null}
    </View>
  );
  if (!q) {
    return (
      <>
        {title}
        <View style={styles.buttons}>{children}</View>
      </>
    );
  }
  const field = fields[q.id] ?? {};
  const selected = normalizeSelectedOptionValues(q, field.selectedOptionValues).length;
  const minimum = q.multiSelect && (q.required || selected) ? (q.minSelections ?? 0) : 0;
  const custom = q.allowCustomAnswer !== false && !(minimum && q.required);
  const answered = selected >= minimum && buildPendingUserInputAnswers([q], fields) !== null;
  const advance = (from: AnswerFields) => {
    clearTimeout(timer.current);
    if (!last) return setIndex(index + 1);
    const answers = build(from);
    if (answers) onSend(answers);
  };
  const choose = (value: string) => {
    const next = togglePendingUserInputOptionSelection(q, field, value);
    if (next === field) return;
    const displaced = field.customAnswer || field.displaced;
    const chosen = next.selectedOptionValues
      ? { ...next, ...(displaced ? { displaced } : {}) }
      : { customAnswer: displaced ?? "" };
    setFields({ ...fields, [q.id]: chosen });
    if (q.multiSelect) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const latest = tet.getDraft(key).answers.get(request.id);
      if (latest?.[q.id] === chosen) advance(latest);
    }, AUTO_ADVANCE_MS);
  };
  const hint = !q.multiSelect
    ? null
    : minimum
      ? gt`Minimum selections · ${{ count: minimum }}`
      : custom
        ? gt`Select several options or write your own answer.`
        : gt`Select one or more options.`;
  return (
    <>
      {title}
      {q.question && q.question !== heading ? <TetMarkdown text={q.question} user /> : null}
      {hint ? <Text style={{ color: colors.muted, fontSize: 12 }}>{hint}</Text> : null}
      {page && thread ? (
        <TakeOverPage
          {...thread}
          // Tet's own question carries Seszat's ID, but not when it was made.
          asked={askedInThread(request.id, undefined, page, q.question ?? heading)}
        />
      ) : null}
      {q.options.length && (page ? confirms : !lostItsPage(request)) ? (
        <View>
          {q.options.map((option) => {
            const value = option.value ?? option.label;
            const checked = isPendingUserInputOptionSelected(q, field, value);
            return (
              <View key={value}>
                <Pressable
                  accessibilityRole={q.multiSelect ? "checkbox" : "radio"}
                  accessibilityState={{ checked, disabled }}
                  disabled={disabled}
                  onPress={() => choose(value)}
                  style={{
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 10,
                    minHeight: 44,
                    paddingVertical: 11,
                  }}
                >
                  <OptionMark selected={checked} multiple={q.multiSelect === true} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text
                      style={{
                        color: colors.text,
                        fontSize: 15,
                        lineHeight: 20,
                        fontWeight: "500",
                      }}
                    >
                      {option.label}
                    </Text>
                    {option.description && option.description !== option.label ? (
                      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
                        {option.description}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
                {option.preview ? (
                  <View style={{ paddingStart: 28, paddingBottom: 8 }}>
                    <TetMarkdown text={option.preview} />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
      {custom ? (
        <TextInput
          key={q.id}
          multiline
          accessibilityLabel={q.question || heading}
          editable={!disabled}
          value={field.customAnswer}
          placeholder={
            page
              ? gt`Or answer in words, for example why it can’t be done…`
              : gt`Write your own answer…`
          }
          placeholderTextColor={colors.muted}
          style={[styles.input, { backgroundColor: colors.paper, color: colors.text }]}
          onChangeText={(value) =>
            setFields({ ...fields, [q.id]: setPendingUserInputCustomAnswer(q, field, value) })
          }
        />
      ) : null}
      {custom && selected && field.displaced ? (
        <View style={{ alignItems: "flex-start", marginStart: -8 }}>
          <Action
            label={gt`Restore draft`}
            disabled={disabled}
            onPress={() =>
              setFields({ ...fields, [q.id]: { customAnswer: field.displaced ?? "" } })
            }
          />
        </View>
      ) : null}
      <View style={styles.buttons}>
        <Button
          tone={page ? "outline" : "primary"}
          label={last ? sendLabel : gt({ context: "goes to the next question" })`Next`}
          disabled={disabled || !answered || (last && !ready)}
          onPress={() => advance(fields)}
        />
        {children}
      </View>
    </>
  );
}
