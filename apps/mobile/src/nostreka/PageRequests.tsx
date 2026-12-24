import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ChildThreadPageRequest } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import Animated, { useAnimatedStyle, type DerivedValue } from "react-native-reanimated";

import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { RequestHeading } from "../features/threads/RequestHeading";
import {
  childThreadPageRequestsAtom,
  environmentThreadDetails,
  threadEnvironment,
} from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useLandscapeColors } from "./Landscape";
import { needOf, pageNeedLabel } from "./pageNeed";
import { askedInThread, instructionOf } from "./remotePages.mjs";
import { useReturnedPage } from "./remotePagesStore";
import { TakeOverPage } from "./TakeOverPage";
import { useThreadAccess } from "./useReading";

function ChildPageRequest({ entry }: { entry: ChildThreadPageRequest }) {
  const gt = useGT();
  const m = useMessages();
  const { thread, title, request } = entry;
  const { readable, canOperate } = useThreadAccess(thread.environmentId);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const returned = useReturnedPage(request.requestId);
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question] = request.questions;
  if (!readable || !question) return null;
  const answer = async (text: string) => {
    setSending(true);
    setError(null);
    const result = await respond({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.threadId,
        requestId: request.requestId,
        answers: { [question.id]: text },
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt`Could not send your answer.`);
    }
    setSending(false);
  };
  const blocked = !canOperate || sending;
  const ready = question.options[0]?.label;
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
      {returned === "confirm" && ready ? (
        <Button
          label={ready}
          tone="outline"
          disabled={blocked}
          onPress={() => void answer(ready)}
        />
      ) : null}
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
        onPress={() => void answer(words.trim())}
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
}: {
  thread: EnvironmentThreadShell;
  /** The request that the row above already says in its title. */
  titled?: string | undefined;
  /** A subagent can work in a hidden Space of its own. */
  isPrivate: (environmentId: string, threadId: string) => boolean;
}) {
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  return (
    <>
      {thread.pendingUserInputUserOnly ? <OwnPageRequests threadRef={ref} titled={titled} /> : null}
      {thread.pendingSubagentRequest === "user_input" ? (
        <SubagentPageRequests threadRef={ref} isPrivate={isPrivate} />
      ) : null}
    </>
  );
}

function OwnPageRequests({
  threadRef,
  titled,
}: {
  threadRef: ScopedThreadRef;
  titled: string | undefined;
}) {
  const pending = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  return pending?.userInputs.map(({ page, ...request }) =>
    page ? (
      <ListedPageRequest
        key={request.requestId}
        entry={{ thread: threadRef, request, page }}
        titled={request.requestId === titled}
      />
    ) : null,
  );
}

function SubagentPageRequests({
  threadRef,
  isPrivate,
}: {
  threadRef: ScopedThreadRef;
  isPrivate: (environmentId: string, threadId: string) => boolean;
}) {
  return useAtomValue(childThreadPageRequestsAtom(threadRef)).map(({ thread, request }) =>
    isPrivate(thread.environmentId, thread.threadId) ? null : (
      <ListedPageRequest key={request.requestId} entry={{ thread, request, page: request.page }} />
    ),
  );
}

function ListedPageRequest({
  entry: { thread, request, page },
  titled = false,
}: {
  titled?: boolean;
  entry: Pick<ChildThreadPageRequest, "thread"> &
    Pick<ChildThreadPageRequest["request"], "page"> & {
      request: Pick<ChildThreadPageRequest["request"], "requestId" | "createdAt" | "questions">;
    };
}) {
  const m = useMessages();
  const colors = useLandscapeColors();
  return (
    // The agent's own words wait for the page, a list names only the site and what is needed. The text lines up with the thread's title above.
    <View style={{ gap: 6, paddingLeft: 72, paddingRight: 14, paddingBottom: 12 }}>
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
    </View>
  );
}
