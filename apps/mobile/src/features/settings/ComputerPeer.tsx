import { useIsFocused } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import type { PeerIntent, PeerSetting } from "../../nostreka/connect/NostrekaConnect.d.mts";
import {
  type ManagedComputer,
  nostrekaConnectSession as session,
} from "../../nostreka/connectSession";
import { Field } from "./computerSettings";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function ComputerPeer({
  computer,
  connected,
}: {
  computer: ManagedComputer;
  connected: boolean;
}) {
  const focused = useIsFocused();
  if (!focused || computer.status === "withdrawn") return null;
  return <PeerRow computer={computer} available={connected} />;
}

function PeerRow({ computer, available }: { computer: ManagedComputer; available: boolean }) {
  const gt = useGT();
  const [active, setActive] = useState(AppState.currentState === "active");
  const [setting, setSetting] = useState<PeerSetting>();
  const [sheet, setSheet] = useState<{ intent?: PeerIntent }>();
  const [notice, setNotice] = useState<"changed" | "blocked">();
  const label = gt`Link to my other computers`;
  const explanation = gt`Agents on linked computers can start work and read threads on each other.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drop the displayed choice until the vault is checked again on foreground
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") setSetting(undefined);
      setActive(state !== "background");
    });
    return () => subscription.remove();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- verify the vault after directory changes, focus and a completed prompt
  useEffect(() => {
    if (!available || !active || sheet) return;
    const controller = new AbortController();
    void session.mobilePeer(computer.hostId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setSetting(result);
    });
    return () => controller.abort();
  }, [available, active, computer, sheet]);

  const open = (intent?: PeerIntent) => {
    setNotice(undefined);
    setSheet({ intent });
  };
  const close = (message?: "changed" | "blocked") => {
    setNotice(message);
    setSheet(undefined);
    setSetting(undefined);
  };
  const choice = available ? setting?.choice : undefined;
  if (choice === "blocked" || notice === "blocked")
    return (
      <AppText
        accessibilityRole="alert"
        className="text-foreground-muted"
      >{gt`This computer is blocked.`}</AppText>
    );
  return (
    <>
      <SettingsSection
        footer={choice && setting?.alone ? gt`No other computer has this turned on.` : explanation}
      >
        {typeof choice === "boolean" ? (
          <SettingsSwitchRow
            label={label}
            value={choice}
            subtitle={choice && setting?.alone ? explanation : undefined}
            onValueChange={(enabled) => open({ seen: choice, enabled })}
          />
        ) : (
          <ListActionRow
            label={label}
            disabled={!available}
            onPress={() => open()}
            description={
              choice === null ? gt`Not set yet` : gt`Check this setting with your Fleet passphrase.`
            }
          />
        )}
        {setting?.retry && typeof choice === "boolean" ? (
          <PeerRetry enabled={choice} onPress={() => open({ seen: choice, enabled: choice })} />
        ) : null}
      </SettingsSection>
      {notice === "changed" && !setting?.retry ? (
        <AppText accessibilityRole="alert" className="text-foreground-muted">
          {gt`This setting or computer changed. Check it again.`}
        </AppText>
      ) : null}
      {sheet ? (
        <PeerSheet
          {...sheet}
          available={available && active}
          computer={computer}
          label={label}
          explanation={explanation}
          close={close}
        />
      ) : null}
    </>
  );
}

function PeerRetry({ enabled, onPress }: { enabled: boolean; onPress: () => void }) {
  const gt = useGT();
  return (
    <ListActionRow
      label={gt`Try again`}
      description={
        enabled
          ? gt`The setting was saved, but some links may still need updating.`
          : gt`Other computers may still have access until the links are removed.`
      }
      onPress={onPress}
    />
  );
}

function PeerSheet({
  computer,
  intent,
  available,
  label,
  explanation,
  close,
}: {
  computer: ManagedComputer;
  intent?: PeerIntent;
  available: boolean;
  label: string;
  explanation: string;
  close: (message?: "changed" | "blocked") => void;
}) {
  const gt = useGT();
  const [value, setValue] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<{
    choice: boolean | null;
    retry: boolean;
    decide: (enabled: boolean) => void;
  }>();
  const pending = useRef<AbortController | null>(null);
  const dismiss = () => {
    pending.current?.abort();
    close();
  };
  const background = useEffectEvent(() => {
    setValue("");
    if (pending.current) dismiss();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a trip to a password manager before submission keeps the requested action
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") background();
    });
    return () => {
      subscription.remove();
      pending.current?.abort();
    };
  }, []);
  const action = !intent
    ? gt`Check setting`
    : intent.seen === intent.enabled
      ? gt`Try again`
      : intent.enabled
        ? gt`Turn on`
        : gt`Turn off`;
  const confirm = async () => {
    if (!available || !value || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setFailed(false);
    setValue("");
    try {
      await session.changeMobilePeer(
        computer.hostId,
        value,
        intent,
        (choice, retry) => new Promise((resolve) => setReview({ choice, retry, decide: resolve })),
        request.signal,
      );
      if (!request.signal.aborted) close();
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof Error && "code" in error) {
        if (error.code === "peer-blocked") return close("blocked");
        if (error.code === "peer-retry" || error.code === "peer-cancelled") return close();
      }
      if (error instanceof Error && "status" in error && error.status === 409)
        return close("changed");
      pending.current = null;
      setReview(undefined);
      setBusy(false);
      setFailed(true);
    }
  };
  const choose = (enabled: boolean) => {
    review?.decide(enabled);
    setReview(undefined);
  };
  return (
    <Modal visible presentationStyle="pageSheet" onRequestClose={dismiss}>
      <View className="flex-1 bg-sheet">
        <SafeAreaView style={{ flex: 1 }}>
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-4 px-5 py-6"
          >
            <AppText accessibilityRole="header" textRole="headline" className="font-t3-semibold">
              {computer.name}
            </AppText>
            <AppText className="font-t3-medium">{label}</AppText>
            <AppText className="text-foreground-muted">{explanation}</AppText>
            {!available ? (
              <AppText
                accessibilityRole="alert"
                className="text-foreground-muted"
              >{gt`Your phone is offline.`}</AppText>
            ) : null}
            {review ? (
              <>
                {intent ? (
                  <AppText accessibilityRole="alert">{gt`This setting changed since you opened it.`}</AppText>
                ) : null}
                <SettingsSection
                  title={
                    review.choice === null
                      ? gt`Not set yet`
                      : review.choice
                        ? gt`Currently on`
                        : gt`Currently off`
                  }
                >
                  {review.retry && typeof review.choice === "boolean" ? (
                    <PeerRetry
                      enabled={review.choice}
                      onPress={() => choose(review.choice === true)}
                    />
                  ) : null}
                  {review.choice !== true ? (
                    <ListActionRow label={gt`Turn on`} onPress={() => choose(true)} />
                  ) : null}
                  {review.choice !== false ? (
                    <ListActionRow label={gt`Turn off`} onPress={() => choose(false)} />
                  ) : null}
                  <ListActionRow label={gt`Close`} onPress={dismiss} />
                </SettingsSection>
              </>
            ) : (
              <SettingsSection
                footer={failed ? gt`Check your passphrase and connection.` : undefined}
              >
                <Field
                  label={gt`Fleet passphrase`}
                  value={value}
                  editable={!busy}
                  secureTextEntry
                  onChangeText={setValue}
                  onSubmitEditing={confirm}
                />
                <ListActionRow
                  label={action}
                  disabled={!value || !available}
                  loading={busy}
                  onPress={confirm}
                />
                <ListActionRow label={gt`Cancel`} onPress={dismiss} />
              </SettingsSection>
            )}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
