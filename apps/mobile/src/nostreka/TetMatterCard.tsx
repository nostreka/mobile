import { useNavigation } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { use, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { brandHeading } from "../components/brandAssets";
import { Button } from "../components/ui/Button";
import { latestBrowserTab } from "../features/browser/browserTabs";
import { useThreadServerBrowserTabs } from "../state/preview";
import { useLandscapeColors } from "./Landscape";
import { needOf, pageNeedLabel } from "./pageNeed";
import { askedOnCard, cardRequestId, lostItsPage } from "./remotePages.mjs";
import { useReturnedPage } from "./remotePagesStore";
import { isQuestion, QuestionForm, useQuestionDraft } from "./QuestionForm";
import { TakeOverPage } from "./TakeOverPage";
import { Action, focusNotificationHeading, styles } from "./TetControls";
import { TetAttachment } from "./TetAttachment";
import { TetMarkdown } from "./TetMessage";
import {
  matterNeedsReply,
  nostrekaTetClient as tet,
  type MatterAction,
  type TetContactQuestion,
  type TetHelperQuestion,
  type TetMatter,
  type TetThreadRef,
} from "./tetClient";
import { useMatterActions } from "./useMatterActions";
import { LeaveSheetContext } from "./useOpenTetLink";

const answerText = (
  questions: ReturnType<typeof useQuestionDraft>["questions"],
  answers: NonNullable<ReturnType<typeof useQuestionDraft>["answers"]>,
) =>
  questions
    .flatMap((q) => {
      const value = answers[q.id];
      if (value === undefined) return [];
      return [
        (typeof value === "string" ? [value] : value)
          .map((v) => q.options.find((o) => o.value === v)?.label ?? v)
          .join(", "),
      ];
    })
    .join("\n");

function MatterQuestion({
  request,
  draftKey,
  sendLabel,
  disabled,
  send,
}: {
  request: TetContactQuestion;
  draftKey: string;
  sendLabel: string;
  disabled: boolean;
  send: (action: MatterAction) => Promise<void>;
}) {
  const draft = useQuestionDraft(request, draftKey);
  const { questions, answers } = draft;
  return (
    <QuestionForm
      request={request}
      draft={draft}
      disabled={disabled}
      ready={!!answers && !!answerText(questions, answers).trim()}
      sendLabel={sendLabel}
      onSend={(answers) => {
        const text = answerText(questions, answers);
        if (text.trim()) void send({ text, answers });
      }}
    />
  );
}

/** A page that waits for the person: open it here, then tell the helper that it is free again. */
function PageTakeover({
  request,
  instruction,
  thread,
  adopted,
  blocked,
  send,
}: {
  request: TetHelperQuestion;
  instruction: string;
  thread: TetThreadRef;
  adopted: boolean;
  blocked: boolean;
  send: (action: MatterAction) => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const leaveSheet = use(LeaveSheetContext);
  const { page } = request;
  // Handing the page back answers the helper. Only an old Browser leaves that to the person.
  const confirms = useReturnedPage(cardRequestId(request)) === "confirm";
  const { tabs } = useThreadServerBrowserTabs({
    environmentId: EnvironmentId.make(thread.environmentId),
    threadId: ThreadId.make(thread.threadId),
    enabled: !page,
  });
  const handBack = (
    <Button
      tone="outline"
      label={adopted ? gt`Hand back to agent` : gt`Hand back to helper`}
      disabled={blocked}
      onPress={() => void send({ text: gt`The page is yours again.` })}
    />
  );
  if (page)
    return (
      <>
        <Text style={{ color: colors.question, fontSize: 13, fontWeight: "600" }}>
          {pageNeedLabel(needOf(page), m)}
        </Text>
        <TakeOverPage
          {...thread}
          asked={askedOnCard(request, page, instruction)}
          onOpen={leaveSheet ?? undefined}
        />
        {confirms ? <View style={styles.buttons}>{handBack}</View> : null}
      </>
    );
  const tab = latestBrowserTab(tabs);
  const canHandBack = tab && !lostItsPage(request);
  return (
    <>
      <View style={[styles.buttons, { flexWrap: "wrap" }]}>
        <Button
          tone="primary"
          label={gt`Take over page`}
          disabled={blocked || !tab}
          onPress={() => {
            leaveSheet?.();
            navigation.navigate("ThreadBrowserPreview", {
              environmentId: thread.environmentId,
              threadId: thread.threadId,
              ...(tab ? { tabId: tab.tabId } : {}),
            });
          }}
        />
        {canHandBack ? handBack : null}
      </View>
      <Text style={{ color: colors.muted, fontSize: 13 }}>
        {canHandBack
          ? gt`Release control on the page first, then hand it back here.`
          : tab
            ? gt`Release control on the page first, then answer here in words.`
            : gt`Page unavailable`}
      </Text>
    </>
  );
}

export function useMatterStatus(matter: TetMatter) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { state } = matter;
  if (matter.stopping && !["done", "failed", "cancelled"].includes(state))
    return { label: gt`Stopping…`, color: colors.accent };
  if (matterNeedsReply(matter)) return { label: gt`Waiting for you`, color: colors.question };
  if (matter.replyPending) return { label: gt`Tet is preparing a reply`, color: colors.accent };
  if (matter.missingReport) return { label: gt`No answer`, color: colors.danger };
  if (state === "done")
    return {
      label: gt({ context: "state of a helper or a request" })`Done`,
      color: colors.success,
    };
  if (state === "failed")
    return {
      label: gt({ context: "state of a helper or a request" })`Failed`,
      color: colors.danger,
    };
  if (state === "cancelled")
    return {
      label: gt({ context: "state of a helper or a request" })`Interrupted`,
      color: colors.muted,
    };
  return { label: gt`In progress`, color: colors.accent };
}

export function TetMatterCard({
  matter,
  expanded,
  focused,
  threadId,
  disabled,
  openThread,
}: {
  matter: TetMatter;
  /** Whether the card starts open; the person can fold or open it. */
  expanded: boolean;
  focused: boolean;
  threadId: string;
  disabled: boolean;
  openThread: (thread: TetThreadRef) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { state, request, stopping, result, report, thread, adopted } = matter;
  const { key, draft, blocked, send, delivery } = useMatterActions({ threadId, matter, disabled });
  const [toggled, setToggled] = useState<boolean | null>(null);
  // An unconfirmed action needs its Retry in sight.
  const open = toggled ?? (expanded || !!draft.pendingMatter);
  const sendLabel = adopted ? gt`Send to agent` : gt`Send to helper`;
  const { label, color } = useMatterStatus(matter);
  const body = { color: colors.text, fontSize: 15, lineHeight: 21 };
  const question = state === "question" && request?.kind === "question" ? request : null;
  const takeover = state === "takeover" && request?.kind === "question" ? request : null;
  const instruction =
    takeover?.questions.filter(isQuestion).find((q) => q.header === "Takeover")?.question ??
    takeover?.prompt ??
    "";
  return (
    <View
      style={[
        styles.card,
        {
          marginHorizontal: 0,
          marginBottom: 14,
          backgroundColor: colors.quiet,
          borderWidth: 1,
          borderColor: matterNeedsReply(matter)
            ? colors.question
            : focused
              ? colors.accent
              : colors.rim,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        disabled={!thread}
        onPress={() => setToggled(!open)}
        style={{ gap: 4 }}
      >
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          {adopted ? `${adopted.agent} · ${adopted.host}` : gt`Tet’s helper`}
        </Text>
        {thread ? (
          <Text style={[brandHeading, { color: colors.text, fontSize: 16 }]}>{matter.title}</Text>
        ) : null}
        <Text
          ref={focused ? focusNotificationHeading : undefined}
          style={{
            fontWeight: "600",
            color,
            fontSize: 13,
          }}
        >
          {label}
        </Text>
      </Pressable>
      {thread && open ? (
        <>
          {matter.consultation && matter.brief ? (
            <TetMarkdown text={matter.brief} spaceId={matter.spaceId} />
          ) : null}
          {matter.log?.map((line, index) => (
            <View
              // oxlint-disable-next-line react/no-array-index-key -- the log is append-only and identical corrections can repeat
              key={index}
              style={{ borderLeftWidth: 2, borderColor: colors.rim, paddingLeft: 9 }}
            >
              <Text selectable style={{ color: colors.muted, lineHeight: 19 }}>
                <Text style={{ fontWeight: "600" }}>{line.tet ? gt`Via Tet` : gt`You`}</Text> ·{" "}
                {line.text}
                {line.files?.length ? ` · ${line.files.join(", ")}` : ""}
              </Text>
              {line.status === "unconfirmed" ? (
                <Text style={{ color: colors.muted }}>{gt`Waiting for confirmation…`}</Text>
              ) : line.status === "returned" ? (
                <Text style={{ color: colors.danger }}>{gt`Message not delivered`}</Text>
              ) : null}
            </View>
          ))}
          {matter.missingReport ? (
            <Text style={{ color: colors.danger }}>{gt`The helper didn’t send a report.`}</Text>
          ) : null}
          {report?.summary ? <TetMarkdown text={report.summary} spaceId={matter.spaceId} /> : null}
          {result
            ? matter.files?.map((file) => (
                <TetAttachment
                  key={`${result}/${file.id}`}
                  file={file}
                  messageId={result}
                  spaceId={matter.spaceId}
                  disabled={disabled}
                />
              ))
            : null}
          {state === "question" && !request && report?.question ? (
            <Text selectable style={body}>
              {report.question}
            </Text>
          ) : null}
          {state === "approval" && request?.kind === "approval" ? (
            <>
              <Text selectable style={body}>
                {request.prompt}
              </Text>
              {request.detail ? (
                <Text selectable style={body}>
                  {request.detail}
                </Text>
              ) : null}
              <View style={styles.buttons}>
                {(["accept", "decline"] as const)
                  .filter((decision) => request.options.some((o) => o.decision === decision))
                  .map((decision) => (
                    <Button
                      key={decision}
                      tone={decision === "accept" ? "primary" : "outline"}
                      label={decision === "accept" ? gt`Yes` : gt`No`}
                      disabled={blocked}
                      onPress={() => void send({ decision })}
                    />
                  ))}
              </View>
            </>
          ) : null}
          {takeover ? (
            <>
              <Text selectable style={body}>
                {instruction}
              </Text>
              <PageTakeover
                request={takeover}
                instruction={instruction}
                thread={thread}
                adopted={!!adopted}
                blocked={blocked}
                send={send}
              />
            </>
          ) : null}
          {!stopping && state !== "cancelled" && (!matter.added || matterNeedsReply(matter)) ? (
            question ? (
              <MatterQuestion
                key={question.id}
                draftKey={key}
                request={question}
                sendLabel={sendLabel}
                disabled={blocked}
                send={send}
              />
            ) : (
              <>
                <TextInput
                  multiline
                  accessibilityLabel={matter.title || gt`Reply to the helper…`}
                  editable={!blocked}
                  value={draft.text}
                  placeholder={gt`Reply to the helper…`}
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { backgroundColor: colors.paper, color: colors.text }]}
                  onChangeText={(value) => tet.setText(value, key)}
                />
                <View style={styles.buttons}>
                  <Button
                    tone="primary"
                    label={sendLabel}
                    disabled={blocked || !draft.text.trim()}
                    onPress={() => void send({ text: draft.text.trim() })}
                  />
                </View>
              </>
            )
          ) : null}
          <View style={[styles.actions, { flexWrap: "wrap" }]}>
            <Action label={gt`Full conversation`} onPress={() => openThread(thread)} />
            {matter.canDismiss ? (
              <Action
                label={gt`Dismiss question`}
                disabled={blocked}
                onPress={() => void send({ dismiss: true })}
              />
            ) : null}
            {adopted || matter.added ? null : (
              <Action
                label={gt`Add to Threads`}
                disabled={blocked}
                onPress={() => void send({ addToChats: true })}
              />
            )}
          </View>
        </>
      ) : null}
      {delivery}
      {matter.canStop ? (
        <View style={styles.buttons}>
          <Button
            tone="outline"
            label={gt`Stop`}
            disabled={blocked}
            onPress={() => void send({ stop: true })}
          />
        </View>
      ) : null}
    </View>
  );
}
