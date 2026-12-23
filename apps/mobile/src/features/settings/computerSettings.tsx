import { useGT } from "gt-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TextInput, View, type TextInputProps } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ListActionRow } from "../../components/ui/ListActionRow";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { openBrowserAsync, WebBrowserResultType } from "expo-web-browser";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import type { ComputerManagement } from "../../nostreka/computerManagement";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

export function ComputerPage({
  title,
  name,
  children,
}: {
  title: string;
  name?: string;
  children: ReactNode;
}) {
  return (
    <SettingsScreen title={title}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-4 pb-12"
      >
        {name ? <AppText className="text-sm text-foreground-muted">{name}</AppText> : null}
        {children}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View className="gap-1 px-4 py-2">
      <AppText textRole="footnote" className="text-foreground-muted">
        {label}
      </AppText>
      <TextInput
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel={label}
        className="min-h-11 rounded-xl bg-subtle px-3 text-base text-foreground"
        {...props}
      />
    </View>
  );
}

export function useSignInInterruption(
  panel: ComputerManagement,
  active: boolean,
  onInterrupted: () => void,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only a sign-in on this channel needs restarting after disconnect
  useEffect(() => {
    if (!active) return;
    const { disconnected } = panel;
    if (disconnected.aborted) {
      onInterrupted();
      return;
    }
    disconnected.addEventListener("abort", onInterrupted, { once: true });
    return () => disconnected.removeEventListener("abort", onInterrupted);
  }, [panel, active, onInterrupted]);
}

async function openInApp(url: string) {
  const endHandoff = beginForegroundHandoff();
  try {
    const target = new URL(url);
    if (!["http:", "https:"].includes(target.protocol) || target.username || target.password)
      return false;
    // Expo resolves on presentation on Android and on dismissal of the Safari sheet on iOS.
    const result = await openBrowserAsync(target.href);
    return (
      result.type === WebBrowserResultType.OPENED || result.type === WebBrowserResultType.CANCEL
    );
  } catch {
    return false;
  } finally {
    endHandoff();
  }
}

export function LinkRow({
  url,
  label,
  onOpen,
}: {
  url: string;
  label: string;
  onOpen?: () => void;
}) {
  const gt = useGT();
  return (
    <ListActionRow
      label={label}
      description={url.match(/^https?:\/\/([^/?#]+)/i)?.[1]}
      onPress={async () => {
        if (!(await openInApp(url))) Dialog.alert(gt`Could not open link`);
        else onOpen?.();
      }}
    />
  );
}

export { useComputerRead } from "../../nostreka/useConnectSession";
export function Waiting({ failed, reload }: { failed?: boolean; reload: () => void }) {
  const gt = useGT();
  return failed ? (
    <SettingsSection>
      <ListActionRow
        label={gt`Try again`}
        description={gt`Couldn’t load settings.`}
        onPress={reload}
      />
    </SettingsSection>
  ) : (
    <AppActivityIndicator />
  );
}

export function useComputerAction(panel: ComputerManagement, reload: () => void) {
  const gt = useGT();
  const working = useRef(false);
  const [busy, set] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    if (working.current || !panel.active) return;
    working.current = true;
    set(true);
    try {
      await action();
      if (panel.active) reload();
    } catch {
      if (panel.active)
        Dialog.alert(gt`Something went wrong`, gt`Check your connection and try again.`);
    }
    working.current = false;
    set(false);
  };
  return { busy, run };
}
