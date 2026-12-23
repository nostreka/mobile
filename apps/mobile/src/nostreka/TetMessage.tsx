import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { useMarkdownPreviewStyles } from "../features/files/FileMarkdownPreview";
import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useNowMinuteMs } from "../lib/clock";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { useLandscapeColors } from "./Landscape";
import { MessageFold } from "./MessageFold";
import { SaveToSpace } from "./SaveToSpace";
import { TetMarkdown } from "./TetMarkdown";
import { TetAttachment } from "./TetAttachment";
import { styles } from "./TetControls";
import { noteName } from "./spaceFiles";
import type { TetContactMessage, TetThreadRef, TetWorkFile } from "./tetClient";

export { TetMarkdown };

export function TetTime({ at }: { at: string | number }) {
  const colors = useLandscapeColors();
  const formatTime = useMessageTimeFormatter();
  const locale = useFormattingLocale();
  const date = new Date(at);
  const time = formatTime(date.toISOString(), date.getTime());
  const today = date.toDateString() === new Date(useNowMinuteMs(true)).toDateString();
  return (
    <Text style={{ color: colors.muted, fontSize: 12 }}>
      {today
        ? time
        : `${date.toLocaleDateString(locale, { day: "numeric", month: "short" })}, ${time}`}
    </Text>
  );
}

export function TetCopy({ text }: { text: string }) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? gt`Copied` : gt`Copy message`}
      style={{ width: 44, height: 32, alignItems: "center", justifyContent: "center" }}
      hitSlop={{ top: 6, bottom: 6 }}
      onPress={() => {
        copyTextWithHaptic(text, { target: "Tet message" });
        setCopied(true);
      }}
    >
      <SymbolView
        name={copied ? "checkmark" : "doc.on.doc"}
        size={14}
        tintColor={copied ? colors.accent : colors.muted}
      />
    </Pressable>
  );
}

export function TetCard({ children, accent }: { children: ReactNode; accent?: string }) {
  const colors = useLandscapeColors();
  return (
    <View
      style={[
        styles.card,
        {
          marginHorizontal: 0,
          marginBottom: 14,
          backgroundColor: colors.quiet,
          borderWidth: 1,
          borderColor: accent ?? colors.rim,
        },
      ]}
    >
      {children}
    </View>
  );
}

export function TetSave({ text, spaceId = "personal" }: { text: string; spaceId?: string }) {
  return <SaveToSpace source={spaceId} items={() => [{ name: noteName(text, "Tet"), text }]} />;
}

/** A notice from the system rather than from a person or an agent. */
function SystemCard({ children }: { children: ReactNode }) {
  const { system } = useLandscapeColors();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        maxWidth: "100%",
        gap: 5,
        marginBottom: 14,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderWidth: 1,
        borderRadius: 12,
        borderColor: system.border,
        backgroundColor: system.background,
      }}
    >
      {children}
    </View>
  );
}

function ReviewIntegration({ id }: { id: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <View style={styles.buttons}>
      <Button
        tone="primary"
        label={gt`Review and connect`}
        onPress={() => navigation.navigate("TetIntegration", { id })}
      />
    </View>
  );
}

function PeerBody({ text }: { text: string }) {
  const colors = useLandscapeColors();
  const {
    nativeTextStyle: { lineHeight },
  } = useMarkdownPreviewStyles();
  const [expanded, setExpanded] = useState(false);
  return (
    <MessageFold
      peer
      text={text}
      lineHeight={lineHeight}
      background={colors.quiet}
      expanded={expanded}
      onToggle={() => setExpanded(!expanded)}
    >
      <TetMarkdown text={text} user />
    </MessageFold>
  );
}

export function TetMessage({
  openThread,
  message,
  files,
  live,
  children,
}: {
  message: TetContactMessage;
  openThread: (ref: TetThreadRef) => void;
  /** Files the home keeps for this notification, instead of the message's own. */
  files?: ReadonlyArray<TetWorkFile> | undefined;
  live: boolean;
  children?: ReactNode;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { eventId = "", text, createdAt, reminder, update } = message;
  const body = { color: colors.text, fontSize: 15, lineHeight: 22 };
  const attachments = (files ?? message.files).map((file) => (
    <TetAttachment key={file.id} file={file} messageId={message.id} disabled={!live} />
  ));
  if (reminder || update) {
    const state =
      update?.state === "failed"
        ? gt`Failed`
        : update?.state === "stalled"
          ? gt`Unconfirmed after 30 min online`
          : update?.state === "offline"
            ? gt`Offline for 24 h`
            : null;
    const label = [
      update ? gt`Host update` : gt`Reminder`,
      ...(update?.build != null ? [gt`Build ${{ build: String(update.build) }}`] : []),
      ...(state ? [state] : []),
      ...(reminder?.late ? [gt({ context: "a reminder shown after its time" })`late`] : []),
    ].join(" · ");
    return (
      <SystemCard>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <SymbolView
            name={update ? "exclamationmark.triangle" : "bell.badge"}
            size={16}
            tintColor={colors.system.heading}
          />
          <Text
            style={{
              color: colors.system.heading,
              fontSize: 13,
              fontWeight: "600",
              flexShrink: 1,
              marginEnd: 4,
            }}
          >
            {label}
          </Text>
          <TetTime at={createdAt} />
        </View>
        <Text selectable style={body}>
          {text}
        </Text>
      </SystemCard>
    );
  }
  if (eventId.startsWith("integration-setup/")) {
    return (
      <SystemCard>
        <Text selectable style={[body, { fontWeight: "600" }]}>
          {text}
        </Text>
        <ReviewIntegration id={eventId.slice("integration-setup/".length)} />
      </SystemCard>
    );
  }
  if (/^sent-(ask|answer):/.test(eventId)) {
    const split = text.indexOf("\n");
    const person = text.slice(0, split);
    return (
      <View
        style={{
          gap: 2,
          marginBottom: 14,
          paddingStart: 12,
          borderStartWidth: 2,
          borderColor: colors.line,
        }}
      >
        <Text style={{ color: colors.muted, fontSize: 12, fontWeight: "500" }}>
          {eventId.startsWith("sent-ask:")
            ? gt`Question → ${{ person }}`
            : gt`Reply → ${{ person }}`}
        </Text>
        <Text selectable style={body}>
          {text.slice(split + 1)}
        </Text>
      </View>
    );
  }
  if (message.agent) {
    const { agentRef, author } = message;
    return (
      <View
        style={[
          styles.card,
          {
            marginHorizontal: 0,
            marginBottom: 14,
            paddingVertical: 8,
            gap: 4,
            backgroundColor: colors.quiet,
            borderWidth: 1,
            borderStartWidth: 4,
            borderColor: colors.rim,
          },
        ]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <SymbolView name="bubble.left.and.bubble.right" size={16} tintColor={colors.muted} />
          <Text
            numberOfLines={1}
            accessibilityRole={agentRef ? "link" : undefined}
            onPress={agentRef ? () => openThread(agentRef) : undefined}
            style={{
              flexShrink: 1,
              paddingVertical: 8,
              color: agentRef ? colors.accent : colors.text,
              fontWeight: "600",
            }}
          >
            {author}
          </Text>
          <View style={{ marginStart: "auto" }}>
            <TetTime at={createdAt} />
          </View>
        </View>
        {attachments}
        {text ? (
          <>
            <PeerBody key={message.id} text={text} />
            <View style={{ flexDirection: "row", alignItems: "center", marginStart: -15 }}>
              <TetCopy text={text} />
              <TetSave text={text} />
            </View>
          </>
        ) : null}
        {children}
      </View>
    );
  }
  if (message.role === "user") {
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
        {attachments}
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
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <TetTime at={createdAt} />
          {text ? <TetSave text={text} /> : null}
        </View>
        {children}
      </View>
    );
  }
  return (
    <View style={styles.message}>
      {text ? <TetMarkdown text={message.streaming ? `${text} ▍` : text} /> : null}
      {attachments}
      {message.streaming ? null : (
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <TetTime at={createdAt} />
          {text ? <TetCopy text={text} /> : null}
          {text ? <TetSave text={text} /> : null}
        </View>
      )}
      {children}
    </View>
  );
}
