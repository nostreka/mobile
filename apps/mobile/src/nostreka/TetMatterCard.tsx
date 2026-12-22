import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { brandHeading } from "../components/brandAssets";
import { uuidv4 } from "../lib/uuid";
import { useLandscapeColors } from "./Landscape";
import {
  Action,
  focusNotificationHeading,
  isQuestion,
  QuestionFields,
  styles,
  useQuestionDraft,
} from "./TetControls";
import { TetAttachment } from "./TetAttachment";
import { TetMarkdown } from "./TetMessage";
import {
  isTetRejection,
  matterDraftKey,
  matterNeedsReply,
  nostrekaTetClient as tet,
  type MatterAction,
  type TetContactQuestion,
  type TetMatter,
  type TetThreadRef,
} from "./tetClient";

function MatterQuestion({
  request,
  draftKey,
  disabled,
  send,
}: {
  request: TetContactQuestion;
  draftKey: string;
  disabled: boolean;
  send: (action: MatterAction) => Promise<void>;
}) {
  const gt = useGT();
  const { fields, setFields, answers, questions } = useQuestionDraft(request, draftKey);
  const text = questions
    .flatMap((q) => {
      const value = answers?.[q.id];
      if (value === undefined) return [];
      return [
        (typeof value === "string" ? [value] : value)
          .map((v) => q.options.find((o) => o.value === v)?.label ?? v)
          .join(", "),
      ];
    })
    .join("\n");
  return (
    <>
      <QuestionFields request={request} fields={fields} setFields={setFields} disabled={disabled} />
      <Action
        label={gt`Answer`}
        disabled={disabled || !text.trim()}
        onPress={() => {
          if (answers) void send({ text, answers });
        }}
      />
    </>
  );
}

export function useMatterStatus(matter: TetMatter) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { state, stopping } = matter;
  const label = matter.replyPending
    ? gt`Preparing a reply…`
    : stopping && !["done", "failed", "cancelled"].includes(state)
      ? gt`Stopping…`
      : state === "approval"
        ? gt`Approval required`
        : state === "question"
          ? gt`Waiting for an answer`
          : state === "takeover"
            ? gt`Waiting for you`
            : state === "done"
              ? gt`Done`
              : state === "cancelled"
                ? gt`Cancelled`
                : state === "failed"
                  ? gt`Failed`
                  : matter.consultation
                    ? gt`Checking details…`
                    : gt`Working`;
  const color =
    state === "failed" ? colors.danger : matterNeedsReply(matter) ? colors.question : colors.accent;
  return { label, color };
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
  const { state, request, stopping, result, report } = matter;
  const key = matterDraftKey(threadId, matter);
  const draft = useSyncExternalStore(tet.subscribeDrafts, () => tet.getDraft(key));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const pending = draft.pendingMatter;
  const { thread, adopted } = matter;
  // An unconfirmed action needs its Retry in sight.
  const open = toggled ?? (expanded || !!pending);
  const action = pending?.action;
  const message =
    !action || (!matter.thread && !("stop" in action))
      ? null
      : "text" in action
        ? action.text
        : "stop" in action
          ? gt`Stop`
          : "addToChats" in action
            ? gt`Add to Threads`
            : action.decision === "accept"
              ? gt`Approve`
              : gt`Decline`;
  const blocked = disabled || sending || !!pending;
  const send = async (action: MatterAction) => {
    if (disabled || sending) return;
    setSending(true);
    setError(null);
    try {
      await tet.writeMatter(threadId, matter, action, uuidv4);
    } catch (cause) {
      setError(
        isTetRejection(cause)
          ? gt`Tet rejected this request.`
          : gt`Could not confirm the action. Try again.`,
      );
    }
    setSending(false);
  };
  const { label, color } = useMatterStatus(matter);
  const body = { color: colors.text, fontSize: 15, lineHeight: 21 };
  const question = state === "question" && request?.kind === "question" ? request : null;
  return (
    <View
      style={[
        styles.card,
        {
          marginHorizontal: 0,
          marginBottom: 14,
          backgroundColor: colors.quiet,
          borderWidth: 1,
          borderColor: focused ? colors.accent : colors.rim,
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
          {matter.consultation && matter.brief ? <TetMarkdown text={matter.brief} /> : null}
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
          {report?.summary ? <TetMarkdown text={report.summary} /> : null}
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
              <View style={styles.actions}>
                {request.options.map(({ decision }) => (
                  <Action
                    key={decision}
                    label={decision === "accept" ? gt`Approve` : gt`Decline`}
                    disabled={blocked}
                    onPress={() => void send({ decision })}
                  />
                ))}
              </View>
            </>
          ) : null}
          {state === "takeover" && request?.kind === "question" ? (
            <Text selectable style={body}>
              {request.questions.filter(isQuestion).find((q) => q.header === "Takeover")
                ?.question ?? request.prompt}
            </Text>
          ) : null}
          {!stopping && state !== "cancelled" && (!matter.added || matterNeedsReply(matter)) ? (
            question ? (
              <MatterQuestion draftKey={key} request={question} disabled={blocked} send={send} />
            ) : (
              <View style={[styles.actions, { backgroundColor: colors.paper, borderRadius: 20 }]}>
                <TextInput
                  multiline
                  accessibilityLabel={matter.title || gt`Reply to the helper…`}
                  editable={!blocked}
                  value={draft.text}
                  placeholder={gt`Reply to the helper…`}
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { flex: 1, color: colors.text }]}
                  onChangeText={(value) => tet.setText(value, key)}
                />
                <Action
                  label={gt`Send`}
                  disabled={blocked || !draft.text.trim()}
                  onPress={() => void send({ text: draft.text.trim() })}
                />
              </View>
            )
          ) : null}
          <View style={[styles.actions, { flexWrap: "wrap" }]}>
            <Action label={gt`Full conversation`} onPress={() => openThread(thread)} />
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
      {pending && !sending ? (
        <>
          {message !== null ? (
            <Text style={{ color: colors.muted }}>{gt`Delivery unconfirmed · ${{ message }}`}</Text>
          ) : null}
          <View style={styles.actions}>
            {message !== null ? (
              <Action
                label={gt`Retry`}
                disabled={disabled}
                onPress={() => void send(pending.action)}
              />
            ) : null}
            <Action
              label={gt({ context: "verb, discards a draft" })`Discard`}
              onPress={() => {
                setError(null);
                void tet
                  .discardMatterAction(key, pending)
                  .catch(() => setError(gt`Could not save the draft.`));
              }}
            />
          </View>
        </>
      ) : null}
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      {matter.canStop ? (
        <Action label={gt`Stop`} disabled={blocked} onPress={() => void send({ stop: true })} />
      ) : null}
    </View>
  );
}
