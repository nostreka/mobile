import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { useMarkdownPreviewStyles } from "../features/files/FileMarkdownPreview";
import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useNowMinuteMs } from "../lib/clock";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { tryOpenWebLink } from "../lib/openExternalUrl";
import { SelectableMarkdownText } from "../native/SelectableMarkdownText";
import { useLandscapeColors } from "./Landscape";
import { SaveToSpace } from "./SaveToSpace";
import { contactFileSave, TetAttachment } from "./TetAttachment";
import { Action, styles } from "./TetControls";
import { noteName } from "./spaceFiles";
import type { TetContactMessage, TetWorkFile } from "./tetClient";

export function TetMarkdown({ text, user = false }: { text: string; user?: boolean }) {
  const colors = useLandscapeColors();
  const { nativeTextStyle } = useMarkdownPreviewStyles();
  return (
    <SelectableMarkdownText
      markdown={text}
      userMessage={user}
      preserveSoftBreaks={user}
      textStyle={{
        ...nativeTextStyle,
        color: colors.text,
        strongColor: colors.text,
        linkColor: colors.accent,
        codeBackgroundColor: colors.surface,
        codeBlockBackgroundColor: colors.surface,
      }}
      onLinkPress={(href) => void tryOpenWebLink(href)}
    />
  );
}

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

/** Saves Tet's words, or a file that came with them. */
export function TetSave({
  text,
  files = [],
  messageId,
}: {
  text: string;
  files?: ReadonlyArray<TetWorkFile> | undefined;
  messageId: string;
}) {
  return text || files.length ? (
    <SaveToSpace
      items={() => [
        ...(text ? [{ name: noteName(text, "Tet"), text }] : []),
        ...files.map((file) => contactFileSave(messageId, file)),
      ]}
    />
  ) : null;
}

function CardHeading({ label, at }: { label: string; at: string }) {
  const colors = useLandscapeColors();
  return (
    <View style={[styles.actions, { gap: 8 }]}>
      <Text style={{ color: colors.accent, fontSize: 13, fontWeight: "600", flexShrink: 1 }}>
        {label}
      </Text>
      <TetTime at={at} />
    </View>
  );
}

function ReviewIntegration({ id }: { id: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
      <Action
        label={gt`Review and connect`}
        onPress={() => navigation.navigate("TetIntegration", { id })}
      />
    </View>
  );
}

export function TetMessage({
  message,
  files,
  live,
  children,
}: {
  message: TetContactMessage;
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
      <TetCard>
        <CardHeading label={label} at={createdAt} />
        <Text selectable style={body}>
          {text}
        </Text>
      </TetCard>
    );
  }
  if (eventId.startsWith("integration-setup/")) {
    return (
      <TetCard>
        <Text selectable style={[body, { fontWeight: "600" }]}>
          {text}
        </Text>
        <ReviewIntegration id={eventId.slice("integration-setup/".length)} />
      </TetCard>
    );
  }
  if (/^sent-(ask|answer):/.test(eventId)) {
    const split = text.indexOf("\n");
    const person = text.slice(0, split);
    return (
      <TetCard>
        <CardHeading
          label={
            eventId.startsWith("sent-ask:")
              ? gt`Question → ${{ person }}`
              : gt`Reply → ${{ person }}`
          }
          at={createdAt}
        />
        <Text selectable style={body}>
          {text.slice(split + 1)}
        </Text>
      </TetCard>
    );
  }
  if (message.role === "user") {
    return (
      <View
        style={{
          alignSelf: "flex-end",
          maxWidth: "92%",
          gap: 5,
          marginBottom: 18,
          paddingVertical: 11,
          paddingHorizontal: 14,
          borderRadius: 19,
          borderBottomRightRadius: 4,
          backgroundColor: colors.bubble,
        }}
      >
        {text ? <TetMarkdown text={text} user /> : null}
        {attachments}
        <TetTime at={createdAt} />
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
          <TetSave text={text} files={files ?? message.files} messageId={message.id} />
        </View>
      )}
      {children}
    </View>
  );
}
