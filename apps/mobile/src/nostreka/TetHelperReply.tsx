import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { brandHeading } from "../components/brandAssets";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { useMarkdownPreviewStyles } from "../features/files/FileMarkdownPreview";
import { useLandscapeColors } from "./Landscape";
import { MessageFold } from "./MessageFold";
import { TetAttachment } from "./TetAttachment";
import { Action, styles } from "./TetControls";
import { useMatterStatus } from "./TetMatterCard";
import { TetCopy, TetMarkdown, TetSave, TetTime } from "./TetMessage";
import {
  matterNeedsReply,
  type TetConversationRow,
  type TetHelperAnswer,
  type TetMatter,
  type TetOwnFollowUp,
} from "./tetClient";
import { useMatterActions } from "./useMatterActions";

const answerText = (reply: TetHelperAnswer) =>
  [reply.text, reply.question].filter(Boolean).join("\n\n");

function Answer({
  reply,
  spaceId,
  disabled,
}: {
  reply: TetHelperAnswer;
  spaceId: string;
  disabled: boolean;
}) {
  const colors = useLandscapeColors();
  const {
    nativeTextStyle: { lineHeight },
  } = useMarkdownPreviewStyles();
  const [expanded, setExpanded] = useState(false);
  const text = answerText(reply);
  const { result } = reply;
  return (
    <View style={{ gap: 5 }}>
      {text ? (
        <MessageFold
          text={text}
          lineHeight={lineHeight}
          background={colors.quiet}
          expanded={expanded}
          onToggle={() => setExpanded(!expanded)}
        >
          <TetMarkdown text={text} spaceId={spaceId} />
        </MessageFold>
      ) : null}
      {result
        ? reply.files?.map((file) => (
            <TetAttachment
              key={file.id}
              file={file}
              messageId={result}
              spaceId={spaceId}
              disabled={disabled}
            />
          ))
        : null}
    </View>
  );
}

function FollowUp({ reply }: { reply: TetOwnFollowUp }) {
  const colors = useLandscapeColors();
  return (
    <View
      style={{
        alignSelf: "flex-end",
        maxWidth: "92%",
        padding: 11,
        borderRadius: 16,
        borderBottomRightRadius: 4,
        backgroundColor: colors.bubble,
      }}
    >
      {reply.text ? <TetMarkdown text={reply.text} user bubble /> : null}
      {reply.files?.length ? (
        <Text style={{ color: colors.bubbleMuted, fontSize: 12 }}>{reply.files.join(", ")}</Text>
      ) : null}
    </View>
  );
}

export function TetConsultation({
  matter,
  disabled,
  openThread,
  showHelper,
}: {
  matter: TetMatter;
  disabled: boolean;
  openThread: () => void;
  showHelper: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [open, setOpen] = useState(false);
  const { label, color } = useMatterStatus(matter);
  const done = matter.state === "done" && !matter.replyPending && !matter.missingReport;
  const checking = matter.state === "working" && !matter.stopping;
  const { report, result, files } = matter;
  return (
    <View style={{ marginTop: -12, marginBottom: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={12}
          tintColor={colors.muted}
        />
        <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13, flexShrink: 1 }}>
          <Text style={{ color: done ? colors.muted : color, fontWeight: "600" }}>
            {done ? gt`How I checked` : checking ? gt`Checking with a helper` : label}
          </Text>
          {matter.title ? ` · ${matter.title}` : null}
        </Text>
      </Pressable>
      {open ? (
        <View style={{ gap: 6, marginLeft: 18 }}>
          {matter.brief ? (
            <>
              <Text style={{ color: colors.muted, fontWeight: "600" }}>{gt`Via Tet`}</Text>
              <TetMarkdown text={matter.brief} spaceId={matter.spaceId} />
            </>
          ) : null}
          {report?.summary || result ? (
            <>
              <Text style={{ color: colors.muted, fontWeight: "600" }}>{matter.title}</Text>
              {report?.summary ? (
                <TetMarkdown text={report.summary} spaceId={matter.spaceId} />
              ) : null}
              {result
                ? files?.map((file) => (
                    <TetAttachment
                      key={file.id}
                      file={file}
                      messageId={result}
                      spaceId={matter.spaceId}
                      disabled={disabled}
                    />
                  ))
                : null}
            </>
          ) : null}
          <View
            style={[
              styles.actions,
              { flexWrap: "wrap", justifyContent: "flex-start", marginLeft: -8 },
            ]}
          >
            <Action label={gt`Full conversation`} onPress={openThread} />
            <Action label={gt`View current status`} onPress={showHelper} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function TetHelperReply({
  row,
  threadId,
  offline,
  disabled,
  openThread,
  showHelper,
  followUp,
}: {
  row: Extract<TetConversationRow, { matter: unknown }>;
  threadId: string;
  offline: boolean;
  /** Nothing can be sent to the helper now. */
  disabled: boolean;
  openThread: () => void;
  showHelper: () => void;
  followUp: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { matter, reply, followUps } = row;
  const { label, color } = useMatterStatus(matter);
  const { blocked, send, delivery } = useMatterActions({ threadId, matter, disabled });
  const [hiddenThrough, setHiddenThrough] = useState<string | null>(null);
  const count = followUps.length;
  const last = followUps.at(-1);
  // A new message opens the conversation again.
  const open = !!last && hiddenThrough !== last.id;
  const text = reply ? answerText(reply) : "";
  const finished =
    matter.state === "done" && !matter.stopping && !matter.replyPending && !matter.missingReport;
  const at = reply?.at ?? matter.startedAt ?? matter.replies?.find((item) => !item.own)?.at;
  return (
    <View
      style={{
        marginBottom: 14,
        paddingHorizontal: 13,
        borderWidth: 1,
        borderRadius: 15,
        borderColor: matterNeedsReply(matter) ? colors.question : colors.rim,
        backgroundColor: colors.quiet,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}>
        <View
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surface,
          }}
        >
          <SymbolView name="ellipsis.bubble" size={16} tintColor={colors.accent} />
        </View>
        <Pressable
          accessibilityRole="link"
          onPress={openThread}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
        >
          <Text
            numberOfLines={2}
            style={[brandHeading, { color: colors.text, fontSize: 15, flexShrink: 1 }]}
          >
            {matter.title}
          </Text>
          <SymbolView name="arrow.up.right" size={12} tintColor={colors.muted} />
        </Pressable>
        {!matter.added && !finished && matter.startedAt !== undefined ? (
          <Pressable
            accessibilityRole="button"
            onPress={showHelper}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              minHeight: 44,
              maxWidth: "42%",
            }}
          >
            <Text
              numberOfLines={2}
              style={{ color, fontSize: 12, fontWeight: "600", flexShrink: 1 }}
            >
              {label}
            </Text>
            <SymbolView name="chevron.right" size={11} tintColor={color} />
          </Pressable>
        ) : at === undefined ? null : (
          <TetTime at={at} />
        )}
        {matter.added ? null : (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt`Thread actions`}
            actions={[
              {
                id: "open",
                title: gt`Full conversation`,
                image: "bubble.left.and.bubble.right",
              },
              ...(matter.adopted
                ? []
                : [
                    {
                      id: "add",
                      title: gt`Add to Threads`,
                      image: "plus",
                      attributes: { disabled: blocked },
                    },
                  ]),
            ]}
            onPressAction={({ nativeEvent }) => {
              if (nativeEvent.event === "open") openThread();
              else void send({ addToChats: true });
            }}
          >
            <View
              style={{
                width: 36,
                height: 44,
                marginEnd: -8,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView name="ellipsis" size={17} tintColor={colors.muted} />
            </View>
          </Menu>
        )}
      </View>
      {matter.added ? null : (
        <View style={{ gap: 8, paddingBottom: 6 }}>
          {reply ? <Answer reply={reply} spaceId={matter.spaceId} disabled={offline} /> : null}
          {open
            ? followUps.map((item) =>
                item.own ? (
                  <FollowUp key={item.id} reply={item} />
                ) : (
                  <Answer key={item.id} reply={item} spaceId={matter.spaceId} disabled={offline} />
                ),
              )
            : null}
          {delivery}
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              marginStart: -8,
              marginEnd: -13,
            }}
          >
            {reply && matter.state === "done" && !matter.stopping && !matter.request ? (
              <Action
                label={gt`Follow up`}
                disabled={disabled}
                onPress={() => {
                  setHiddenThrough(null);
                  followUp();
                }}
              />
            ) : matter.startedAt === undefined ? (
              <Action label={gt`View current status`} onPress={showHelper} />
            ) : null}
            {last ? (
              <Action
                label={open ? gt`Collapse conversation` : gt`Messages · ${{ count }}`}
                onPress={() => setHiddenThrough(open ? last.id : null)}
              />
            ) : null}
            {text ? (
              <View style={{ flexDirection: "row", marginStart: "auto", flexShrink: 1 }}>
                <TetCopy text={text} />
                <TetSave text={text} spaceId={matter.spaceId} />
              </View>
            ) : null}
          </View>
        </View>
      )}
    </View>
  );
}
