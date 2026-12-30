import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { useLandscapeColors } from "./Landscape";
import type { Choice } from "./spaceQueue";
import { Action } from "./TetControls";

/** The next question comes up under the finger. The second tap of a double tap is not an answer to it. */
const SETTLE_MS = 350;

/** Runs what a tap asks for once the question has been on screen for a moment. */
export function useSettledTap() {
  const [shown] = useState(Date.now);
  return (run: () => void) => {
    if (Date.now() - shown >= SETTLE_MS) run();
  };
}

export function OptionMark({ selected, multiple }: { selected: boolean; multiple: boolean }) {
  const colors = useLandscapeColors();
  return (
    <View
      style={{
        width: 18,
        height: 18,
        marginTop: 1,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderRadius: multiple ? 4 : 9,
        borderColor: selected ? colors.accent : colors.muted,
        backgroundColor: selected ? colors.accent : colors.paper,
      }}
    >
      {!selected ? null : multiple ? (
        <SymbolView name="checkmark" size={11} tintColor={colors.paper} weight="bold" />
      ) : (
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.paper }} />
      )}
    </View>
  );
}

/** Answers to choose from. With `selected` a tap only marks one, and otherwise it answers. */
export function ChoiceList({
  choices,
  selected,
  multiple = false,
  disabled = false,
  preview,
  onChoose,
}: {
  choices: readonly Choice[];
  selected?: ReadonlySet<string>;
  multiple?: boolean;
  disabled?: boolean;
  /** Shows what an answer brings, for a choice that has it. */
  preview?: (markdown: string) => ReactNode;
  onChoose: (choice: Choice) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <View style={{ gap: 8 }}>
      {choices.map((choice) => {
        const checked = selected?.has(choice.value) === true;
        return (
          <View key={choice.value} style={{ gap: 6 }}>
            <Pressable
              accessibilityRole={!selected ? "button" : multiple ? "checkbox" : "radio"}
              accessibilityState={selected ? { checked, disabled } : { disabled }}
              disabled={disabled}
              onPress={() => onChoose(choice)}
              style={({ pressed }) => ({
                minHeight: 48,
                flexDirection: "row",
                alignItems: "center",
                gap: 11,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: checked ? colors.accent : colors.rim,
                backgroundColor: checked || pressed ? colors.surface : colors.quiet,
                opacity: disabled ? 0.6 : 1,
              })}
            >
              {selected ? <OptionMark selected={checked} multiple={multiple} /> : null}
              <View style={{ flex: 1, gap: 2 }}>
                <Text
                  style={{ color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: "600" }}
                >
                  {choice.label}
                  {choice.recommended ? (
                    <Text style={{ color: colors.accent, fontSize: 13 }}>
                      {"  "}
                      {gt({ context: "the answer an agent advises" })`Recommended`}
                    </Text>
                  ) : null}
                </Text>
                {choice.hint ? (
                  <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
                    {choice.hint}
                  </Text>
                ) : null}
              </View>
            </Pressable>
            {choice.preview ? preview?.(choice.preview) : null}
          </View>
        );
      })}
    </View>
  );
}

/** One line that grows with the text. */
export function AnswerField({
  label,
  value,
  editable = true,
  onChange,
}: {
  label: string;
  value: string;
  editable?: boolean;
  onChange: (value: string) => void;
}) {
  const colors = useLandscapeColors();
  return (
    <TextInput
      accessibilityLabel={label}
      placeholder={label}
      placeholderTextColor={colors.muted}
      multiline
      // The home refuses a longer answer.
      maxLength={10_000}
      editable={editable}
      value={value}
      onChangeText={onChange}
      style={{
        minHeight: 46,
        maxHeight: 160,
        paddingHorizontal: 14,
        paddingTop: 12,
        paddingBottom: 12,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: colors.rim,
        fontSize: 16,
        color: colors.text,
        backgroundColor: colors.paper,
      }}
    />
  );
}

/** Leaves the matter to agents. `text` is what goes to them. */
export function useTrustAnswer() {
  const gt = useGT();
  return {
    label: gt({
      context: "what the person says to an agent to leave the matter to it",
    })`You handle it`,
    text: gt({
      context: "sent to an agent as the person's answer",
    })`You handle it. I trust you to decide and see this through.`,
  };
}

/** What was answered last, for as long as it can be taken back. */
export function SentAnswer({ text, onUndo }: { text: string; onUndo: () => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6 }}
    >
      <SymbolView name="checkmark" size={14} tintColor={colors.success} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.muted, fontSize: 14 }}>
        {text.split("\n")[0]}
      </Text>
      <Action label={gt`Undo`} onPress={onUndo} />
    </View>
  );
}

/**
 * Later on the left, and what sends or has been sent on the right, so that nothing moves. An answer
 * can be taken back while the next one is written, so then it gets a line of its own.
 */
export function AnswerFooter({
  onLater,
  sent,
  children,
}: {
  onLater?: (() => void) | undefined;
  sent?: ReactNode;
  children?: ReactNode;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  if (!onLater && !sent && !children) return null;
  const later = gt({ context: "verb, puts a task off" })`Later`;
  const line = {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 12,
  } as const;
  return (
    <>
      <View style={line}>
        {onLater ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={later}
            onPress={onLater}
            style={{
              minHeight: 44,
              marginRight: "auto",
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingRight: 8,
            }}
          >
            <SymbolView name="clock" size={16} tintColor={colors.muted} />
            <Text style={{ color: colors.muted, fontSize: 14, fontWeight: "600" }}>{later}</Text>
          </Pressable>
        ) : null}
        {children || sent}
      </View>
      {children && sent ? <View style={line}>{sent}</View> : null}
    </>
  );
}
