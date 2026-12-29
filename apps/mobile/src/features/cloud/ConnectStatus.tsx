import { useNavigation } from "@react-navigation/native";
import * as WebBrowser from "expo-web-browser";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Linking, View } from "react-native";
import { NOSTREKA_CONNECT } from "../../components/brandAssets";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { relayLimitEnd } from "../../nostreka/RelayLimit";
import { useConnectSession } from "../../nostreka/useConnectSession";
import {
  nostrekaConnectSession as session,
  type AuthorizedConnectHost,
} from "../../nostreka/connectSession";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useNowMinuteMs } from "../../lib/clock";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";

export function ConnectStatus() {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const retryEnvironment = useRetryEnvironment();
  const { phase, authorizedHosts, tetGrant, lastError, idle, localNetworkDenied } =
    useConnectSession();
  const now = useNowMinuteMs(authorizedHosts.some((host) => host.relayLimit?.until != null));
  const [busy, setBusy] = useState(false);
  const paired = phase === "connected" || phase === "offline" || phase === "connecting";
  const status =
    phase === "connected"
      ? gt`Connected`
      : phase === "offline"
        ? gt`Offline`
        : phase === "revoked"
          ? idle
            ? gt`Signed out`
            : gt`Access revoked`
          : phase === "signed-out"
            ? gt`Not paired`
            : phase === "idle" || phase === "connecting"
              ? gt`Connecting…`
              : gt`Pairing…`;
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch {
      Dialog.alert(gt`Could not update the connection. Try again.`);
    }
    setBusy(false);
  };
  const connection = ({ online, path, relayLimit }: AuthorizedConnectHost) => {
    if (!online) return gt`Offline`;
    if (relayLimit && (relayLimit.until === null || relayLimit.until > now)) {
      const time = relayLimitEnd(relayLimit, now, locale);
      return time === null ? gt`Relay limit reached` : gt`Relay limit reached until ${{ time }}`;
    }
    return path === "lan"
      ? gt({ context: "connection route to a computer" })`LAN`
      : path === "tailnet"
        ? gt({ context: "connection route to a computer" })`Tailnet`
        : path === "direct"
          ? gt({ context: "connection route to a computer" })`Direct`
          : path === "relay"
            ? gt({ context: "connection route to a computer" })`Relay`
            : gt`Online`;
  };
  const retry = (host: AuthorizedConnectHost) =>
    void run(async () => {
      await session.retryHost(host.hostId);
      if (host.environmentId) await retryEnvironment(host.environmentId);
    });
  const pair = () => navigation.navigate("ConnectOnboarding");
  const lockPhone = (again: boolean) =>
    void Dialog.confirm({
      title: again ? gt`Pair again?` : gt`Lock this phone?`,
      message: again
        ? gt`This removes the saved Connect profile from this device. Direct connections are kept.`
        : gt`This removes its saved Fleet access, even offline. To use it again, sign in and enter your passphrase. Direct connections are kept.`,
      confirmText: again ? gt`Pair again` : gt`Lock this phone`,
      destructive: !again,
      onConfirm: () =>
        void run(async () => {
          await session.signOut();
          if (again) pair();
        }),
    });
  const manageAccount = () => {
    const origin =
      session.getConnectOrigin() ??
      (process.env.EXPO_PUBLIC_NOSTREKA_CONNECT_URL?.trim() || "https://ai.nos.re");
    void WebBrowser.openBrowserAsync(`${origin.replace(/\/$/, "")}/login`).catch(() =>
      Dialog.alert(gt`Could not open the sign-in page.`),
    );
  };
  return (
    <View className="mb-5 gap-3 rounded-[24px] bg-grouped-card p-4">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-base font-t3-bold">{NOSTREKA_CONNECT}</Text>
        <Text className="text-sm text-foreground-muted">{status}</Text>
      </View>
      {phase === "offline" ? (
        <Text className="text-sm text-foreground-muted">
          {authorizedHosts.some((host) => host.online) || tetGrant?.online
            ? gt`Can’t reach Connect. Direct connections continue while we keep trying.`
            : gt`Can’t reach Connect. We’ll keep trying.`}
        </Text>
      ) : null}
      {localNetworkDenied ? (
        <View className="gap-2 rounded-2xl bg-surface-muted p-3">
          <Text className="text-sm text-foreground-muted">
            {gt`Local network access is turned off for Nostreka AI, so this phone can’t reach computers directly over LAN. Turn on Local Network in iOS Settings to connect without Connect.`}
          </Text>
          <View className="flex-row">
            <Button
              size="compact"
              label={gt`Open Settings`}
              onPress={() => void Linking.openSettings().catch(() => {})}
            />
          </View>
        </View>
      ) : null}
      {phase === "revoked" && lastError ? (
        <Text className="text-sm text-foreground-muted">{m(lastError)}</Text>
      ) : null}
      {authorizedHosts.map((host) => (
        <View key={host.hostId} className="flex-row flex-wrap items-center justify-between gap-2">
          <Text className="shrink">
            {host.name} · {connection(host)}
          </Text>
          {host.relayLimit && phase === "connected" ? (
            <Button
              label={gt`Retry`}
              accessibilityLabel={gt`Retry connecting to ${{ computer: host.name }}`}
              disabled={busy}
              onPress={() => retry(host)}
            />
          ) : null}
        </View>
      ))}
      {tetGrant && (
        <Text>
          {gt`Tet on ${{ host: tetGrant.name }}`} · {tetGrant.online ? gt`Online` : gt`Offline`}
        </Text>
      )}
      <View className="flex-row flex-wrap gap-2">
        {paired ? (
          <>
            <Button
              size="compact"
              label={gt`Reconnect`}
              disabled={busy || phase === "connecting"}
              onPress={() => void run(() => session.reconnect())}
            />
            <Button
              size="compact"
              label={gt`Pair again`}
              disabled={busy}
              onPress={() => lockPhone(true)}
            />
            <Button
              size="compact"
              tone="text"
              label={gt`Lock this phone`}
              disabled={busy}
              onPress={() => lockPhone(false)}
            />
            <Button
              size="compact"
              tone="text"
              label={gt`Manage account sign-in`}
              disabled={busy}
              onPress={manageAccount}
            />
          </>
        ) : (
          <>
            <Button
              size="compact"
              label={gt`Pair this device`}
              disabled={phase === "idle"}
              onPress={pair}
            />
            <Button
              size="compact"
              tone="text"
              label={gt`Manage account sign-in`}
              disabled={busy}
              onPress={manageAccount}
            />
          </>
        )}
      </View>
    </View>
  );
}
