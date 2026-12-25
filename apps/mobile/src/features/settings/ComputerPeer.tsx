import { useIsFocused } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import type { PeerSetting } from "../../nostreka/connect/NostrekaConnect.d.mts";
import {
  type ManagedComputer,
  nostrekaConnectSession as session,
} from "../../nostreka/connectSession";
import { FleetConfirmation, type FleetConfirmationResult } from "./ComputerSettingsRouteScreen";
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

function errorStatus(error: unknown): number | undefined {
  return typeof error === "object" && error !== null && "status" in error
    ? (error as { readonly status?: number }).status
    : undefined;
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { readonly code?: string }).code
    : undefined;
}

function PeerRow({ computer, available }: { computer: ManagedComputer; available: boolean }) {
  const gt = useGT();
  const [active, setActive] = useState(AppState.currentState === "active");
  const [loaded, setLoaded] = useState<{
    readonly tick: number;
    readonly setting: PeerSetting | undefined;
  }>();
  const [busy, setBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [prompt, setPrompt] = useState<{
    readonly mode: "check" | "toggle" | "retry";
    readonly enabled?: boolean;
  }>();
  const [notice, setNotice] = useState<"changed" | "blocked" | "error">();
  const label = gt`Link to my other computers`;
  const explanation = gt`Agents on linked computers can start work and read threads on each other.`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drop the displayed choice until the vault is checked again on foreground
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") setLoaded(undefined);
      setActive(state !== "background");
    });
    return () => subscription.remove();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- verify the vault after directory changes, focus and a completed prompt
  useEffect(() => {
    if (!available || !active || prompt) return;
    const controller = new AbortController();
    const tick = reloadTick;
    const load = async (): Promise<PeerSetting | undefined> => {
      if (session.canManageFleet()) {
        const view = await session.refreshFleet(controller.signal).catch(() => null);
        if (!view || controller.signal.aborted) return undefined;
        const host = view.hosts.find((h) => h.id === computer.hostId);
        if (!host) return undefined;
        const choice = host.roles?.peer ?? null;
        const otherPeers = view.hosts.some(
          (h) => h.id !== computer.hostId && h.services.includes("host") && h.roles?.peer === true,
        );
        return {
          choice,
          retry: Boolean(view.roles.error),
          alone: choice === true && !otherPeers,
        };
      }
      return session.mobilePeer(computer.hostId, controller.signal);
    };
    void load().then((result) => {
      if (!controller.signal.aborted) setLoaded({ tick, setting: result });
    });
    return () => controller.abort();
  }, [available, active, computer, prompt, reloadTick]);

  const setting = loaded?.setting;

  const applyPeerChange = async (enabled: boolean, retryOnly: boolean) => {
    setBusy(true);
    setNotice(undefined);
    try {
      if (retryOnly) {
        await session.reconcileFleetRoles();
      } else {
        await session.saveFleetRoles({ peer: computer.hostId, enabled });
      }
      setReloadTick((v) => v + 1);
      setBusy(false);
    } catch (error) {
      setBusy(false);
      if (errorCode(error) === "passphrase") {
        setPrompt({ mode: retryOnly ? "retry" : "toggle", enabled });
      } else if (errorStatus(error) === 409) {
        setNotice("changed");
        setReloadTick((v) => v + 1);
      } else {
        setNotice("error");
      }
    }
  };

  const handleToggle = (enabled: boolean) => {
    if (!available || busy) return;
    if (session.isFleetAuthorized()) {
      void applyPeerChange(enabled, false);
    } else {
      setNotice(undefined);
      setPrompt({ mode: "toggle", enabled });
    }
  };

  const handleRetry = (enabled: boolean) => {
    if (!available || busy) return;
    if (session.isFleetAuthorized()) {
      void applyPeerChange(enabled, true);
    } else {
      setNotice(undefined);
      setPrompt({ mode: "retry", enabled });
    }
  };

  const handleConfirmSuccess = (result: FleetConfirmationResult) => {
    const pending = prompt;
    setPrompt(undefined);
    if (!pending || pending.mode === "check") {
      setReloadTick((v) => v + 1);
      return;
    }
    if (result.changed) {
      setNotice("changed");
      setReloadTick((v) => v + 1);
      return;
    }
    if (pending.enabled !== undefined) {
      void applyPeerChange(pending.enabled, pending.mode === "retry");
    }
  };

  const choice = available ? setting?.choice : undefined;
  if (choice === "blocked" || notice === "blocked")
    return (
      <AppText
        accessibilityRole="alert"
        className="text-foreground-muted"
      >{gt`This computer is blocked.`}</AppText>
    );
  const promptTarget =
    prompt?.mode === "toggle"
      ? `${computer.name} · ${label} → ${prompt.enabled ? gt`On` : gt`Off`}`
      : prompt?.mode === "retry"
        ? `${computer.name} · ${gt`Try again`}`
        : undefined;
  return (
    <>
      <SettingsSection
        footer={choice && setting?.alone ? gt`No other computer has this turned on.` : explanation}
      >
        {typeof choice === "boolean" ? (
          <SettingsSwitchRow
            label={label}
            value={choice}
            disabled={!available || busy}
            subtitle={choice && setting?.alone ? explanation : undefined}
            onValueChange={handleToggle}
          />
        ) : (
          <ListActionRow
            label={label}
            disabled={!available || busy}
            loading={busy}
            onPress={() => {
              setNotice(undefined);
              if (choice === null && session.isFleetAuthorized()) {
                void applyPeerChange(true, false);
              } else {
                setPrompt({ mode: choice === null ? "toggle" : "check", enabled: true });
              }
            }}
            description={
              choice === null ? gt`Not set yet` : gt`Check this setting with your Fleet passphrase.`
            }
          />
        )}
        {setting?.retry && typeof choice === "boolean" ? (
          <PeerRetry enabled={choice} onPress={() => handleRetry(choice)} />
        ) : null}
      </SettingsSection>
      {notice === "changed" && !setting?.retry ? (
        <AppText accessibilityRole="alert" className="text-foreground-muted">
          {gt`Fleet changed on another computer. Check it and try again.`}
        </AppText>
      ) : notice === "error" ? (
        <AppText accessibilityRole="alert" className="text-foreground-muted">
          {gt`Couldn’t save this setting. Check your connection and try again.`}
        </AppText>
      ) : null}
      {prompt ? (
        <FleetConfirmation
          title={prompt.mode === "check" ? gt`Unlock Fleet` : gt`Confirm the access change`}
          target={promptTarget}
          description={
            prompt.mode === "check"
              ? gt`See your computers and sessions, and reach newly added computers. You can change access for 30 minutes.`
              : gt`Enter your Fleet passphrase. We won’t ask again for the next 30 minutes.`
          }
          confirmLabel={prompt.mode === "check" ? gt`Unlock` : gt`Confirm`}
          onCancel={() => setPrompt(undefined)}
          onSuccess={handleConfirmSuccess}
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
