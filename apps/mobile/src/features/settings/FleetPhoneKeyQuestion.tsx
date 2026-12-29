import { useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { loadPreferences, updatePreferences } from "../../persistence/imperative";

/** Whether to ask now, with the name of the biometrics. Each pairing of this phone is asked once. */
export async function phoneKeyQuestion(): Promise<{ readonly faceId: boolean } | null> {
  const { enabled, canUseBiometrics, biometry } = await session.getPhoneKeyStatus();
  if (enabled || !canUseBiometrics) return null;
  const id = session.getSelfDeviceId();
  if (!id || (await loadPreferences()).fleetPhoneKeyAskedFor === id) return null;
  // Being asked counts, whichever way the person leaves the question. Settings still offers it.
  await updatePreferences(() => ({ fleetPhoneKeyAskedFor: id }));
  return { faceId: biometry === "face-id" };
}

/** Asks after the passphrase was typed, while it is still at hand. */
export function FleetPhoneKeyQuestion({
  passphrase,
  faceId,
  sheet = false,
  onDone,
}: {
  readonly passphrase: string;
  readonly faceId: boolean;
  /** Shows the question in a sheet of its own. */
  readonly sheet?: boolean;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const turnOn = async () => {
    setBusy(true);
    setFailed(false);
    const prompt = faceId ? gt`Confirm with Face ID` : gt`Confirm with your fingerprint or face`;
    const saved = await session.enablePhoneKey(passphrase, prompt).then(
      () => true,
      () => false,
    );
    setBusy(false);
    if (saved) onDone();
    else setFailed(true);
  };

  const question = (
    <View className="gap-5">
      <AppText
        accessibilityRole="header"
        className="text-3xl font-t3-bold tracking-tight text-foreground"
      >
        {gt`In case you lose your passphrase`}
      </AppText>
      <AppText className="text-base leading-6 text-foreground">
        {faceId
          ? gt`You can set a new one on this phone with Face ID, and add other devices the same way.`
          : gt`You can set a new one on this phone with your fingerprint or face, and add other devices the same way.`}
      </AppText>
      <AppText className="text-sm leading-5 text-foreground-muted">
        {faceId
          ? gt`So can anyone else whose face unlocks this phone.`
          : gt`So can anyone else whose finger or face unlocks this phone.`}
      </AppText>
      {failed ? (
        <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
          {gt`Not confirmed. Try again.`}
        </AppText>
      ) : null}
      <View className="gap-2">
        <Button
          fullWidth
          tone="primary"
          label={faceId ? gt`Turn on Face ID` : gt`Turn on`}
          loading={busy}
          disabled={busy}
          onPress={() => void turnOn()}
        />
        <Button fullWidth tone="text" label={gt`Not now`} disabled={busy} onPress={onDone} />
      </View>
    </View>
  );
  if (!sheet) return question;
  return (
    <Modal
      visible
      presentationStyle="pageSheet"
      onRequestClose={() => {
        if (!busy) onDone();
      }}
    >
      <View className="flex-1 bg-sheet">
        <SafeAreaView style={{ flex: 1 }}>
          <ScrollView contentContainerClassName="px-5 pt-8 pb-8">{question}</ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
