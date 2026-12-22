import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { brandHeading } from "../components/brandAssets";
import { SymbolView } from "../components/ui/AppSymbol";
import { useLandscapeColors } from "./Landscape";
import { TetAttachment } from "./TetAttachment";
import { Action, styles } from "./TetControls";
import { TetCopy, TetMarkdown, TetSave, TetTime } from "./TetMessage";
import type { TetConversationRow, TetHelperAnswer, TetOwnFollowUp } from "./tetClient";

function Answer({ reply, disabled }: { reply: TetHelperAnswer; disabled: boolean }) {
  const text = [reply.text, reply.question].filter(Boolean).join("\n\n");
  const { result } = reply;
  return (
    <View style={{ gap: 5 }}>
      {text ? <TetMarkdown text={text} /> : null}
      {result
        ? reply.files?.map((file) => (
            <TetAttachment key={file.id} file={file} messageId={result} disabled={disabled} />
          ))
        : null}
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <TetTime at={reply.at} />
        {text ? <TetCopy text={text} /> : null}
        <TetSave text={text} files={result ? reply.files : undefined} messageId={result ?? ""} />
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

/** What a helper delivered, in the place it arrived. Its current state lives in Helpers. */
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
          <Answer reply={reply} disabled={disabled} />
          {open
            ? followUps.map((item) =>
                item.own ? (
                  <FollowUp key={item.id} reply={item} />
                ) : (
                  <Answer key={item.id} reply={item} disabled={disabled} />
                ),
              )
            : null}
          <View style={[styles.actions, { justifyContent: "flex-start", marginLeft: -8 }]}>
            <Action
              label={
                matter.state === "done" && !matter.stopping
                  ? gt`Follow up`
                  : gt`View current status`
              }
              onPress={showHelper}
            />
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
