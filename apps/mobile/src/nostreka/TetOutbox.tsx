import { chosenName, fileKey } from "./selectedFiles";
import { useGT } from "gt-react-native";
import { Text, View } from "react-native";
import { ComposerAttachmentThumbnail } from "../components/ComposerAttachmentStrip";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { TetMarkdown } from "./TetMarkdown";
import type { TetOutgoing } from "./tetClient";

/** A message that Tet has not confirmed yet, below the conversation it will join. */
export function TetOutboxMessage({
  message,
  sending,
  held,
  live,
  onRetry,
  onWithdraw,
}: {
  message: TetOutgoing;
  sending: boolean;
  /** A message before it waits for the person. */
  held: boolean;
  live: boolean;
  onRetry: () => void;
  onWithdraw: (edit: boolean) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { text, attachments = [], tried, stopped } = message;
  const failed = stopped === "rejected" || (stopped === "failed" && !tried);
  const status = sending
    ? gt`Sending…`
    : stopped === "rejected"
      ? gt`Tet rejected this message.`
      : failed
        ? gt`Not sent: an attachment could not be read.`
        : tried
          ? gt`Delivery unconfirmed`
          : held
            ? gt`Waits for the message above`
            : gt`Waiting to send`;
  return (
    <View
      style={{
        alignSelf: "flex-end",
        alignItems: "flex-end",
        maxWidth: "92%",
        gap: 5,
        marginBottom: 14,
      }}
    >
      {message.selected?.map((file) => (
        <Text key={fileKey(file)} style={{ color: colors.text }}>
          {chosenName(file)}
        </Text>
      ))}
      {attachments.length ? (
        <View style={[styles.buttons, { justifyContent: "flex-end" }]}>
          {attachments.map((attachment) => (
            <ComposerAttachmentThumbnail
              key={attachment.id}
              attachment={attachment}
              size={56}
              borderRadius={12}
            />
          ))}
        </View>
      ) : null}
      {text ? (
        <View
          style={{
            paddingVertical: 11,
            paddingHorizontal: 14,
            borderRadius: 19,
            borderBottomRightRadius: 4,
            backgroundColor: colors.bubble,
          }}
        >
          <TetMarkdown text={text} user bubble />
        </View>
      ) : null}
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: failed ? colors.danger : colors.muted, fontSize: 12 }}
      >
        {status}
      </Text>
      {sending ? null : (
        <View style={[styles.buttons, { justifyContent: "flex-end", marginEnd: -8 }]}>
          {stopped === "failed" || (live && tried && !stopped) ? (
            <Action label={gt`Retry`} onPress={onRetry} />
          ) : null}
          {message.reply || message.quote ? null : (
            <Action label={gt`Edit`} onPress={() => onWithdraw(true)} />
          )}
          <Action label={gt`Remove`} onPress={() => onWithdraw(false)} />
        </View>
      )}
    </View>
  );
}
