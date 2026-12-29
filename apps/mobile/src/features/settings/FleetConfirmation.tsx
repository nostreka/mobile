import { AppState, Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { FleetPassphraseField, useFleetPassphrase } from "./FleetPassphraseField";
import { FleetPhoneKeyQuestion, phoneKeyQuestion } from "./FleetPhoneKeyQuestion";
import { SettingsSection } from "./components/SettingsSection";

export interface FleetConfirmationResult {
  readonly changed: boolean;
  readonly added: ReadonlyArray<string>;
}

export function FleetConfirmation(props: {
  readonly title?: string;
  readonly target?: string;
  readonly description?: string;
  readonly confirmLabel?: string;
  readonly onSuccess: (result: FleetConfirmationResult) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [question, setQuestion] = useState<{
    readonly passphrase: string;
    readonly faceId: boolean;
    readonly result: FleetConfirmationResult;
  } | null>(null);
  if (question) {
    const done = () => props.onSuccess(question.result);
    return (
      <Modal visible presentationStyle="pageSheet" onRequestClose={done}>
        <View className="flex-1 bg-sheet">
          <SafeAreaView style={{ flex: 1 }}>
            <ScrollView contentContainerClassName="px-5 pt-8 pb-8">
              <FleetPhoneKeyQuestion
                passphrase={question.passphrase}
                faceId={question.faceId}
                onDone={done}
              />
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
    );
  }
  return (
    <Modal visible presentationStyle="pageSheet" onRequestClose={props.onCancel}>
      <View className="flex-1 bg-sheet">
        <SafeAreaView style={{ flex: 1 }}>
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-4 px-5 pt-6 pb-8"
          >
            <AppText
              accessibilityRole="header"
              textRole="headline"
              className="text-center font-t3-semibold"
            >
              {props.title ?? gt`Unlock Fleet`}
            </AppText>
            {props.target ? (
              <AppText className="text-center font-t3-medium text-foreground">
                {props.target}
              </AppText>
            ) : null}
            {props.description ? (
              <AppText className="text-center text-sm text-foreground-muted">
                {props.description}
              </AppText>
            ) : null}
            <FleetPassphraseConfirmation
              confirmLabel={props.confirmLabel}
              description={props.description}
              onSuccess={async (result, passphrase) => {
                const ask = await phoneKeyQuestion().catch(() => null);
                if (ask) setQuestion({ ...ask, passphrase, result });
                else props.onSuccess(result);
              }}
              onCancel={props.onCancel}
            />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const unlockForManagement = (
  passphrase: string,
  signal: AbortSignal,
): Promise<FleetConfirmationResult> => session.unlockFleetForManagement(passphrase, signal);

export function FleetPassphraseConfirmation({
  confirmLabel,
  description,
  unlock = unlockForManagement,
  onSuccess,
  onCancel,
}: {
  readonly confirmLabel?: string;
  readonly description?: string;
  readonly unlock?: typeof unlockForManagement;
  readonly onSuccess?: (result: FleetConfirmationResult, passphrase: string) => void;
  readonly onCancel?: () => void;
}) {
  const gt = useGT();
  const phrase = useFleetPassphrase();
  const { clear } = phrase;
  const clearOnLeave = useEffectEvent(clear);
  const [failure, setFailure] = useState<"wrong" | "network" | "outdated" | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the prompt cancels the vault read
  useEffect(() => () => request.current?.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clear typed passphrase when leaving the app, keeping the prompt open
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") clearOnLeave();
    });
    return () => subscription.remove();
  }, []);
  const confirm = async () => {
    if (!phrase.complete || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailure(null);
    await unlock(phrase.value, controller.signal).then(
      (result) => {
        clear();
        if (!controller.signal.aborted) onSuccess?.(result, phrase.value);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const { status, code } = (error ?? {}) as {
          readonly status?: unknown;
          readonly code?: unknown;
        };
        setFailure(status === 403 ? "wrong" : code === "stale-fleet" ? "outdated" : "network");
      },
    );
    request.current = null;
    setBusy(false);
  };
  const footer =
    failure === "wrong"
      ? phrase.kind === "words"
        ? gt`Passphrase doesn’t match. Check the spelling and word order.`
        : gt`Passphrase doesn’t match. Try again.`
      : failure === "outdated"
        ? gt`The copy of Fleet is out of date. Try again when Connect is back.`
        : failure === "network"
          ? gt`Couldn’t check the passphrase. Check your connection and try again.`
          : description
            ? undefined
            : gt`Refresh access to your computers and allow provider sign-ins for 30 minutes.`;
  return (
    <SettingsSection footer={footer}>
      <View className="px-4 py-3">
        <FleetPassphraseField
          phrase={phrase}
          disabled={busy}
          inCard
          onSubmit={() => void confirm()}
        />
      </View>
      <ListActionRow
        label={confirmLabel ?? gt`Unlock`}
        disabled={!phrase.complete}
        loading={busy}
        onPress={confirm}
      />
      {onCancel ? <ListActionRow label={gt`Cancel`} onPress={onCancel} /> : null}
    </SettingsSection>
  );
}
