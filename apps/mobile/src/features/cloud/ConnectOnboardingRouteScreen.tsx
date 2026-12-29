import { useNavigation } from "@react-navigation/native";
import { modelName, osName, osVersion } from "expo-device";
import * as WebBrowser from "expo-web-browser";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brandHeading, NOSTREKA_CONNECT } from "../../components/brandAssets";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput, type AppTextInputProps } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { resetRootStack } from "../../lib/root-stack-reset";
import {
  isEmptyFleetError,
  nostrekaConnectSession as session,
} from "../../nostreka/connectSession";
import { useConnectSession } from "../../nostreka/useConnectSession";
import { errorStatus } from "../settings/fleetShared";
import { FleetPhoneKeyQuestion, phoneKeyQuestion } from "../settings/FleetPhoneKeyQuestion";
import { FleetPassphraseField, useFleetPassphrase } from "../settings/FleetPassphraseField";
import { FleetRecovery } from "../settings/FleetRecovery";
import { ConnectStatus } from "./ConnectStatus";

function Field({ label, ...props }: AppTextInputProps & { readonly label: string }) {
  return (
    <View className="gap-2">
      <Text className="text-sm font-t3-medium text-foreground-muted">{label}</Text>
      <AppTextInput
        {...props}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        className="min-h-[52px] rounded-2xl bg-grouped-card px-4 py-3 text-base"
      />
    </View>
  );
}

export function ConnectOnboardingRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const m = useMessages();
  const dark = useControlTheme().colorScheme === "dark";
  const { phase, signIn, lastError, canStartNewFleet } = useConnectSession();
  const [server, setServer] = useState(
    process.env.EXPO_PUBLIC_NOSTREKA_CONNECT_URL?.trim() || "https://ai.nos.re",
  );
  const [customServer, setCustomServer] = useState(false);
  const [device, setDevice] = useState(
    modelName && osName ? `${modelName} · ${osName} ${osVersion ?? ""}`.trim() : "Nostreka Mobile",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState<{
    readonly passphrase: string;
    readonly faceId: boolean;
  } | null>(null);
  const [recovery, setRecovery] = useState<Awaited<ReturnType<typeof session.recoveryStatus>>>();
  const typed = useRef("");
  const request = useRef<AbortController | null>(null);
  const signingIn = phase === "awaiting-sign-in";
  const unlocking = phase === "awaiting-unlock";
  const approving = phase === "unlocked";
  const passphrase = useFleetPassphrase(unlocking);
  const wrongPassphrase =
    passphrase.kind === "words"
      ? gt`Passphrase doesn’t match. Check the spelling and word order.`
      : gt`Passphrase doesn’t match. Try again.`;
  const setup = phase === "signed-out" || phase === "revoked";
  const signInError = gt`Could not check sign-in. Check your connection and try again.`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel before the dismissal animation, including back gestures.
  useEffect(() => {
    const cancel = () => {
      request.current?.abort();
      void session.cancelPairing().catch(() => {});
    };
    return navigation.addListener("beforeRemove", cancel);
  }, [navigation]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clerk signs in outside the app. Stop the long poll on manual verification or dismissal.
  useEffect(() => {
    if (!signingIn) return;
    const controller = new AbortController();
    void session.waitForSignIn(controller.signal).then(
      () => {
        if (!controller.signal.aborted) setError(null);
      },
      () => {
        if (!controller.signal.aborted) setError(signInError);
      },
    );
    return () => controller.abort();
  }, [signingIn, signInError]);

  const run = async (action: (signal: AbortSignal) => Promise<unknown>, message: string) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(null);
    try {
      await action(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(
          isEmptyFleetError(cause)
            ? gt`No computer to connect yet`
            : session.getSnapshot().phase === "unlocked"
              ? gt`Could not approve this device. Try again.`
              : unlocking && errorStatus(cause) === 403
                ? wrongPassphrase
                : message,
        );
      }
    }
    if (!controller.signal.aborted) setBusy(false);
    request.current = null;
  };

  const goHome = () =>
    resetRootStack(navigation, (state) => ({
      ...state,
      index: 0,
      routes: [state.routes.find((route) => route.name === "Home") ?? { name: "Home" }],
    }));

  const submit = () => {
    if (setup) {
      void run(
        (signal) =>
          session.beginPairing({ serverUrl: server.trim(), deviceName: device.trim(), signal }),
        gt`Could not start pairing. Check the Connect server address.`,
      );
    } else if (signingIn && signIn) {
      void WebBrowser.openBrowserAsync(signIn.url).catch(() =>
        setError(gt`Could not open the sign-in page.`),
      );
    } else if (unlocking || approving) {
      void run(
        async (signal) => {
          if (unlocking) {
            await session.unlockFleet(passphrase.value, signal);
            typed.current = passphrase.value;
            passphrase.clear();
          }
          const result = await session.approveMobileProfile(signal);
          if (!signal.aborted && result.phase === "connected") {
            const ask = typed.current ? await phoneKeyQuestion().catch(() => null) : null;
            if (signal.aborted) return;
            if (ask) setQuestion({ ...ask, passphrase: typed.current });
            else goHome();
            typed.current = "";
          }
        },
        gt`Could not unlock Fleet. Check your passphrase and connection.`,
      );
    }
  };
  const enabled = setup
    ? Boolean(server.trim() && device.trim())
    : signingIn
      ? !!signIn
      : unlocking
        ? passphrase.complete
        : approving;
  const title = setup
    ? gt`Pair this device`
    : signingIn
      ? gt`Verify your device`
      : unlocking
        ? gt`Unlock Fleet`
        : gt`Approve access`;
  const button = setup
    ? gt`Continue`
    : signingIn
      ? gt`Sign in to Nostreka`
      : unlocking
        ? gt`Unlock Fleet`
        : gt`Approve this device`;
  const close = () => {
    request.current?.abort();
    navigation.goBack();
  };

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar title={NOSTREKA_CONNECT} onClose={close} />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 22,
          paddingTop: 24,
          paddingBottom: insets.bottom + 32,
        }}
      >
        <View className="w-full max-w-[500px] self-center gap-5">
          {recovery ? (
            <FleetRecovery
              entry="lost"
              status={recovery}
              origin={recovery.origin}
              onClose={() => setRecovery(undefined)}
              onDone={goHome}
            />
          ) : question ? (
            <FleetPhoneKeyQuestion
              {...question}
              onDone={() => {
                // Closed while the key was being saved.
                if (navigation.isFocused()) goHome();
              }}
            />
          ) : setup || signingIn || unlocking || approving ? (
            <>
              <View className="gap-3">
                <View className="flex-row gap-1.5" accessible={false}>
                  {[0, 1, 2, 3].map((step) => (
                    <View
                      key={step}
                      className="h-1 flex-1 rounded-full bg-border"
                      style={
                        step <= (setup ? 0 : signingIn ? 1 : unlocking ? 2 : 3)
                          ? { backgroundColor: dark ? "#90b3ff" : "#245aea" }
                          : undefined
                      }
                    />
                  ))}
                </View>
                <Text
                  accessibilityRole="header"
                  style={{ ...brandHeading, fontSize: 28, letterSpacing: -0.8 }}
                >
                  {title}
                </Text>
              </View>
              {setup ? (
                <>
                  {phase === "revoked" && lastError ? (
                    <Text className="text-base leading-6 text-foreground-muted">
                      {m(lastError)}
                    </Text>
                  ) : null}
                  {customServer ? (
                    <Field
                      label={gt`Connect server URL`}
                      placeholder="https://connect.example.org"
                      keyboardType="url"
                      textContentType="URL"
                      value={server}
                      onChangeText={setServer}
                      editable={!busy}
                    />
                  ) : null}
                  <Field
                    label={gt`Device name`}
                    value={device}
                    onChangeText={setDevice}
                    editable={!busy}
                  />
                </>
              ) : signingIn ? (
                <>
                  <Text className="text-base leading-6 text-foreground-muted">{gt`Check that the phrase on the sign-in page matches this one before you continue.`}</Text>
                  <Text
                    className="rounded-2xl bg-grouped-card p-5 text-center"
                    style={{ ...brandHeading, fontSize: 23, color: dark ? "#90b3ff" : "#245aea" }}
                  >
                    {signIn?.phrase}
                  </Text>
                </>
              ) : unlocking ? (
                <>
                  <FleetPassphraseField
                    phrase={passphrase}
                    disabled={busy}
                    onSubmit={() => {
                      if (enabled) submit();
                    }}
                  />
                  <Text className="text-sm text-foreground-muted">{gt`This isn’t your account password.`}</Text>
                  <View className="gap-2 rounded-2xl bg-grouped-card p-4">
                    <Text className="text-sm leading-5 text-foreground-muted">
                      {gt`This phone will be able to open Tet and your threads, start agents and change computer settings. Rules and skills you ask Tet to save keep guiding agents later.`}
                    </Text>
                    <Text className="text-sm leading-5 text-foreground-muted">
                      {gt`Access ends after 30 days without use. You can lock this phone in Settings → Computers, or log it out from Fleet on another device.`}
                    </Text>
                  </View>
                </>
              ) : null}
              {error && (
                <Text accessibilityRole="alert" className="text-danger-foreground">
                  {error}
                </Text>
              )}
              <Button
                fullWidth
                label={button}
                tone="primary"
                loading={busy}
                disabled={!enabled}
                onPress={submit}
              />
              {unlocking && canStartNewFleet && (
                <Button
                  fullWidth
                  tone="text"
                  label={gt`I don’t have my passphrase`}
                  disabled={busy}
                  onPress={() =>
                    void run(async (signal) => {
                      const status = await session.recoveryStatus(signal);
                      if (signal.aborted) return;
                      passphrase.clear();
                      if (status.status !== "pending" || status.newFleet !== 1) {
                        setError(gt`Update Connect to manage Fleet here.`);
                        return;
                      }
                      setRecovery(status);
                    }, signInError)
                  }
                />
              )}
              {signingIn && (
                <Button
                  fullWidth
                  label={gt`Check again`}
                  disabled={busy}
                  onPress={() =>
                    void run(async (signal) => {
                      const status = await session.checkSignInStatus(signal);
                      if (
                        session.getSnapshot().phase === "awaiting-sign-in" &&
                        (!status || status.status === "sign-in")
                      )
                        setError(gt`Still waiting for sign-in.`);
                    }, signInError)
                  }
                />
              )}
              {setup && !customServer ? (
                <Button
                  fullWidth
                  tone="text"
                  label={gt`Another server`}
                  disabled={busy}
                  onPress={() => setCustomServer(true)}
                />
              ) : (
                <Button fullWidth label={gt`Cancel`} tone="text" onPress={close} />
              )}
            </>
          ) : (
            <ConnectStatus />
          )}
        </View>
      </ScreenScrollView>
    </View>
  );
}
