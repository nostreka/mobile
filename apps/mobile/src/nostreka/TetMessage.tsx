import { useNavigation } from "@react-navigation/native";
import { useGT, plural, part } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { useMarkdownPreviewStyles } from "../features/files/FileMarkdownPreview";
import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useNowMinuteMs } from "../lib/clock";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { useLandscapeColors } from "./Landscape";
import { SaveToSpace } from "./SaveToSpace";
import { TetMarkdown } from "./TetMarkdown";
import { TetAttachment } from "./TetAttachment";
import { Action, styles } from "./TetControls";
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

function PeerBody({ text }: { text: string }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const {
    nativeTextStyle: { lineHeight },
  } = useMarkdownPreviewStyles();
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const folded = long && !expanded;
  const count = text.match(/\S+/gu)?.length ?? 0;
  return (
    <>
      <View style={folded ? { maxHeight: lineHeight * 3, overflow: "hidden" } : undefined}>
        <View
          onLayout={(event) => {
            if (!folded) setLong(event.nativeEvent.layout.height > lineHeight * 5 + 1);
          }}
        >
          <TetMarkdown text={text} user />
        </View>
        {folded ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              right: 0,
              height: lineHeight,
              experimental_backgroundImage: `linear-gradient(to bottom, ${colors.quiet}00, ${colors.quiet})`,
            }}
          />
        ) : null}
      </View>
      {long ? (
        <View style={{ alignItems: "flex-start", marginStart: -8 }}>
          <Action
            label={
              expanded
                ? gt`Show less`
                : gt`Show full message · ${plural({ count }, { one: part`${{ count }} word`, other: part`${{ count }} words` })}`
            }
            onPress={() => setExpanded(!expanded)}
          />
        </View>
      ) : null}
    </>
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
          <TetTime at={createdAt} />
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
