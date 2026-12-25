import { AppState, Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { Field } from "./computerSettings";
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
              onSuccess={props.onSuccess}
              onCancel={props.onCancel}
            />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

export function FleetPassphraseConfirmation({
  confirmLabel,
  description,
  onSuccess,
  onCancel,
}: {
  readonly confirmLabel?: string;
  readonly description?: string;
  readonly onSuccess?: (result: FleetConfirmationResult) => void;
  readonly onCancel?: () => void;
}) {
  const gt = useGT();
  const [value, setValue] = useState("");
  const [failure, setFailure] = useState<"wrong" | "network" | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the prompt cancels the vault read
  useEffect(() => () => request.current?.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clear typed passphrase when leaving the app, keeping the prompt open
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") setValue("");
    });
    return () => subscription.remove();
  }, []);
  const confirm = async () => {
    if (!value || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailure(null);
    const typed = value;
    setValue("");
    await session.unlockFleetForManagement(typed, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) onSuccess?.(result);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const status =
          typeof error === "object" && error !== null && "status" in error
            ? (error as { readonly status?: unknown }).status
            : undefined;
        setFailure(status === 403 ? "wrong" : "network");
      },
    );
    request.current = null;
    setBusy(false);
  };
  const footer =
    failure === "wrong"
      ? gt`Passphrase doesn’t match. Try again.`
      : failure === "network"
        ? gt`Couldn’t check the passphrase. Check your connection and try again.`
        : description
          ? undefined
          : gt`Refresh access to your computers and allow provider sign-ins for 30 minutes.`;
  return (
    <SettingsSection footer={footer}>
      <Field
        label={gt`Fleet passphrase`}
        secureTextEntry
        value={value}
        editable={!busy}
        onChangeText={setValue}
        onSubmitEditing={confirm}
      />
      <ListActionRow
        label={confirmLabel ?? gt`Unlock`}
        disabled={!value}
        loading={busy}
        onPress={confirm}
      />
      {onCancel ? <ListActionRow label={gt`Cancel`} onPress={onCancel} /> : null}
    </SettingsSection>
  );
}
