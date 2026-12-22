import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { brandHeading } from "../components/brandAssets";
import { SymbolView } from "../components/ui/AppSymbol";
import { useLandscapeColors } from "./Landscape";
import { TetAttachment } from "./TetAttachment";
import { Action, styles } from "./TetControls";
import { useMatterStatus } from "./TetMatterCard";
import { TetCopy, TetMarkdown, TetSave, TetTime } from "./TetMessage";
import type { TetConversationRow, TetHelperAnswer, TetMatter, TetOwnFollowUp } from "./tetClient";

function Answer({
  reply,
  spaceId,
  disabled,
}: {
  reply: TetHelperAnswer;
  spaceId: string;
  disabled: boolean;
}) {
  const text = [reply.text, reply.question].filter(Boolean).join("\n\n");
  const { result } = reply;
  return (
    <View style={{ gap: 5 }}>
      {text ? <TetMarkdown text={text} /> : null}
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
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <TetTime at={reply.at} />
        {text ? <TetCopy text={text} /> : null}
        {text ? <TetSave text={text} spaceId={spaceId} /> : null}
      </View>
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
      {reply.text ? <TetMarkdown text={reply.text} user /> : null}
      {reply.files?.length ? (
        <Text style={{ color: colors.muted, fontSize: 12 }}>{reply.files.join(", ")}</Text>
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
            {done ? gt`How I checked` : label}
          </Text>
          {matter.title ? ` · ${matter.title}` : null}
        </Text>
      </Pressable>
      {open ? (
        <View style={{ gap: 6, marginLeft: 18 }}>
          {matter.brief ? (
            <>
              <Text style={{ color: colors.muted, fontWeight: "600" }}>{gt`Via Tet`}</Text>
              <TetMarkdown text={matter.brief} />
            </>
          ) : null}
          {report?.summary || result ? (
            <>
              <Text style={{ color: colors.muted, fontWeight: "600" }}>{matter.title}</Text>
              {report?.summary ? <TetMarkdown text={report.summary} /> : null}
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
  disabled,
  openThread,
  showHelper,
}: {
  row: Extract<TetConversationRow, { matter: unknown }>;
  disabled: boolean;
  openThread: () => void;
  showHelper: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { matter, reply, followUps } = row;
  const { label, color } = useMatterStatus(matter);
  const [open, setOpen] = useState(true);
  const count = followUps.length;
  return (
    <View
      style={{
        borderLeftWidth: 2,
        borderColor: colors.accent,
        paddingLeft: 12,
        marginBottom: 14,
        gap: 4,
      }}
    >
      <Pressable
        accessibilityRole="link"
        onPress={openThread}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
      >
        <Text
          numberOfLines={2}
          style={[brandHeading, { color: colors.text, fontSize: 15, flexShrink: 1 }]}
        >
          {matter.title}
        </Text>
        <SymbolView name="arrow.up.right" size={12} tintColor={colors.muted} />
      </Pressable>
      {matter.added ? null : (
        <>
          {reply ? <Answer reply={reply} spaceId={matter.spaceId} disabled={disabled} /> : null}
          {open
            ? followUps.map((item) =>
                item.own ? (
                  <FollowUp key={item.id} reply={item} />
                ) : (
                  <Answer key={item.id} reply={item} spaceId={matter.spaceId} disabled={disabled} />
                ),
              )
            : null}
          <View
            style={[
              styles.actions,
              { flexWrap: "wrap", justifyContent: "flex-start", marginLeft: -8 },
            ]}
          >
            {reply && matter.state === "done" && !matter.stopping ? (
              <Action label={gt`Follow up`} onPress={showHelper} />
            ) : matter.startedAt === undefined ? (
              <Action label={gt`View current status`} onPress={showHelper} />
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={showHelper}
                style={[styles.action, { flexDirection: "row", gap: 5 }]}
              >
                <Text style={{ color, fontWeight: "600" }}>{label}</Text>
                <SymbolView name="chevron.right" size={12} tintColor={color} />
              </Pressable>
            )}
            {count ? (
              <Action
                label={open ? gt`Collapse conversation` : gt`Messages · ${{ count }}`}
                onPress={() => setOpen(!open)}
              />
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}
