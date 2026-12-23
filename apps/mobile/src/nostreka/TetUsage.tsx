import { formatTokens } from "@t3tools/shared/usageFormat";
import { useGT } from "gt-react-native";
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useLandscapeColors } from "./Landscape";
import { TetPage, useTetRead } from "./TetPage";
import { nostrekaTetClient as tet } from "./tetClient";

interface TetUsage {
  readonly rows: ReadonlyArray<{
    readonly purpose: string;
    readonly model: string;
    readonly runs: number;
    /** Runs whose provider reported no usage. */
    readonly uncounted: number;
    readonly input: number;
    /** The part of `input` read from the provider's cache. */
    readonly cached: number;
    readonly output: number;
  }>;
}

export function TetUsageScreen() {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const [usageDays, setUsageDays] = useState(7);
  const { data, status } = useTetRead(
    useCallback(
      (signal: AbortSignal) =>
        tet.call<{ readonly usage?: TetUsage }>("tetModel", "personal", { usageDays }, signal),
      [usageDays],
    ),
  );
  const purposes: Readonly<Record<string, string>> = {
    conversation: gt({ context: "what Tet used tokens for" })`Conversation`,
    events: gt({ context: "what Tet used tokens for" })`Matters and checks`,
    memory: gt({ context: "what Tet used tokens for" })`Memory`,
    ideas: gt({ context: "what Tet used tokens for" })`Ideas`,
    history: gt({ context: "what Tet used tokens for" })`Answers from history`,
    authorization: gt({ context: "what Tet used tokens for" })`Checking your permission`,
    people: gt({ context: "what Tet used tokens for" })`Answers to other people’s Tets`,
    skill: gt({ context: "what Tet used tokens for" })`Microagents`,
    helper: gt({ context: "what Tet used tokens for" })`Release helpers`,
  };
  const count = (value: number) => formatTokens(value, locale);
  return (
    <TetPage title={gt`Token usage`}>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 8 }}>
        {[7, 30].map((days) => {
          const checked = days === usageDays;
          return (
            <Pressable
              key={days}
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              onPress={() => setUsageDays(days)}
              style={{
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 14,
                borderRadius: 18,
                backgroundColor: checked ? colors.surface : undefined,
              }}
            >
              <Text style={{ color: checked ? colors.text : colors.accent, fontWeight: "600" }}>
                {days === 7 ? gt`Last 7 days` : gt`Last 30 days`}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {status}
      {data && !data.usage ? (
        <Text style={{ color: colors.muted }}>{gt`Update your Tet home to see its usage.`}</Text>
      ) : null}
      {data?.usage?.rows.length === 0 ? (
        <Text style={{ color: colors.muted }}>{gt`Nothing yet.`}</Text>
      ) : null}
      {data?.usage?.rows.map((row) => (
        <View key={`${row.purpose} ${row.model}`} style={{ gap: 4 }}>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
            {purposes[row.purpose] ?? row.purpose}
          </Text>
          <Text
            style={{
              color: colors.muted,
              fontSize: 13,
              lineHeight: 19,
              fontVariant: ["tabular-nums"],
            }}
          >
            {[
              row.model,
              gt`Runs: ${{ runs: count(row.runs) }}`,
              row.cached
                ? gt`Input: ${{ input: count(row.input) }} (cached: ${{ cached: count(row.cached) }})`
                : gt`Input: ${{ input: count(row.input) }}`,
              gt`Output: ${{ output: count(row.output) }}`,
              row.uncounted ? gt`Not counted: ${{ runs: count(row.uncounted) }}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      ))}
    </TetPage>
  );
}
