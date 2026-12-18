import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { NOSTREKA_CONNECT } from "../../components/brandAssets";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useConnectSession } from "../../nostreka/useConnectSession";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";

export function ConnectStatus() {
  const navigation = useNavigation();
  const gt = useGT();
  const { phase, authorizedHosts, tetGrant } = useConnectSession();
  const [busy, setBusy] = useState(false);
  const paired = phase === "connected" || phase === "offline" || phase === "connecting";
  const status =
    phase === "connected"
      ? gt`Connected`
      : phase === "offline"
        ? gt`Offline`
        : phase === "revoked"
          ? gt`Access revoked`
          : phase === "signed-out"
            ? gt`Signed out`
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
  const pair = () => navigation.navigate("ConnectOnboarding");
  const signOut = (again: boolean) =>
    void Dialog.confirm({
      title: again ? gt`Pair again?` : gt`Sign out?`,
      message: gt`This removes the saved Connect profile from this device. Direct connections are kept.`,
      confirmText: again ? gt`Pair again` : gt`Sign out`,
      onConfirm: () =>
        void run(async () => {
          await session.signOut();
          if (again) pair();
        }),
    });
  return (
    <View className="mb-5 gap-3 rounded-[24px] bg-grouped-card p-4">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-base font-t3-bold">{NOSTREKA_CONNECT}</Text>
        <Text className="text-sm text-foreground-muted">{status}</Text>
      </View>
      {authorizedHosts.map((host) => (
        <Text key={host.hostId}>
          {host.name} · {host.online ? gt`Online` : gt`Offline`}
        </Text>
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
              onPress={() => signOut(true)}
            />
            <Button
              size="compact"
              tone="text"
              label={gt`Sign out`}
              disabled={busy}
              onPress={() => signOut(false)}
            />
          </>
        ) : (
          <Button
            size="compact"
            label={gt`Pair this device`}
            disabled={phase === "idle"}
            onPress={pair}
          />
        )}
      </View>
    </View>
  );
}
