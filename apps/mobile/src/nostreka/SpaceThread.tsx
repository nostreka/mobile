import { useAtomValue } from "@effect/atom-react";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  questionAnswerModel,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ComponentProps } from "react";
import { Pressable, Text, View } from "react-native";
import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";
import { questionAttachmentDraftPrefix } from "../state/question-attachments";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import {
  composerDraftsAtom,
  isAnswerBegun,
  questionAttachmentDraftsAtom,
} from "../state/use-composer-drafts";
import { collectAnsweredRequestDrafts } from "../state/use-selected-thread-requests";
import { useLandscapeColors } from "./Landscape";
import { ThreadPageRequests } from "./PageRequests";
import { needOf, pageNeedLabel } from "./pageNeed";
import type { TimelineRow } from "./shell";
import {
  hasRequest,
  inBackground,
  plainLine,
  readyQuestion,
  type ThreadPeek,
} from "./spaceActivity";
import { threadPeekAtom } from "./threadPeek";
import { computerName, ThreadRow, type ThreadRowContext } from "./ThreadRow";
import { useThreadAccess } from "./useReading";

interface SpaceThreadProps {
  readonly row: TimelineRow;
  readonly time: string;
  readonly context: ThreadRowContext;
  /** Whether the page is on screen. A page under another one reads no threads. */
  readonly visible: boolean;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}

const UNREAD = Atom.make(AsyncResult.initial<ThreadPeek>());

function useThreadPeek({ row, context, visible }: SpaceThreadProps) {
  const { environmentId, id: threadId } = row.thread;
  const readable = !row.masked && row.value !== "pending" && context.live(environmentId);
  const result = useAtomValueWhileVisible(
    readable ? threadPeekAtom({ environmentId, input: { threadId } }) : UNREAD,
    visible,
  );
  return readable ? Option.getOrNull(AsyncResult.value(result)) : null;
}

/** A thread at work or finished, with a line about what it is doing or how it ended. */
export function SpaceThread(props: SpaceThreadProps & { readonly onSettle?: () => void }) {
  const { row, time, context, onOpen, onSettle } = props;
  const { thread, masked } = row;
  const line = useThreadPeek(props)?.line;
  const background = inBackground(thread)
    ? thread.pendingBackgroundTasks.find((task) => task.kind !== "command" && task.description)
        ?.description
    : undefined;
  const failure =
    row.value === "failed" || row.value === "limited" ? thread.runtime?.lastError : undefined;
  return (
    <ThreadRow
      {...context}
      row={row}
      time={time}
      first
      last
      detail={(!masked && (background || line || failure)) || computerName(row, context)}
      onSettle={onSettle}
      onPress={onOpen}
    />
  );
}

/**
 * A thread that asks. A question with ready answers is answered here, a page that needs the person
 * opens from here, and the rest is answered in the thread.
 */
export function AskingThread(
  props: SpaceThreadProps & Pick<ComponentProps<typeof ThreadPageRequests>, "isPrivate">,
) {
  const { row, time, context, onOpen, isPrivate } = props;
  const m = useMessages();
  const { thread } = row;
  const { environmentId, id: threadId } = thread;
  const peek = useThreadPeek(props);
  // Read for an earlier request, it would offer answers to a question that is gone.
  const requests =
    peek && hasRequest(peek, thread.source.pendingRuntimeRequest?.id) ? peek.requests : [];
  const isPage = (item: (typeof requests)[number]) =>
    item.kind === "question" && item.question.page !== undefined;
  // A page has its own place below, so the row is free for what else the thread asks.
  const request = requests.find((item) => !isPage(item)) ?? requests[0];
  const question = request?.kind === "question" ? request.question : null;
  const approval = request?.kind === "approval" ? request.approval : null;
  const begun = isAnswerBegun(
    useAtomValue(
      questionAttachmentDraftsAtom(questionAttachmentDraftPrefix(environmentId, threadId)),
    ),
  );
  const { canOperate } = useThreadAccess(environmentId);
  const ready = canOperate && !begun ? readyQuestion(question) : null;
  const page = question?.page;
  // The agent's own words about a page wait for the page, as in the other lists.
  const asked = page
    ? pageNeedLabel(needOf(page), m)
    : plainLine(question?.questions[0]?.question ?? approval?.detail ?? approval?.reason ?? "");
  return (
    <View>
      <ThreadRow
        {...context}
        row={row}
        time={time}
        first
        last
        title={ready ? asked : asked.slice(0, 300) || undefined}
        detail={asked ? thread.title : computerName(row, context)}
        onPress={onOpen}
      />
      {question && ready ? (
        <ReadyAnswers
          key={question.requestId}
          thread={thread}
          request={question}
          question={ready}
        />
      ) : null}
      {row.masked ? null : (
        <ThreadPageRequests
          thread={thread}
          hasOwn={thread.pendingUserInputUserOnly || requests.some(isPage)}
          isPrivate={isPrivate}
          titled={page && question.requestId}
        />
      )}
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
