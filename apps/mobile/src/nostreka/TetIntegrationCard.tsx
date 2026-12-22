import { useGT } from "gt-react-native";
import { useState } from "react";
import { Text, View } from "react-native";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useNowMinuteMs } from "../lib/clock";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { TetCard } from "./TetMessage";
import { isTetRejection, nostrekaTetClient as tet, type TetIntegrationAction } from "./tetClient";

/** An integration's call that waits for the person, with everything it would send. */
export function TetIntegrationCard({
  action,
  disabled,
}: {
  action: TetIntegrationAction;
  disabled: boolean;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const now = useNowMinuteMs(action.status === "pending");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id, input, outcome } = action;
  const expires = new Date(action.expiresAt);
  const status =
    action.status === "pending" && expires.getTime() <= now ? "expired" : action.status;
  // The home appends the arguments to the title; they are listed in full below.
  const [first, ...parts] = action.summary.split(" · ");
  const name = first || action.integration;
  const title = parts.join(" · ").split(" {")[0] || action.tool;
  const labels = {
    pending: gt`Waiting for you`,
    running: gt`Running…`,
    done: gt`Done`,
    failed: gt`Failed`,
    declined: gt`Declined`,
    expired: gt({ context: "a request past its deadline" })`Expired`,
    continued: gt({ context: "a request that went on without an answer" })`Continued`,
    unknown: gt`Outcome unknown`,
  };
  const result =
    status === "unknown"
      ? gt`Check what happened before asking again.`
      : outcome?.error || outcome?.text;
  const yes = gt`Yes`;
  const no = gt`No`;
  const choices = input
    ? input.choices.map(({ label, value }) => ({
        key: String(value),
        label: label ?? (typeof value === "string" ? value : value ? yes : no),
        choice: value,
      }))
    : [{ key: "approve", label: yes, choice: undefined }];
  const answer = async (approve: boolean, choice?: string | boolean) => {
    if (disabled || sending) return;
    setSending(true);
    setError(null);
    const decision = { id, approve, ...(choice === undefined ? {} : { choice }) };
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
  return (
    <TetCard accent={status === "pending" ? colors.question : undefined}>
      <View style={[styles.actions, { gap: 8 }]}>
        <Text style={{ color: colors.muted, fontSize: 13, flexShrink: 1 }}>{name}</Text>
        <Text
          style={{
            color:
              status === "pending"
                ? colors.question
                : status === "failed"
                  ? colors.danger
                  : colors.accent,
            fontSize: 13,
            fontWeight: "600",
          }}
        >
          {labels[status]}
        </Text>
      </View>
      <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>
        {title}
      </Text>
      <Text selectable style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
        {[
          `${action.integration} · ${action.tool}`,
          ...Object.entries(action.args).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
        ].join("\n")}
      </Text>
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
          <View style={[styles.actions, { justifyContent: "flex-end", flexWrap: "wrap" }]}>
            <Action
              label={input ? gt`Decline` : no}
              disabled={blocked}
              onPress={() => void answer(false)}
            />
            {choices.map(({ key, label, choice }) => (
              <Action
                key={key}
                label={label}
                disabled={blocked}
                onPress={() => void answer(true, choice)}
              />
            ))}
          </View>
        </>
      ) : null}
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
    </TetCard>
  );
}
