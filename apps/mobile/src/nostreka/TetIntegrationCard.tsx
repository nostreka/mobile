import { formatBytes } from "@t3tools/shared/formatBytes";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, Text, useWindowDimensions, View } from "react-native";
import { Button } from "../components/ui/Button";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useNowMinuteMs } from "../lib/clock";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { TetCard } from "./TetMessage";
import { isTetRejection, nostrekaTetClient as tet, type TetIntegrationAction } from "./tetClient";

function addresses(value: unknown) {
  if (!Array.isArray(value)) return "";
  return value.map(({ name, email }) => (name ? name + " <" + email + ">" : email)).join(", ");
}

function MailDraft({ args }: Pick<TetIntegrationAction, "args">) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [expanded, setExpanded] = useState(false);
  const [height, setHeight] = useState(0);
  const limit = 8 * Math.ceil(21 * useWindowDimensions().fontScale);
  const files = Array.isArray(args.attachments)
    ? args.attachments
        .map(({ name, size }) =>
          [name || gt`Attachment`, typeof size === "number" && formatBytes(size)]
            .filter(Boolean)
            .join(" · "),
        )
        .join("\n")
    : "";
  const fields = [
    [gt`From`, addresses(args.from)],
    [gt`To`, addresses(args.to)],
    [gt`Cc`, addresses(args.cc)],
    [gt`Bcc`, addresses(args.bcc)],
    [gt`Subject`, String(args.subject || gt`No subject`)],
    [gt`Attachments`, files],
  ];
  return (
    <View style={{ gap: 6 }}>
      {fields.map(([label, value]) =>
        value ? (
          <Text key={label} selectable style={{ color: colors.text, lineHeight: 20 }}>
            <Text style={{ color: colors.muted }}>
              {label}
              {": "}
            </Text>
            {value}
          </Text>
        ) : null,
      )}
      <View style={{ borderTopWidth: 1, borderTopColor: colors.rim, paddingTop: 10 }}>
        {/* Only a scroll view reports the full height of clipped text. */}
        <ScrollView
          scrollEnabled={false}
          style={{ maxHeight: expanded ? undefined : limit }}
          onContentSizeChange={(_, full) => setHeight(full)}
        >
          <Text selectable style={{ color: colors.text, lineHeight: 21 }}>
            {String(args.body)}
            {typeof args.htmlText === "string" ? (
              <Text>
                {"\n\n"}
                <Text
                  style={{ color: colors.question }}
                >{gt`The HTML version has different text.`}</Text>
                {"\n"}
                {args.htmlText}
              </Text>
            ) : null}
          </Text>
        </ScrollView>
        {!expanded && height > limit ? (
          <Button
            tone="text"
            label={gt({ context: "expand the whole email draft" })`Show all`}
            onPress={() => setExpanded(true)}
          />
        ) : null}
      </View>
    </View>
  );
}

/** An integration's call that waits for the person, with everything it would send. */
export function TetIntegrationCard({
  action,
  disabled,
  space,
  source,
}: {
  action: TetIntegrationAction;
  disabled: boolean;
  /** The Space's name, when it is worth telling apart. */
  space?: string | undefined;
  /** The conversation that asked, for a card shown elsewhere. */
  source?: { readonly label: string; readonly onOpen: () => void };
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const now = useNowMinuteMs(action.status === "pending");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id, input, outcome, always, receipt } = action;
  const expires = new Date(action.expiresAt);
  const status =
    action.status === "pending" && expires.getTime() <= now ? "expired" : action.status;
  // The home appends the arguments to the title; they are listed in full below.
  const [first, ...parts] = action.summary.split(" · ");
  const name = first || action.integration;
  const title = receipt
    ? gt`Sending without asking`
    : parts.join(" · ").split(" {")[0] || action.tool;
  const labels = {
    pending: gt`Waiting for you`,
    running: gt`Running…`,
    done: gt({ context: "state of a helper or a request" })`Done`,
    failed: gt({ context: "state of a helper or a request" })`Failed`,
    declined: gt`Declined`,
    expired: gt({ context: "a request past its deadline" })`Expired`,
    continued: gt({ context: "a request that went on without an answer" })`Continued`,
    unknown: gt`Outcome unknown`,
  };
  const { name: file, projectName } = action.args;
  // Other servers can offer a tool with this name and these arguments, so only the home's own
  // field may replace what an answered action returned.
  const project = action.copiesTo ?? (status === "pending" ? projectName : undefined);
  const saveCopy =
    action.tool === "save_mail_attachment" &&
    typeof file === "string" &&
    typeof project === "string" &&
    typeof action.args.projectId === "string" &&
    typeof action.args.blobId === "string" &&
    typeof action.args.id === "string";
  const result =
    status === "unknown"
      ? gt`Check what happened before asking again.`
      : outcome?.error ||
        (status === "done" && action.copiesTo !== undefined ? undefined : outcome?.text);
  const draft =
    action.tool === "send_mail" &&
    typeof action.args.body === "string" &&
    Array.isArray(action.args.from);
  const yes = saveCopy ? gt`Save copy` : draft ? gt`Send` : gt`Yes`;
  const no = gt`No`;
  const choices = input
    ? input.choices.map(({ label, value }) => ({
        key: String(value),
        label: label ?? (typeof value === "string" ? value : value ? yes : no),
        choice: value,
      }))
    : [{ key: "approve", label: yes, choice: undefined }];
  const onlyRecipient =
    [action.args.to, action.args.cc, action.args.bcc].flatMap((list) => list ?? []).length === 1;
  const answer = async (
    approve: boolean,
    { choice, always }: { choice?: string | boolean | undefined; always?: string } = {},
  ) => {
    if (disabled || sending) return;
    setSending(true);
    setError(null);
    const decision = {
      id,
      approve,
      ...(choice === undefined ? {} : { choice }),
      ...(always === undefined ? {} : { always }),
    };
    try {
      await tet.resolveIntegrationAction(decision);
    } catch (cause) {
      setError(
        isTetRejection(cause)
          ? gt`Tet rejected this request.`
          : gt`Could not confirm the action. Try again.`,
      );
    }
    setSending(false);
  };
  const blocked = disabled || sending;
  const color =
    status === "pending"
      ? colors.question
      : status === "done"
        ? colors.success
        : status === "failed"
          ? colors.danger
          : status === "declined" || status === "expired"
            ? colors.muted
            : colors.accent;
  const recipients = receipt?.recipients.join(", ");
  const subject = receipt?.subject || gt`No subject`;
  if (receipt && (status === "done" || status === "running")) {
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
        <Text selectable style={{ color: colors.muted, fontSize: 12, fontWeight: "500" }}>
          {status === "done"
            ? gt({ context: "receipt of an email Tet sent" })`Sent → ${{ recipients }}`
            : gt({ context: "an email on its way" })`Sending… → ${{ recipients }}`}
        </Text>
        <Text selectable style={{ color: colors.text, lineHeight: 21 }}>
          {subject}
        </Text>
      </View>
    );
  }
  return (
    <TetCard accent={status === "pending" ? colors.question : undefined}>
      <View style={[styles.actions, { gap: 8 }]}>
        <Text style={{ color: colors.text, fontWeight: "600", flexShrink: 1 }}>{name}</Text>
        <Text style={{ color, fontSize: 13, fontWeight: "600" }}>{labels[status]}</Text>
      </View>
      {space || source ? (
        <View style={[styles.actions, { gap: 8 }]}>
          <Text style={{ color: colors.muted, fontSize: 13, flexShrink: 1 }}>{space}</Text>
          {source ? <Action label={source.label} onPress={source.onOpen} /> : null}
        </View>
      ) : null}
      {draft ? (
        <MailDraft args={action.args} />
      ) : (
        <>
          <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>
            {saveCopy ? gt`Save a copy of ${{ file }} in the project “${{ project }}”?` : title}
          </Text>
          {saveCopy ? (
            <Text style={{ color: colors.text, lineHeight: 20 }}>
              {gt`The project keeps its own copy even if you disconnect your email account.`}
            </Text>
          ) : null}
          <View style={{ borderStartWidth: 2, borderColor: colors.rim, paddingStart: 10 }}>
            <Text selectable style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
              {(receipt
                ? [`${gt`To`}: ${recipients}`, `${gt`Subject`}: ${subject}`]
                : [
                    `${action.integration} · ${action.tool}`,
                    ...Object.entries(action.args).map(
                      ([key, value]) => `${key}: ${JSON.stringify(value)}`,
                    ),
                  ]
              ).join("\n")}
            </Text>
          </View>
        </>
      )}
      {input ? (
        <>
          <Text
            style={{ color: colors.muted, fontSize: 12 }}
          >{gt`Question from the integration`}</Text>
          <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>
            {input.message}
          </Text>
        </>
      ) : null}
      {result ? (
        <Text selectable style={{ color: colors.text, lineHeight: 20 }}>
          {result}
        </Text>
      ) : null}
      {status === "pending" ? (
        <>
          <Text style={{ color: colors.muted, fontSize: 12 }}>
            {gt`Expires ${{ time: expires.toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }) }}`}
          </Text>
          <View style={styles.buttons}>
            {choices.map(({ key, label, choice }) => (
              <Button
                key={key}
                tone="primary"
                label={label}
                disabled={blocked}
                onPress={() => void answer(true, { choice })}
              />
            ))}
            {always ? (
              <Button
                tone="outline"
                label={
                  onlyRecipient
                    ? gt`Send and always to this person`
                    : gt`Send and always to ${{ recipient: always }}`
                }
                disabled={blocked}
                onPress={() => void answer(true, { always })}
              />
            ) : null}
            <Button
              tone="outline"
              label={input ? gt`Decline` : no}
              disabled={blocked}
              onPress={() => void answer(false)}
            />
          </View>
        </>
      ) : null}
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
    </TetCard>
  );
}
