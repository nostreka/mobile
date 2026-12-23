import { useAtomValue } from "@effect/atom-react";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  questionAnswerModel,
  type PendingThreadRequests,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";
import { questionAttachmentDraftPrefix } from "../state/question-attachments";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { composerDraftsAtom, questionAttachmentDraftsAtom } from "../state/use-composer-drafts";
import { collectAnsweredRequestDrafts } from "../state/use-selected-thread-requests";
import { useLandscapeColors } from "./Landscape";
import type { TimelineRow } from "./shell";
import { activityLine, firstLine, firstQuestion, readyQuestion } from "./spaceActivity";
import { computerName, ThreadRow, type ThreadRowContext } from "./ThreadRow";
import { useThreadAccess } from "./useReading";

// The list of threads carries no text, so these rows read their threads while they are on screen.
const activityLineAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    activityLine(get(environmentThreadDetails.visibleTurnItemsAtom(parseThreadKey(key)))),
  ).pipe(Atom.setIdleTTL(0)),
);
const NO_LINE = Atom.make("");
const NO_REQUESTS = Atom.make<PendingThreadRequests | null>(null);

interface SpaceThreadProps {
  readonly row: TimelineRow;
  readonly time: string;
  readonly context: ThreadRowContext;
  /** Whether the page is on screen. A page under another one reads no threads. */
  readonly visible: boolean;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}

/** A thread at work, with a line about what it is doing. */
export function WorkingThread({ row, time, context, visible, onOpen }: SpaceThreadProps) {
  const { thread, masked, value } = row;
  const readable = !masked && value !== "pending" && context.live(thread.environmentId);
  const key = threadKey({ environmentId: thread.environmentId, threadId: thread.id });
  const line = useAtomValueWhileVisible(readable ? activityLineAtom(key) : NO_LINE, visible);
  const background = thread.pendingBackgroundTasks.find((task) => task.description)?.description;
  return (
    <ThreadRow
      {...context}
      row={row}
      time={time}
      first
      last
      detail={(!masked && (line || background)) || computerName(row, context)}
      onPress={onOpen}
    />
  );
}

/** A thread that asks. A question with ready answers is answered here, others in the thread. */
export function AskingThread({ row, time, context, visible, onOpen }: SpaceThreadProps) {
  const { thread, masked } = row;
  const { environmentId, id: threadId } = thread;
  const readable = !masked && thread.hasPendingUserInput && context.live(environmentId);
  const request = firstQuestion(
    useAtomValueWhileVisible(
      readable
        ? environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId })
        : NO_REQUESTS,
      visible,
    ),
  );
  const drafts = useAtomValue(
    questionAttachmentDraftsAtom(questionAttachmentDraftPrefix(environmentId, threadId)),
  );
  // An answer begun in the thread, in words or with files, is finished there.
  const begun = Object.values(drafts).some(
    (draft) =>
      draft.attachments.length > 0 ||
      Object.values(draft.questionAnswers ?? {}).some(
        (answer) => answer.customAnswer || answer.displaced,
      ),
  );
  const { canOperate } = useThreadAccess(environmentId);
  const ready = canOperate && !begun ? readyQuestion(request) : null;
  const asked = request?.questions[0]?.question;
  return (
    <View>
      <ThreadRow
        {...context}
        row={row}
        time={time}
        first
        last
        title={ready ? ready.question : asked && firstLine(asked)}
        detail={asked ? thread.title : computerName(row, context)}
        onPress={onOpen}
      />
      {request && ready ? (
        <ReadyAnswers key={request.requestId} thread={thread} request={request} question={ready} />
      ) : null}
    </View>
  );
}

const answerOf = (question: PendingUserInputQuestion, value: string) =>
  buildPendingUserInputAnswers([question], { [question.id]: { selectedOptionValues: [value] } });

function ReadyAnswers({
  thread,
  request,
  question,
}: {
  thread: EnvironmentThreadShell;
  request: ThreadPendingUserInput;
  question: ThreadUserInputQuestion;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const respond = useAtomCommand(
    threadEnvironment.respondToUserInput,
    "thread user input response",
  );
  const [sent, setSent] = useState<{ answer: string; failed?: true } | null>(null);
  const sending = useRef(false);
  const send = async (answer: string, value: string) => {
    const answers = answerOf(question, value);
    if (sending.current || !answers) return;
    sending.current = true;
    setSent({ answer });
    const { environmentId, id: threadId, modelSelection } = thread;
    const { requestId } = request;
    const key = scopedThreadKey(environmentId, threadId);
    const pick = appAtomRegistry.get(composerDraftsAtom)[key]?.modelSelection;
    const result = await respond({
      environmentId,
      input: {
        threadId,
        requestId,
        answers,
        ...questionAnswerModel(request, modelSelection, pick),
      },
    });
    if (result._tag === "Success") {
      collectAnsweredRequestDrafts(environmentId, threadId, requestId);
      return;
    }
    sending.current = false;
    setSent({ answer, failed: true });
  };
  if (sent && !sent.failed)
    return (
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: colors.muted, paddingLeft: 72, paddingRight: 14, paddingBottom: 12 }}
      >
        {gt`Answer sent: ${{ answer: sent.answer }}`}
      </Text>
    );
  // A description belongs under its answer, which then needs the whole width.
  const described = question.options.some(
    (option) => option.description && option.description !== option.label,
  );
  return (
    <View style={{ paddingLeft: 72, paddingRight: 14, paddingBottom: 12, gap: 8 }}>
      <View style={{ flexDirection: described ? "column" : "row", flexWrap: "wrap", gap: 8 }}>
        {question.options.map((option, index) => {
          const { label, value = label, description } = option;
          const main = index === 0;
          const mainText = colors.night ? "#13284e" : "#fff";
          return (
            <Pressable
              key={value}
              accessibilityRole="button"
              onPress={() => void send(label, value)}
              style={({ pressed }) => ({
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 16,
                paddingVertical: 9,
                gap: 2,
                borderRadius: 22,
                borderWidth: 1,
                borderColor: main ? "transparent" : colors.rim,
                backgroundColor: main
                  ? colors.night
                    ? "#c9dcff"
                    : colors.accent
                  : pressed
                    ? colors.surface
                    : colors.quiet,
                opacity: main && pressed ? 0.8 : 1,
              })}
            >
              <Text
                style={{ color: main ? mainText : colors.text, fontSize: 15, fontWeight: "600" }}
              >
                {label}
              </Text>
              {description && description !== label ? (
                <Text style={{ color: main ? mainText : colors.muted, fontSize: 13 }}>
                  {description}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {sent?.failed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {gt`Could not send your answer. Try again.`}
        </Text>
      ) : null}
    </View>
  );
}
