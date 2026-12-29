import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import type { FleetPhraseKind } from "../../nostreka/connect/NostrekaConnect.mjs";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { fillPhrase, isWholePhrase, phraseWords } from "../../nostreka/fleetPhrase";

type WordInput = React.ComponentRef<typeof AppTextInput>;

const NO_WORDS: ReadonlyArray<string> = ["", "", "", "", "", ""];

/** The passphrase being typed. The single field opens every Fleet, so it stays while Connect says which kind this is. */
export function useFleetPassphrase(active = true, fleet?: string) {
  const [kind, setKind] = useState<FleetPhraseKind>("own");
  const [own, setOwn] = useState("");
  const [words, setWords] = useState(NO_WORDS);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Connect knows which fields this Fleet needs
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void session.fleetPhraseKind(controller.signal, fleet).then((next) => {
      if (!controller.signal.aborted) setKind(next);
    });
    return () => controller.abort();
  }, [active, fleet]);
  return {
    kind,
    own,
    words,
    setOwn,
    setWords,
    value: kind === "words" && !own ? words.join(" ") : own,
    complete: kind === "words" && !own ? words.every((word) => word.trim()) : own.length > 0,
    clear: () => {
      setOwn("");
      setWords(NO_WORDS);
    },
  };
}

export function FleetPassphraseField({
  phrase,
  disabled,
  inCard = false,
  label: customLabel,
  onSubmit,
}: {
  readonly phrase: ReturnType<typeof useFleetPassphrase>;
  readonly disabled: boolean;
  /** The fields sit on a card, so they need another background. */
  readonly inCard?: boolean;
  readonly label?: string;
  readonly onSubmit: () => void;
}) {
  const gt = useGT();
  const [shown, setShown] = useState(false);
  const inputs = useRef<Array<WordInput | null>>([]);
  const label = customLabel ?? gt`Fleet passphrase`;
  const surface = inCard ? "bg-subtle" : "bg-grouped-card";

  // Someone who began typing in the single field keeps it. It takes the words too.
  if (phrase.kind === "own" || phrase.own) {
    return (
      <View className="gap-2">
        <Text className="text-sm font-t3-medium text-foreground-muted">{label}</Text>
        <View className={cn("flex-row items-center rounded-2xl pr-2", surface)}>
          <AppTextInput
            accessibilityLabel={label}
            autoCapitalize="none"
            autoComplete="current-password"
            autoCorrect={false}
            className="min-h-[52px] flex-1 border-0 bg-transparent px-4 py-3 text-base"
            editable={!disabled}
            onChangeText={phrase.setOwn}
            onSubmitEditing={onSubmit}
            returnKeyType="done"
            secureTextEntry={!shown}
            textContentType="password"
            value={phrase.own}
          />
          <Button
            tone="text"
            label={shown ? gt`Hide` : gt`Show`}
            onPress={() => setShown((value) => !value)}
          />
        </View>
      </View>
    );
  }

  const change = (index: number, text: string) => {
    const typed = phraseWords(text);
    const next = fillPhrase(phrase.words, index, text);
    phrase.setWords(next);
    // A space, hyphen or comma ends the word.
    if (typed.length > 1) {
      const empty = next.findIndex((word) => !word);
      if (empty === -1) inputs.current[isWholePhrase(text) ? 5 : index]?.focus();
      else inputs.current[empty]?.focus();
    } else if (typed.length === 1 && /[^\p{L}]$/u.test(text)) inputs.current[index + 1]?.focus();
  };
  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => "");
    if (phraseWords(text).length > 0) change(0, text);
    // The phone may refuse the clipboard. The field still takes a paste by hand.
    else inputs.current[0]?.focus();
  };

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-t3-medium text-foreground-muted">{label}</Text>
        <Button
          tone="text"
          label={gt`Paste all`}
          disabled={disabled}
          onPress={() => void paste()}
        />
      </View>
      <View className="flex-row flex-wrap justify-between gap-y-2">
        {phrase.words.map((word, index) => (
          <View
            // oxlint-disable-next-line react/no-array-index-key -- the six places never move
            key={index}
            className={cn("w-[49%] flex-row items-center rounded-2xl", surface)}
          >
            <Text className="w-7 text-right text-xs text-foreground-muted" accessible={false}>
              {index + 1}
            </Text>
            <AppTextInput
              ref={(input) => {
                inputs.current[index] = input;
              }}
              accessibilityLabel={gt`Word ${{ number: index + 1 }}`}
              autoCapitalize="none"
              // A password manager fills the whole passphrase into the first field.
              autoComplete={index === 0 ? "current-password" : "off"}
              autoCorrect={false}
              className="min-h-[52px] flex-1 border-0 bg-transparent px-2 py-3 text-base font-t3-medium"
              editable={!disabled}
              // Android's keyboard suggests words in every other field.
              keyboardType={Platform.OS === "android" ? "visible-password" : "default"}
              onChangeText={(text) => change(index, text)}
              onKeyPress={({ nativeEvent }) => {
                if (nativeEvent.key === "Backspace" && !word) inputs.current[index - 1]?.focus();
              }}
              onSubmitEditing={() => (index < 5 ? inputs.current[index + 1]?.focus() : onSubmit())}
              returnKeyType={index < 5 ? "next" : "done"}
              selectTextOnFocus
              spellCheck={false}
              // iOS sets a taller line below the number beside it.
              style={Platform.OS === "ios" ? { lineHeight: 0 } : undefined}
              submitBehavior="submit"
              textContentType={index === 0 ? "password" : "none"}
              value={word}
            />
          </View>
        ))}
      </View>
    </View>
  );
}
