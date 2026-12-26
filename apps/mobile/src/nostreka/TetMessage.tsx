import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { useMarkdownPreviewStyles } from "../features/files/FileMarkdownPreview";
import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useDeadlinePassed, useNowMinuteMs } from "../lib/clock";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { useLandscapeColors } from "./Landscape";
import { MessageFold } from "./MessageFold";
import { SaveToSpace } from "./SaveToSpace";
import { TetMarkdown } from "./TetMarkdown";
import { TetAttachment } from "./TetAttachment";
import { styles } from "./TetControls";
import { endEntrustedMatter } from "./reminders";
import { nostrekaTetClient as tet } from "./tetClient";
import { noteName } from "./spaceFiles";
import type {
  TetAnswer,
  TetContactMessage,
  TetThreadRef,
  TetTurnError,
  TetWorkFile,
} from "./tetClient";

export { TetMarkdown };

/** The time alone today, with its date on another day. */
function useTimeLabel(at: string | number) {
  const formatTime = useMessageTimeFormatter();
  const locale = useFormattingLocale();
  const date = new Date(at);
  const time = formatTime(date.toISOString(), date.getTime());
  const today = date.toDateString() === new Date(useNowMinuteMs(true)).toDateString();
  return today
    ? time
    : `${date.toLocaleDateString(locale, { day: "numeric", month: "short" })}, ${time}`;
}

export function TetTime({ at }: { at: string | number }) {
  const colors = useLandscapeColors();
  return <Text style={{ color: colors.muted, fontSize: 12 }}>{useTimeLabel(at)}</Text>;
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

/** A line that opens what is under it. */
function Disclosure({
  label,
  preview,
  icon,
  children,
}: {
  label: string;
  preview?: string;
  icon?: AppSymbolName;
  children: ReactNode;
}) {
  const colors = useLandscapeColors();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[label, preview].filter(Boolean).join(": ")}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}
      >
        {icon ? <SymbolView name={icon} size={14} tintColor={colors.muted} /> : null}
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 14, flexShrink: 1 }}>
          {label}
        </Text>
        {preview ? (
          <Text
            numberOfLines={1}
            style={{ color: open ? colors.muted : colors.text, fontSize: 14, maxWidth: "50%" }}
          >
            {preview}
          </Text>
        ) : null}
        <SymbolView
          name={open ? "chevron.up" : "chevron.down"}
          size={11}
          tintColor={colors.muted}
        />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

function TurnFailure({
  message,
  error,
  live,
  onRetry,
}: {
  message: TetContactMessage;
  error: TetTurnError;
  live: boolean;
  onRetry: (() => void) | null;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { cause, resetAt } = error;
  const time = useTimeLabel(resetAt ?? message.createdAt);
  const renewed = useDeadlinePassed(resetAt ? Date.parse(resetAt) : null);
  const limit = cause === "usage_limit";
  const reason = limit
    ? !resetAt
      ? gt`Tet has used up the limit of its AI model.`
      : renewed
        ? gt`Tet had used up the limit of its AI model. The limit has renewed.`
        : gt`Tet has used up the limit of its AI model. It renews: ${{ time }}.`
    : cause === "provider_error"
      ? gt`The AI provider reported an error.`
      : cause === "transport_error"
        ? gt`The connection to the AI provider was lost.`
        : cause === "permission_error"
          ? gt`Tet needs a new sign-in with its AI provider. The details say more.`
          : cause === "validation_error"
            ? gt`This message could not be handled as it is. The details say why.`
            : gt`Something went wrong on Tet’s side.`;
  return (
    <TetCard accent={colors.danger}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <SymbolView name="exclamationmark.triangle" size={16} tintColor={colors.danger} />
        <Text
          style={{
            color: colors.danger,
            fontSize: 13,
            fontWeight: "600",
            flexShrink: 1,
            marginEnd: 4,
          }}
        >
          {limit ? gt`Usage limit reached` : gt`Tet did not finish`}
        </Text>
        <TetTime at={message.createdAt} />
      </View>
      <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
        {reason}
      </Text>
      {message.text ? (
        <Disclosure label={gt`Details`}>
          <Text selectable style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
            {message.text}
          </Text>
        </Disclosure>
      ) : null}
      {onRetry ? (
        <Button tone="primary" label={gt`Try again`} disabled={!live} onPress={onRetry} />
      ) : null}
    </TetCard>
  );
}

/** A question and what the person answered, on one line until it is opened, as in threads. */
function AnsweredQuestion({
  message,
  answers,
  live,
}: {
  message: TetContactMessage;
  answers: ReadonlyArray<TetAnswer>;
  live: boolean;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const line = (texts: ReadonlyArray<string>) =>
    texts
      .map((text) => text.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" · ");
  const attachments = (files: TetContactMessage["files"]) =>
    files.map((file) => (
      <TetAttachment key={file.id} file={file} messageId={message.id} disabled={!live} />
    ));
  const placed = new Set(answers.flatMap(({ fileIds = [] }) => fileIds));
  return (
    <Disclosure
      icon="bubble.left"
      label={line(answers.map(({ question }) => question)) || gt`Question`}
      preview={
        line(answers.map(({ answer }) => answer)) ||
        message.files.map(({ name }) => name).join(", ") ||
        gt`No answer`
      }
    >
      <View style={{ gap: 10, paddingStart: 22, paddingBottom: 6 }}>
        {answers.map(({ question, answer, fileIds = [] }, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- a sent answer never changes, and questions can repeat
          <View key={index} style={{ gap: 4 }}>
            <Text selectable style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
              {question}
            </Text>
            {answer || !fileIds.length ? (
              <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>
                {answer || gt`No answer`}
              </Text>
            ) : null}
            {attachments(message.files.filter(({ id }) => fileIds.includes(id)))}
          </View>
        ))}
        {attachments(message.files.filter(({ id }) => !placed.has(id)))}
        <TetTime at={message.createdAt} />
      </View>
    </Disclosure>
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

function EntrustedMessageCard({
  id,
  text,
  createdAt,
  live,
}: {
  id: string;
  text: string;
  createdAt: string;
  live: boolean;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const [busy, setBusy] = useState(false);
  const [endedLocally, setEndedLocally] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const split = text.indexOf("\n");
  const title = split < 0 ? text : text.slice(0, split);
  const scope = split < 0 ? "" : text.slice(split + 1);
  const loaded = catalog?.entrusted !== undefined;
  const activeRow = catalog?.entrusted?.find((row) => row.id === id);
  const ended = endedLocally || (loaded && !activeRow);
  const end = async () => {
    if (busy || !live) return;
    const revision = activeRow?.revision;
    const spaceId = activeRow?.spaceId;
    setBusy(true);
    setError(null);
    try {
      await endEntrustedMatter({ id, revision, spaceId });
      setEndedLocally(true);
    } catch {
      setError(gt`Could not confirm the action. Try again.`);
    }
    setBusy(false);
  };
  return (
    <SystemCard>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text
          style={{
            color: colors.muted,
            fontSize: 12,
            fontWeight: "600",
            letterSpacing: 0.3,
          }}
        >
          {gt`Entrusted matter`}
        </Text>
        <TetTime at={createdAt} />
      </View>
      <Text
        selectable
        style={{ color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: "600" }}
      >
        {title}
      </Text>
      {scope ? (
        <Text selectable style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
          {scope}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 13 }}>
          {error}
        </Text>
      ) : null}
      {ended ? (
        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Ended`}</Text>
      ) : (
        <View style={styles.buttons}>
          <Button
            tone="danger"
            size="compact"
            label={gt`Stop watching`}
            disabled={!live || busy}
            loading={busy}
            onPress={() => void end()}
          />
        </View>
      )}
    </SystemCard>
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
  onRetry = null,
  children,
}: {
  message: TetContactMessage;
  openThread: (ref: TetThreadRef) => void;
  /** Files the home keeps for this notification, instead of the message's own. */
  files?: ReadonlyArray<TetWorkFile> | undefined;
  live: boolean;
  /** Sends the message of a failed turn again. */
  onRetry?: (() => void) | null;
  children?: ReactNode;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { eventId = "", text, createdAt, reminder, update } = message;
  const body = { color: colors.text, fontSize: 15, lineHeight: 22 };
  const attachments = (files ?? message.files).map((file) => (
    <TetAttachment key={file.id} file={file} messageId={message.id} disabled={!live} />
  ));
  if (message.error)
    return <TurnFailure message={message} error={message.error} live={live} onRetry={onRetry} />;
  if (message.answers?.length)
    return (
      <View style={{ marginBottom: 8 }}>
        <AnsweredQuestion message={message} answers={message.answers} live={live} />
        {children}
      </View>
    );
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
  if (eventId.startsWith("entrusted/")) {
    return (
      <EntrustedMessageCard
        id={eventId.slice("entrusted/".length)}
        text={text}
        createdAt={createdAt}
        live={live}
      />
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
      {text ? (
        <TetMarkdown text={message.streaming ? `${text} ▍` : text} streaming={message.streaming} />
      ) : null}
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
