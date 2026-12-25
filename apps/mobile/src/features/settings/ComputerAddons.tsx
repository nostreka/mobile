import { useIsFocused } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import type { ComputerAddon, ComputerManagement } from "../../nostreka/computerManagement";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { useConnectSession } from "../../nostreka/useConnectSession";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useComputerAction, useComputerRead } from "./computerSettings";

const RETRY_MS = 5_000;

/** A computer without add-ons, or with a Nostreka AI too old to list them, shows nothing. */
export function ComputerAddons({
  hostId,
  installation,
}: {
  hostId: string;
  /** Tells several installations on one computer apart. */
  installation?: string;
}) {
  const focused = useIsFocused();
  const computer = useConnectSession().computers?.find((row) => row.hostId === hostId);
  if (!focused || computer?.status !== "online" || !computer.routeId) return null;
  return (
    <Connected
      key={computer.routeId}
      hostId={hostId}
      routeId={computer.routeId}
      installation={installation}
    />
  );
}

function Connected({
  hostId,
  routeId,
  installation,
}: {
  hostId: string;
  routeId: string;
  installation?: string;
}) {
  const [panel, setPanel] = useState<ComputerManagement>();
  const [attempt, reconnect] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the management channel for this host and grant, and reopen it after a loss
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const retry = () => {
      if (!signal.aborted) timer = setTimeout(() => reconnect((n) => n + 1), RETRY_MS);
    };
    void session.openManagement(hostId, routeId, signal).then(
      (opened) => {
        if (signal.aborted) return;
        setPanel(opened);
        opened.disconnected.addEventListener("abort", retry, { signal });
      },
      () => {
        // A host that never opened this channel may not support it.
        if (attempt > 0) retry();
      },
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [hostId, routeId, attempt]);
  return panel?.supports("addons.list") ? (
    <Addons panel={panel} installation={installation} />
  ) : null;
}

function Addons({ panel, installation }: { panel: ComputerManagement; installation?: string }) {
  const gt = useGT();
  // A failed read or a reopened channel keeps the last list.
  const [addons, setAddons] = useState<ComputerAddon[]>([]);
  const { reload } = useComputerRead(panel, async () =>
    setAddons(await panel.request("addons.list")),
  );
  const { busy, run } = useComputerAction(panel, reload);
  const refresh = useEffectEvent(reload);
  const starting = addons.some((addon) => addon.state === "starting");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows an add-on starting on the computer
  useEffect(() => {
    if (!starting) return;
    const timer = setInterval(() => refresh(), 3_000);
    return () => clearInterval(timer);
  }, [starting]);
  if (!addons.length) return null;
  return (
    <SettingsSection title={installation ? `${gt`Add-ons`} · ${installation}` : gt`Add-ons`}>
      {addons.map((addon) => (
        <AddonRow
          key={addon.name}
          addon={addon}
          busy={busy}
          onChange={(enabled) =>
            void run(() => panel.request("addons.set", { name: addon.name, enabled }))
          }
        />
      ))}
    </SettingsSection>
  );
}

function AddonRow({
  addon,
  busy,
  onChange,
}: {
  addon: ComputerAddon;
  busy: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const gt = useGT();
  const { name, enabled, state } = addon;
  const scopes: Record<string, string> = {
    "threads:read": gt`thread titles, status and questions`,
    "tet:read": gt`Tet’s status`,
  };
  const states: Record<string, string> = {
    off: gt({ context: "an add-on is switched off" })`Off`,
    running: gt({ context: "an add-on is running" })`Running`,
    starting: gt({ context: "an add-on is starting" })`Starting…`,
    waiting: gt`Waiting for Tet home`,
    failed: gt`Not running. Nostreka AI will try again. To see why, run on the computer with the add-on: nostreka-ai addon logs ${{ name }}`,
    invalid: gt`Can’t run. Its folder or addon.json is missing or invalid.`,
  };
  const reads = addon.access?.map((scope) => scopes[scope] ?? scope).join(", ");
  const access =
    reads === undefined
      ? undefined
      : reads
        ? gt`Can read: ${{ reads }}`
        : gt`Reads nothing from Nostreka`;
  return (
    <SettingsSwitchRow
      label={name}
      subtitle={[states[state], access].filter(Boolean).join("\n")}
      value={enabled}
      disabled={busy || (state === "invalid" && !enabled)}
      onValueChange={onChange}
    />
  );
}
