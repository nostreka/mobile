import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  questionAnswerModel,
  type ChildThreadPageRequest,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import Animated, { useAnimatedStyle, type DerivedValue } from "react-native-reanimated";

import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { RequestHeading } from "../features/threads/RequestHeading";
import { useOpenThread } from "../features/threads/thread-inspector-navigation";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";
import { questionAttachmentDraftPrefix } from "../state/question-attachments";
import {
  childThreadPageRequestsAtom,
  environmentThreadDetails,
  threadEnvironment,
} from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import {
  composerDraftsAtom,
  isAnswerBegun,
  questionAttachmentDraftsAtom,
} from "../state/use-composer-drafts";
import { useLandscapeColors } from "./Landscape";
import { needOf, pageNeedLabel } from "./pageNeed";
import { askedInThread, instructionOf } from "./remotePages.mjs";
import { useReturnedPage } from "./remotePagesStore";
import { TakeOverPage } from "./TakeOverPage";
import { useThreadAccess } from "./useReading";

/** `saved` is the thread's own model, to notice that the person picked another one for it. */
function usePageAnswer(
  thread: ScopedThreadRef,
  request: ThreadPendingUserInput,
  saved?: ModelSelection,
) {
  const gt = useGT();
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const openThread = useOpenThread();
  const returned = useReturnedPage(request.requestId);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question] = request.questions;
  const ready = question?.options[0]?.label;
  const answer = async (text: string) => {
    if (!question) return;
    setSending(true);
    setError(null);
    const pick =
      appAtomRegistry.get(composerDraftsAtom)[
        scopedThreadKey(thread.environmentId, thread.threadId)
      ]?.modelSelection;
    const result = await respond({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.threadId,
        requestId: request.requestId,
        answers: { [question.id]: text },
        ...questionAnswerModel(request, saved, pick),
      },
    });
    // The accepted answer takes the request away, so there is nothing to send twice.
    if (result._tag === "Success") return;
    const failure = isAtomCommandInterrupted(result) ? null : squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt`Could not send your answer.`);
    setSending(false);
  };
  /** An accepted answer drops one begun in the thread itself, so that one is finished there. */
  const send = (text: string) => {
    const prefix = questionAttachmentDraftPrefix(thread.environmentId, thread.threadId);
    if (isAnswerBegun(appAtomRegistry.get(questionAttachmentDraftsAtom(prefix))))
      openThread(thread);
    else void answer(text);
  };
  // Browser usually tells the agent that the page is back. An old one leaves that to the person.
  const confirm = returned === "confirm" && ready ? () => send(ready) : null;
  return { question, send, confirm, sending, error };
}

function ConfirmReturnedPage({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const gt = useGT();
  return (
    <Button
      label={gt`The page is yours again.`}
      tone="outline"
      disabled={disabled}
      onPress={onPress}
    />
  );
}

function ChildPageRequest({ entry }: { entry: ChildThreadPageRequest }) {
  const gt = useGT();
  const m = useMessages();
  const { thread, title, request } = entry;
  const { readable, canOperate } = useThreadAccess(thread.environmentId);
  const { question, send, confirm, sending, error } = usePageAnswer(thread, request);
  const [words, setWords] = useState("");
  if (!readable || !question) return null;
  const blocked = !canOperate || sending;
  return (
    <View className="mx-3.5 my-2 gap-2.5 rounded-[20px] border border-warning-border bg-card-alt p-4">
      <RequestHeading icon="globe" title={pageNeedLabel(needOf(request.page), m)} />
      <AppText className="text-xs text-foreground-muted">{title}</AppText>
      <AppText selectable className="text-sm text-foreground">
        {question.question}
      </AppText>
      <TakeOverPage
        environmentId={thread.environmentId}
        threadId={thread.threadId}
        asked={askedInThread(request.requestId, request.createdAt, request.page, question.question)}
      />
      {confirm ? <ConfirmReturnedPage disabled={blocked} onPress={confirm} /> : null}
      <TextInput
        multiline
        accessibilityLabel={question.question}
        editable={!sending}
        value={words}
        onChangeText={setWords}
        placeholder={gt`Or answer in words, for example why it can’t be done…`}
        placeholderTextColorClassName="accent-placeholder"
        selectionColorClassName="accent-focus/32"
        className="min-h-[54px] rounded-2xl border border-input-border bg-input px-3.5 py-3 font-sans text-base text-foreground"
      />
      <Button
        label={gt`Send answer`}
        tone="outline"
        disabled={blocked || !words.trim()}
        onPress={() => send(words.trim())}
      />
      {error !== null ? (
        <AppText
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-sm text-danger-foreground"
        >
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

/** Pages that a conversation's subagents need the person on. Their parent cannot answer these. */
export function ChildPageRequests({
  threadRef,
  maxHeight,
}: {
  threadRef: ScopedThreadRef | null;
  maxHeight: DerivedValue<number>;
}) {
  const requests = useAtomValue(childThreadPageRequestsAtom(threadRef));
  const heightStyle = useAnimatedStyle(() => ({ maxHeight: Math.min(360, maxHeight.value / 1.5) }));
  if (requests.length === 0) return null;
  return (
    <Animated.View style={heightStyle} className="overflow-hidden">
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={{ flexShrink: 1 }}>
        {requests.map((entry) => (
          <ChildPageRequest key={entry.request.requestId} entry={entry} />
        ))}
      </ScrollView>
    </Animated.View>
  );
}

/** Under a thread in Questions: what a page needs, and the way there. The row leads to an answer in words. */
export function ThreadPageRequests({
  thread,
  isPrivate,
  titled,
  hasOwn,
  flush = false,
}: {
  thread: EnvironmentThreadShell;
  /** Starts at the edge, where no row of a list stands above. */
  flush?: boolean;
  /** Whether the thread itself asks for a page. Its shell names only the newest request. */
  hasOwn?: boolean | undefined;
  /** The request that the row above already says in its title. */
  titled?: string | undefined;
  /** A subagent's own thread can be in a Space nobody can name. */
  isPrivate: (environmentId: string, threadId: string) => boolean;
}) {
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  return (
    <>
      {(hasOwn ?? thread.pendingUserInputUserOnly) ? (
        <OwnPageRequests
          threadRef={ref}
          titled={titled}
          saved={thread.modelSelection}
          flush={flush}
        />
      ) : null}
      {thread.pendingSubagentRequest === "user_input" ? (
        <SubagentPageRequests threadRef={ref} isPrivate={isPrivate} flush={flush} />
      ) : null}
    </>
  );
}

function OwnPageRequests({
  threadRef,
  titled,
  saved,
  flush,
}: {
  threadRef: ScopedThreadRef;
  titled: string | undefined;
  saved: ModelSelection;
  flush: boolean;
}) {
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  return pending?.userInputs.map(({ page, ...request }) =>
    page ? (
      <ListedPageRequest
        key={request.requestId}
        entry={{ thread: threadRef, request, page }}
        titled={request.requestId === titled}
        saved={saved}
        flush={flush}
      />
    ) : null,
  );
}

function SubagentPageRequests({
  threadRef,
  isPrivate,
  flush,
}: {
  threadRef: ScopedThreadRef;
  isPrivate: (environmentId: string, threadId: string) => boolean;
  flush: boolean;
}) {
  return useAtomValue(childThreadPageRequestsAtom(threadRef)).map(({ thread, request }) =>
    isPrivate(thread.environmentId, thread.threadId) ? null : (
      <ListedPageRequest
        key={request.requestId}
        entry={{ thread, request, page: request.page }}
        flush={flush}
      />
    ),
  );
}

function ListedPageRequest({
  entry: { thread, request, page },
  titled = false,
  saved,
  flush,
}: {
  titled?: boolean;
  flush: boolean;
  saved?: ModelSelection;
  entry: Pick<ChildThreadPageRequest, "thread"> &
    Pick<ChildThreadPageRequest["request"], "page"> & { request: ThreadPendingUserInput };
}) {
  const m = useMessages();
  const colors = useLandscapeColors();
  const { canOperate } = useThreadAccess(thread.environmentId);
  const { confirm, sending, error } = usePageAnswer(thread, request, saved);
  return (
    // The agent's own words wait for the page, a list names only the site and what is needed. The text lines up with the thread's title above.
    <View
      style={[{ gap: 6 }, flush ? null : { paddingLeft: 72, paddingRight: 14, paddingBottom: 12 }]}
    >
      {titled ? null : (
        <Text style={{ color: colors.question, fontSize: 13, fontWeight: "600" }}>
          {pageNeedLabel(needOf(page), m)}
        </Text>
      )}
      <TakeOverPage
        environmentId={thread.environmentId}
        threadId={thread.threadId}
        asked={askedInThread(
          request.requestId,
          request.createdAt,
          page,
          instructionOf(request.questions),
        )}
      />
      {confirm ? <ConfirmReturnedPage disabled={!canOperate || sending} onPress={confirm} /> : null}
      {error !== null ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{ color: colors.danger, fontSize: 13 }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}
