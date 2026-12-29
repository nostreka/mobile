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
  const { fleetPhoneKeyAskedFor } = await loadPreferences();
  return fleetPhoneKeyAskedFor === session.getSelfDeviceId()
    ? null
    : { faceId: biometry === "face-id" };
}

/** Asks after the passphrase was typed, while it is still at hand. */
export function FleetPhoneKeyQuestion({
  passphrase,
  faceId,
  onDone,
}: {
  readonly passphrase: string;
  readonly faceId: boolean;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const finish = async () => {
    const id = session.getSelfDeviceId();
    if (id) await updatePreferences(() => ({ fleetPhoneKeyAskedFor: id })).catch(() => {});
    onDone();
  };
  const turnOn = async () => {
    setBusy(true);
    setFailed(false);
    const prompt = faceId ? gt`Confirm with Face ID` : gt`Confirm with your fingerprint or face`;
    const saved = await session.enablePhoneKey(passphrase, prompt).then(
      () => true,
      () => false,
    );
    if (saved) await finish();
    else setFailed(true);
    setBusy(false);
  };

  return (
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
        <Button
          fullWidth
          tone="text"
          label={gt`Not now`}
          disabled={busy}
          onPress={() => void finish()}
        />
      </View>
    </View>
  );
}

export function FleetPhoneKeyQuestionSheet(
  props: React.ComponentProps<typeof FleetPhoneKeyQuestion>,
) {
  return (
    <Modal visible presentationStyle="pageSheet" onRequestClose={props.onDone}>
      <View className="flex-1 bg-sheet">
        <SafeAreaView style={{ flex: 1 }}>
          <ScrollView contentContainerClassName="px-5 pt-8 pb-8">
            <FleetPhoneKeyQuestion {...props} />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
