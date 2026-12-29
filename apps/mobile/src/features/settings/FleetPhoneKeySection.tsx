import { CameraView, useCameraPermissions } from "expo-camera";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { parsePhoneAddRequest } from "../../nostreka/connect/NostrekaConnect.mjs";
import type { PhoneAddRequest } from "../../nostreka/connect/NostrekaConnect.d.mts";
import {
  nostrekaConnectSession as session,
  type PassphraseResetResult,
  type PhoneKeyUnlock,
} from "../../nostreka/connectSession";
import { phraseWords } from "../../nostreka/fleetPhrase";
import { suggestPhrase } from "../../nostreka/fleetWords";
import { FleetPassphraseField, useFleetPassphrase } from "./FleetPassphraseField";
import { SettingsSection } from "./components/SettingsSection";
import { errorStatus } from "./fleetShared";

const NO_WORDS: ReadonlyArray<string> = ["", "", "", "", "", ""];

type PhoneKeyModal =
  | null
  | { readonly kind: "enable-passphrase" }
  | { readonly kind: "scan" }
  | { readonly kind: "approve"; readonly request: PhoneAddRequest }
  | { readonly kind: "approved"; readonly name: string }
  | { readonly kind: "reset-save"; readonly phrase: string; readonly copied: boolean }
  | { readonly kind: "reset-check"; readonly phrase: string }
  | { readonly kind: "reset-unsure"; readonly phrase: string };

export function FleetPhoneKeySection({
  offline,
  announced,
  onNotice,
}: {
  readonly offline: boolean;
  /** What Connect says about this phone. It drops the key when the passphrase changes. */
  readonly announced: string | undefined;
  readonly onNotice: (text: string) => void;
}) {
  const gt = useGT();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [enabled, setEnabled] = useState(false);
  const [isFaceId, setIsFaceId] = useState(false);
  const [canUseBiometrics, setCanUseBiometrics] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modal, setModal] = useState<PhoneKeyModal>(null);
  const [checkWords, setCheckWords] = useState(NO_WORDS);
  const scannedRef = useRef(false);

  const enablePassphrase = useFleetPassphrase(modal?.kind === "enable-passphrase");

  const refreshStatus = useCallback(async () => {
    const st = await session.getPhoneKeyStatus();
    setEnabled(st.enabled);
    setIsFaceId(st.biometry === "face-id");
    setCanUseBiometrics(st.canUseBiometrics);
    setLoaded(true);
  }, []);

  const biometricPrompt = isFaceId
    ? gt`Confirm with Face ID`
    : gt`Confirm with your fingerprint or face`;

  const biometricChangedMessage = isFaceId
    ? gt`Face ID on this phone changed, so we turned it off for Fleet. Enter your passphrase to turn it back on.`
    : gt`The fingerprints or faces on this phone changed, so we turned them off for Fleet. Enter your passphrase to turn them back on.`;

  const passphraseChangedMessage = gt`Your Fleet passphrase was changed on another device. Enter the new passphrase to turn this back on.`;

  const showPassphraseChanged = useEffectEvent(() => setBannerError(passphraseChangedMessage));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the key lives in the system's store, and Connect knows whether it still fits
  useEffect(() => {
    void (async () => {
      const { enabled: held } = await session.getPhoneKeyStatus();
      const agreed = offline || held === (announced !== undefined);
      const synced = agreed ? "ok" : await session.syncPhoneKey().catch(() => "ok" as const);
      await refreshStatus();
      if (synced === "passphrase-changed") showPassphraseChanged();
    })();
  }, [offline, announced, refreshStatus]);

  const handleEnableWithPassphrase = async () => {
    if (busy || !enablePassphrase.complete) return;
    setBusy(true);
    setModalError(null);
    try {
      await session.enablePhoneKey(enablePassphrase.value, biometricPrompt);
      enablePassphrase.clear();
      setModal(null);
      setBannerError(null);
      await refreshStatus();
      onNotice(isFaceId ? gt`Face ID is on for Fleet.` : gt`Fingerprint or face is on for Fleet.`);
    } catch (cause) {
      if (errorStatus(cause) === 403) {
        setModalError(
          enablePassphrase.kind === "words"
            ? gt`Passphrase doesn’t match. Check the spelling and word order.`
            : gt`Passphrase doesn’t match. Try again.`,
        );
      } else {
        setModalError(gt`Not confirmed. Try again.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOpenScan = async () => {
    setBannerError(null);
    setModalError(null);
    if (!cameraPermission?.granted) {
      const granted = await requestCameraPermission();
      if (!granted.granted) {
        setBannerError(gt`Allow camera access to scan the code on the other device.`);
        return;
      }
    }
    scannedRef.current = false;
    setModal({ kind: "scan" });
  };

  const handleApproveScanned = async (request: PhoneAddRequest) => {
    if (busy) return;
    setBusy(true);
    setModalError(null);
    try {
      const result = await session.approveScannedDevice(request, biometricPrompt);
      if (result === "ok") setModal({ kind: "approved", name: request.name });
      else if (result === "cancelled") setModalError(gt`Not confirmed. Try again.`);
      else await closeWithoutKey(result);
    } catch (cause) {
      const status = errorStatus(cause);
      setModalError(
        status === 404 || status === 403
          ? gt`That sign-in expired or belongs to another account. Show a new code on the other device.`
          : gt`Could not add this device. Check your connection and try again.`,
      );
    } finally {
      setBusy(false);
    }
  };

  const closeWithoutKey = async (reason: PhoneKeyUnlock) => {
    setModal(null);
    if (reason === "biometric-changed") setBannerError(biometricChangedMessage);
    else if (reason === "passphrase-changed") setBannerError(passphraseChangedMessage);
    await refreshStatus();
  };

  const handleStartPassphraseReset = async () => {
    if (busy) return;
    setBusy(true);
    setBannerError(null);
    setModalError(null);
    try {
      const result = await session.openPassphraseReset(biometricPrompt);
      if (result === "ok") {
        setModal({ kind: "reset-save", phrase: suggestPhrase(), copied: false });
      } else if (result === "cancelled") setBannerError(gt`Not confirmed. Try again.`);
      else await closeWithoutKey(result);
    } catch {
      setBannerError(gt`Could not open Fleet. Check your connection and try again.`);
    } finally {
      setBusy(false);
    }
  };

  const handleResetResult = async (result: PassphraseResetResult, phrase: string) => {
    if (result === "unsure") {
      setModal({ kind: "reset-unsure", phrase });
      return;
    }
    setCheckWords(NO_WORDS);
    setModal(null);
    await refreshStatus();
    if (result === "unchanged") {
      setBannerError(gt`The passphrase didn’t change. The previous one still works.`);
      return;
    }
    onNotice(gt`Passphrase changed. Your other devices will ask for the new one.`);
    if (result === "changed-key-off") {
      setBannerError(
        isFaceId
          ? gt`Face ID is off for Fleet. Enter your new passphrase to turn it back on.`
          : gt`Fingerprint or face is off for Fleet. Enter your new passphrase to turn it back on.`,
      );
    }
  };

  const handleFinishPassphraseReset = async (phrase: string) => {
    if (busy) return;
    if (checkWords.some((word) => !word.trim())) {
      setModalError(gt`Fill in all six words.`);
      return;
    }
    const typed = phraseWords(checkWords.join(" ")).join(" ").toLowerCase();
    if (typed !== phrase) {
      setModalError(gt`The words don’t match. Check your copy.`);
      return;
    }
    setBusy(true);
    setModalError(null);
    try {
      await handleResetResult(
        await session.resetPassphrase(phrase, typed, biometricPrompt),
        phrase,
      );
    } catch (cause) {
      setModalError(
        errorStatus(cause) === 409
          ? gt`Fleet changed on another device. Try again.`
          : gt`Could not change the passphrase. Check your connection and try again.`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCheckReset = async (phrase: string) => {
    if (busy) return;
    setBusy(true);
    setModalError(null);
    try {
      const result = await session.checkPassphraseReset(biometricPrompt);
      if (result === "unsure") {
        setModalError(gt`Couldn’t check the passphrase. Check your connection and try again.`);
      } else await handleResetResult(result, phrase);
    } catch {
      // Someone else has set another passphrase meanwhile.
      await closeWithoutKey("passphrase-changed");
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    if (busy) return;
    setBusy(true);
    setBannerError(null);
    try {
      await session.disablePhoneKey();
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  };

  if (!loaded || (!enabled && !canUseBiometrics)) return null;

  return (
    <>
      {bannerError ? (
        <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
          {bannerError}
        </AppText>
      ) : null}

      <SettingsSection title={gt`Fleet on this phone`}>
        {enabled ? (
          <>
            <ListActionRow
              icon="qrcode.viewfinder"
              label={gt`Add a device`}
              description={gt`Scan the code on its screen`}
              disabled={offline || busy}
              onPress={() => void handleOpenScan()}
            />
            <ListActionRow
              icon="square.and.pencil"
              label={gt`Set a new passphrase`}
              description={gt`You don’t need the current one`}
              disabled={offline || busy}
              onPress={() => void handleStartPassphraseReset()}
            />
          </>
        ) : (
          <ListActionRow
            icon="shield"
            label={
              isFaceId ? gt`Turn on Face ID for Fleet` : gt`Turn on fingerprint or face for Fleet`
            }
            description={gt`Add devices, and set a new passphrase if you lose yours`}
            disabled={offline || busy}
            onPress={() => {
              setModalError(null);
              setBannerError(null);
              setModal({ kind: "enable-passphrase" });
            }}
          />
        )}
      </SettingsSection>
      {enabled ? (
        <SettingsSection>
          <ListActionRow
            icon="shield"
            label={
              isFaceId ? gt`Turn off Face ID for Fleet` : gt`Turn off fingerprint or face for Fleet`
            }
            description={gt`Do this if someone could force you to unlock your phone.`}
            tone="danger"
            disabled={busy}
            onPress={() => void handleDisable()}
          />
        </SettingsSection>
      ) : null}

      <Modal
        visible={modal !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          if (!busy) setModal(null);
        }}
      >
        <View className="flex-1 bg-sheet">
          <SafeAreaView style={{ flex: 1 }}>
            {modal?.kind === "scan" ? (
              <View className="flex-1">
                <View className="flex-row items-center justify-between px-5 pt-4 pb-3">
                  <AppText className="text-lg font-t3-semibold text-foreground">
                    {gt`Scan the code on the other device`}
                  </AppText>
                  <Pressable onPress={() => setModal(null)}>
                    <AppText className="text-base text-accent">{gt`Cancel`}</AppText>
                  </Pressable>
                </View>
                <CameraView
                  style={{ flex: 1 }}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={({ data }) => {
                    if (scannedRef.current) return;
                    const parsed = parsePhoneAddRequest(data);
                    if (!parsed) {
                      setModalError(gt`That isn’t a Nostreka device code.`);
                      return;
                    }
                    scannedRef.current = true;
                    setModalError(null);
                    setModal({ kind: "approve", request: parsed });
                  }}
                />
                {modalError ? (
                  <View className="px-5 py-3">
                    <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
                      {modalError}
                    </AppText>
                  </View>
                ) : null}
              </View>
            ) : (
              <ScrollView
                automaticallyAdjustKeyboardInsets
                keyboardShouldPersistTaps="handled"
                contentContainerClassName="gap-4 px-5 pt-4 pb-8"
              >
                {modal?.kind === "enable-passphrase" ? (
                  <>
                    <AppText className="text-2xl font-t3-semibold text-foreground">
                      {gt`Unlock Fleet`}
                    </AppText>
                    <AppText className="text-sm text-foreground-muted">
                      {gt`Enter your Fleet passphrase first. This phone doesn’t keep it.`}
                    </AppText>
                    <FleetPassphraseField
                      phrase={enablePassphrase}
                      disabled={busy}
                      onSubmit={() => void handleEnableWithPassphrase()}
                    />
                    {modalError ? (
                      <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
                        {modalError}
                      </AppText>
                    ) : null}
                    <Button
                      fullWidth
                      tone="primary"
                      label={isFaceId ? gt`Turn on Face ID` : gt`Turn on`}
                      loading={busy}
                      disabled={!enablePassphrase.complete || busy}
                      onPress={() => void handleEnableWithPassphrase()}
                    />
                    <Button
                      fullWidth
                      label={gt`Cancel`}
                      tone="secondary"
                      disabled={busy}
                      onPress={() => {
                        enablePassphrase.clear();
                        setModal(null);
                      }}
                    />
                  </>
                ) : null}

                {modal?.kind === "approve" ? (
                  <>
                    <AppText className="text-2xl font-t3-semibold text-foreground">
                      {gt`Add this browser?`}
                    </AppText>
                    <View className="rounded-2xl bg-grouped-card p-4 gap-1">
                      <AppText className="text-base font-t3-semibold text-foreground">
                        {modal.request.name}
                      </AppText>
                      <AppText className="text-sm text-foreground-muted">
                        {gt`Signed in to your account just now`}
                      </AppText>
                    </View>
                    <AppText className="text-sm text-foreground">
                      {gt`Add it only if it’s in front of you. Don’t add it because someone asked you to.`}
                    </AppText>
                    {modalError ? (
                      <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
                        {modalError}
                      </AppText>
                    ) : null}
                    <Button
                      fullWidth
                      tone="primary"
                      label={gt`Add`}
                      loading={busy}
                      disabled={busy}
                      onPress={() => void handleApproveScanned(modal.request)}
                    />
                    <Button
                      fullWidth
                      label={gt`Don’t add`}
                      tone="secondary"
                      disabled={busy}
                      onPress={() => setModal(null)}
                    />
                  </>
                ) : null}

                {modal?.kind === "approved" ? (
                  <>
                    <AppText className="text-2xl font-t3-semibold text-foreground">
                      {gt`Browser added`}
                    </AppText>
                    <AppText className="text-sm text-foreground-muted">{modal.name}</AppText>
                    <Button
                      fullWidth
                      tone="primary"
                      label={gt`Done`}
                      onPress={() => setModal(null)}
                    />
                  </>
                ) : null}

                {modal?.kind === "reset-save" ? (
                  <>
                    <AppText className="text-2xl font-t3-semibold text-foreground">
                      {gt`Save your new passphrase`}
                    </AppText>
                    <AppText className="text-sm text-foreground-muted">
                      {gt`You’ll need it to open Fleet on a new device. We can’t recover it.`}
                    </AppText>
                    <View className="rounded-2xl bg-grouped-card p-4 gap-2">
                      {modal.phrase.split(" ").map((word, index) => (
                        <AppText key={word} className="text-base font-t3-medium text-foreground">
                          {`${index + 1}. ${word}`}
                        </AppText>
                      ))}
                    </View>
                    <Button
                      fullWidth
                      label={modal.copied ? gt`Copied` : gt`Copy`}
                      tone="secondary"
                      onPress={() => {
                        void copyTextWithHaptic(modal.phrase);
                        setModal({ ...modal, copied: true });
                      }}
                    />
                    <Button
                      fullWidth
                      tone="primary"
                      label={gt`I’ve saved it`}
                      onPress={() => {
                        setCheckWords(NO_WORDS);
                        setModalError(null);
                        setModal({ kind: "reset-check", phrase: modal.phrase });
                      }}
                    />
                    <Button
                      fullWidth
                      label={gt`Cancel`}
                      tone="text"
                      onPress={() => setModal(null)}
                    />
                  </>
                ) : null}

                {modal?.kind === "reset-check" ? (
                  <>
                    <AppText className="text-2xl font-t3-semibold text-foreground">
                      {gt`Check your copy`}
                    </AppText>
                    <AppText className="text-sm text-foreground-muted">
                      {gt`Enter all six words from your saved copy.`}
                    </AppText>
                    <FleetPassphraseField
                      phrase={{
                        kind: "words",
                        own: "",
                        words: checkWords,
                        setOwn: () => {},
                        setWords: setCheckWords,
                        value: checkWords.join(" "),
                        complete: checkWords.every((word) => word.trim()),
                        clear: () => setCheckWords(NO_WORDS),
                      }}
                      disabled={busy}
                      onSubmit={() => void handleFinishPassphraseReset(modal.phrase)}
                    />
                    {modalError ? (
                      <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
                        {modalError}
                      </AppText>
                    ) : null}
                    <Button
                      fullWidth
                      tone="primary"
                      label={gt`Change passphrase`}
                      loading={busy}
                      disabled={busy || checkWords.some((w) => !w.trim())}
                      onPress={() => void handleFinishPassphraseReset(modal.phrase)}
                    />
                    <Button
                      fullWidth
                      label={gt`Show passphrase`}
                      tone="secondary"
                      disabled={busy}
                      onPress={() =>
                        setModal({ kind: "reset-save", phrase: modal.phrase, copied: false })
                      }
                    />
                  </>
                ) : null}
                {modal?.kind === "reset-unsure" ? (
                  <>
                    <AppText className="text-2xl font-t3-semibold text-foreground">
                      {gt`We don’t know if the passphrase changed`}
                    </AppText>
                    <AppText className="text-sm text-foreground">
                      {gt`The connection dropped. Keep both passphrases until you’ve checked.`}
                    </AppText>
                    {modalError ? (
                      <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
                        {modalError}
                      </AppText>
                    ) : null}
                    <Button
                      fullWidth
                      tone="primary"
                      label={gt`Check`}
                      loading={busy}
                      disabled={busy}
                      onPress={() => void handleCheckReset(modal.phrase)}
                    />
                  </>
                ) : null}
              </ScrollView>
            )}
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
}
