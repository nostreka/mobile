import { useAtomValue } from "@effect/atom-react";
import {
  normalizeSelectedOptionValues,
  type PendingUserInputAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  questionAnswerModel,
  seedUserInputDraftAnswers,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Text, View } from "react-native";
import { Button } from "../components/ui/Button";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
} from "../state/question-attachments";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import {
  clearComposerDraft,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  questionAttachmentDraftsAtom,
  setQuestionAnswers,
} from "../state/use-composer-drafts";
import {
  collectAnsweredRequestDrafts,
  type QuestionDraft,
} from "../state/use-selected-thread-requests";
import { useLandscapeColors } from "./Landscape";
import { ThreadPageRequests } from "./PageRequests";
import {
  AnswerField,
  AnswerFooter,
  ChoiceList,
  useSettledTap,
  useTrustAnswer,
} from "./QuickAnswer";
import type { TimelineRow } from "./shell";
import { hasRequest, isAnswerable, LINE_LENGTH, plainLine } from "./spaceActivity";
import { answersOf, questionChoices, takesWords, withNote, type Choice } from "./spaceQueue";
import { useThreadPeek } from "./SpaceThread";
import { MoreRow, Muted } from "./SpaceLists";
import { TetMarkdown } from "./TetMarkdown";
import type { ThreadRowContext } from "./ThreadRow";
import { useThreadAccess } from "./useReading";
import type { AnswerProblem } from "./useTaskBoard";

export interface ThreadAnswer {
  readonly requestId: string;
  /** What to show of the answer. */
  readonly text: string;
  readonly send: () => Promise<AnswerProblem | undefined>;
}
interface Footer {
  readonly onLater: (() => void) | undefined;
  /** The answer that went out last. */
  readonly sent: ReactNode;
}

/** What a thread asks, with the answers to it. What cannot be answered here opens from here. */
export function ThreadQuestion({
  row,
  context,
  visible,
  answered,
  failed,
  isPrivate,
  onOpen,
  onGive,
  ...footer
}: Footer & {
  row: TimelineRow;
  context: ThreadRowContext;
  visible: boolean;
  /** Requests that were answered here and that the computer may still list. */
  answered: ReadonlySet<string>;
  /** Whether the last answer to this thread did not get through. */
  failed: boolean;
  isPrivate: ComponentProps<typeof ThreadPageRequests>["isPrivate"];
  onOpen: (thread: EnvironmentThreadShell) => void;
  onGive: (answer: ThreadAnswer) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [whole, setWhole] = useState(false);
  const { thread } = row;
  const { environmentId, id: threadId } = thread;
  const { peek, loading } = useThreadPeek({ row, context, visible });
  const { canOperate } = useThreadAccess(environmentId);
  // Files that the person added to an answer in the thread can only go out from there.
  const hasFiles = Object.values(
    useAtomValue(
      questionAttachmentDraftsAtom(questionAttachmentDraftPrefix(environmentId, threadId)),
    ),
  ).some((draft) => draft.attachments.length > 0);
  // Read for an earlier request, it would offer answers to a question that is gone.
  const requests =
    peek && hasRequest(peek, thread.source.pendingRuntimeRequest?.id)
      ? peek.requests.filter(
          (request) => request.kind !== "question" || !answered.has(request.question.requestId),
        )
      : [];
  const isPage = (item: (typeof requests)[number]) =>
    item.kind === "question" && item.question.page !== undefined;
  // A page has its own place below, so the first of the others comes here.
  const request = requests.find((item) => !isPage(item));
  const question = request?.kind === "question" ? request.question : undefined;
  const about =
    request?.kind === "approval"
      ? (request.approval.detail ?? request.approval.reason)?.slice(0, 600)
      : question?.questions.map((entry) => entry.question).join("\n\n");
  const answers = question && canOperate && !hasFiles && isAnswerable(question);
  const message = peek?.message ?? "";
  const said = plainLine(message);
  const cut = said.length > LINE_LENGTH;
  return (
    <View style={{ gap: 12 }}>
      {whole ? (
        <TetMarkdown text={message} />
      ) : said ? (
        <Text selectable style={{ color: colors.muted, fontSize: 15, lineHeight: 21 }}>
          {cut ? `${said.slice(0, LINE_LENGTH)}…` : said}
        </Text>
      ) : null}
      {cut ? (
        <View style={{ marginHorizontal: -16, marginVertical: -12 }}>
          <MoreRow label={gt`Whole message`} expanded={whole} onPress={() => setWhole(!whole)} />
        </View>
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {gt`Could not send your answer. Try again.`}
        </Text>
      ) : null}
      {answers ? (
        <Answers
          key={question.requestId}
          thread={thread}
          request={question}
          onGive={onGive}
          {...footer}
        />
      ) : (
        <>
          {about ? <QuestionText>{about}</QuestionText> : null}
          {loading ? <Muted>{gt`Loading…`}</Muted> : null}
          <ThreadPageRequests
            flush
            thread={thread}
            hasOwn={thread.pendingUserInputUserOnly || requests.some(isPage)}
            isPrivate={isPrivate}
          />
          <Button tone="outline" label={gt`Open thread`} onPress={() => onOpen(thread)} />
          <AnswerFooter {...footer} />
        </>
      )}
    </View>
  );
}

const showPreview = (markdown: string) => <TetMarkdown text={markdown} />;

function QuestionText({ children }: { children: string }) {
  const colors = useLandscapeColors();
  return (
    <Text
      selectable
      style={{ color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: "600" }}
    >
      {children.replace(/\*\*|`/g, "")}
    </Text>
  );
}

function Answers({
  thread,
  request,
  onGive,
  onLater,
  sent,
}: Footer & {
  thread: EnvironmentThreadShell;
  request: ThreadPendingUserInput;
  onGive: (answer: ThreadAnswer) => void;
}) {
  const gt = useGT();
  const trust = useTrustAnswer();
  const respond = useAtomCommand(
    threadEnvironment.respondToUserInput,
    "thread user input response",
  );
  const tap = useSettledTap();
  const { environmentId, id: threadId } = thread;
  const { questions, requestId } = request;
  // The draft of the thread itself, so an answer can be begun here and finished there.
  const draftKey = questionAttachmentDraftKey(environmentId, threadId, requestId, "");
  const drafts = useAtomValue(composerDraftsAtom)[draftKey]?.questionAnswers ?? {};
  const seeded: Record<string, QuestionDraft> = seedUserInputDraftAnswers(questions, drafts);
  const write = (id: string, change: QuestionDraft) => {
    const before = getComposerDraftSnapshot(draftKey).questionAnswers ?? {};
    setQuestionAnswers(draftKey, { ...before, [id]: { ...before[id], ...change } });
  };
  const give = (answers: Record<string, PendingUserInputAnswer>, text: string) =>
    onGive({
      requestId,
      text,
      send: async () => {
        const pick =
          appAtomRegistry.get(composerDraftsAtom)[scopedThreadKey(environmentId, threadId)]
            ?.modelSelection;
        const result = await respond({
          environmentId,
          input: {
            threadId,
            requestId,
            answers,
            ...questionAnswerModel(request, thread.modelSelection, pick),
          },
        });
        if (result._tag !== "Success") return { kind: "unconfirmed", asked: requestId };
        clearComposerDraft(draftKey);
        collectAnsweredRequestDrafts(environmentId, threadId, requestId);
        return undefined;
      },
    });
  const [only] = questions;
  // One tap answers a request that asks for one choice. Anything else is put together first.
  const direct = questions.length === 1 && !only?.multiSelect;
  const labelsOf = (question: ThreadUserInputQuestion, draft: QuestionDraft | undefined) => {
    const selected = normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
    return questionChoices(question).flatMap(({ label, value }) =>
      selected.includes(value) ? [label] : [],
    );
  };
  const choose = (question: ThreadUserInputQuestion, { value }: Choice) => {
    const draft = drafts[question.id];
    if (direct) {
      const chosen = { ...draft, selectedOptionValues: [value] };
      const answers = answersOf(questions, { [question.id]: chosen });
      if (!answers) return;
      const [label = value] = labelsOf(question, chosen);
      tap(() =>
        give(answers, withNote(label, takesWords(question) ? (draft?.customAnswer ?? "") : "")),
      );
      return;
    }
    const selected = normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
    write(question.id, {
      selectedOptionValues: !question.multiSelect
        ? [value]
        : selected.includes(value)
          ? selected.filter((one) => one !== value)
          : [...selected, value],
    });
  };
  // An option marked in the thread shows only where options are marked here too.
  const written = direct
    ? Object.fromEntries(
        questions.map(({ id }) => [id, { customAnswer: seeded[id]?.customAnswer ?? "" }]),
      )
    : seeded;
  const begun = questions.some(
    (question) =>
      written[question.id]?.customAnswer?.trim() || labelsOf(question, written[question.id]).length,
  );
  const answers = begun ? answersOf(questions, written) : null;
  // Only words can hand a question over. An option is never chosen for the person.
  const handOver = questions.every(takesWords) ? (
    <Button
      tone="outline"
      label={trust.label}
      onPress={() =>
        tap(() => {
          const words = questions.map(({ id }) =>
            withNote(trust.text, seeded[id]?.customAnswer ?? ""),
          );
          const answers = answersOf(
            questions,
            Object.fromEntries(
              questions.map(({ id }, index) => [id, { customAnswer: words[index] }]),
            ),
          );
          if (answers) give(answers, words.join("\n"));
        })
      }
    />
  ) : null;
  return (
    <View style={{ gap: 12 }}>
      {questions.map((question) => {
        const choices = questionChoices(question);
        const draft = drafts[question.id];
        return (
          <View key={question.id} style={{ gap: 10 }}>
            <QuestionText>{question.question}</QuestionText>
            {choices.length ? (
              <ChoiceList
                choices={choices}
                multiple={question.multiSelect === true}
                {...(direct
                  ? {}
                  : {
                      selected: new Set(
                        normalizeSelectedOptionValues(question, draft?.selectedOptionValues),
                      ),
                    })}
                preview={showPreview}
                onChoose={(choice) => choose(question, choice)}
              />
            ) : null}
            {direct ? handOver : null}
            {takesWords(question) ? (
              <AnswerField
                label={
                  choices.length
                    ? gt`Add a note or answer in your own words…`
                    : gt`Write your own answer…`
                }
                value={seeded[question.id]?.customAnswer ?? ""}
                onChange={(customAnswer) => write(question.id, { customAnswer })}
              />
            ) : null}
          </View>
        );
      })}
      {direct ? null : handOver}
      <AnswerFooter onLater={onLater} sent={sent}>
        {begun ? (
          <Button
            tone="primary"
            label={gt({ context: "verb, sends a message" })`Send`}
            disabled={!answers}
            onPress={() =>
              tap(() => {
                if (!answers) return;
                const text = questions.map((question) =>
                  withNote(
                    labelsOf(question, written[question.id]).join(", "),
                    written[question.id]?.customAnswer ?? "",
                  ),
                );
                give(answers, text.filter(Boolean).join("\n"));
              })
            }
          />
        ) : null}
      </AnswerFooter>
    </View>
  );
}
