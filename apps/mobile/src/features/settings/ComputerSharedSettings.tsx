import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import type { ComputerManagement, SettingsDifference } from "../../nostreka/computerManagement";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useComputerAction, useComputerRead } from "./computerSettings";

type GT = ReturnType<typeof useGT>;
const OFF_COMMAND = "nostreka-ai settings-sync off";

/** Provider, model, shortcut and worktree preferences this computer shares with the person's others. */
export function ComputerSharedSettings({ panel }: { panel: ComputerManagement }) {
  const gt = useGT();
  if (panel.supports("settingsSync.set")) return <SharedSettings panel={panel} />;
  return (
    <SettingsSection title={gt`Shared settings`}>
      <ListRowLayout
        label={gt`Update required`}
        description={gt`Update Nostreka AI on this computer to share its settings with your other computers.`}
      />
    </SettingsSection>
  );
}

function SharedSettings({ panel }: { panel: ComputerManagement }) {
  const gt = useGT();
  const { data, reload } = useComputerRead(panel, () => panel.request("settingsSync.state"));
  const { busy, run } = useComputerAction(panel, reload);
  const refresh = useEffectEvent(reload);
  const unsettled = data?.state === "joining" || data?.state === "waiting";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the computer until it has joined the others
  useEffect(() => {
    if (!unsettled) return;
    const timer = setInterval(() => refresh(), 5_000);
    return () => clearInterval(timer);
  }, [unsettled]);
  if (!data || data.reason === "tetOnly") return null;
  const { state, reason, pending = 0, differences } = data;
  const blocked = state === "unavailable" || state === "service";
  const reasons: Record<string, string> = {
    home: gt`Connect this computer to your Tet home first.`,
    owner: gt`Only the owner of this computer’s Seszat can share its settings.`,
  };
  const states: Record<string, string | undefined> = {
    unavailable: reason && reasons[reason],
    service: gt`This computer shares them through a separate service. To move it here, run on it: ${{ command: OFF_COMMAND }}. Then restart Nostreka AI there and turn this on.`,
    joining: gt`Joining your other computers…`,
    waiting: gt`Waiting for your Tet home. It has to be online and sync Rules, Skills and Tasks with this computer.`,
    refused: gt`Your computers now use another Tet home. Turn this off and on again to join them.`,
    sharing: pending
      ? gt`Changes waiting to be sent: ${{ pending }}`
      : gt`Shared with your other computers.`,
  };
  return (
    <>
      <SettingsSection title={gt`Shared settings`} footer={states[state]}>
        <SettingsSwitchRow
          label={gt`Share with my other computers`}
          subtitle={gt`Providers with their names, colors and models, Seszat shortcuts, and preferences for worktrees and generated titles. Sign-ins, paths, permissions and models for Auto stay on each computer.`}
          value={!blocked && state !== "off"}
          disabled={busy || blocked}
          onValueChange={(on) => void run(() => panel.request("settingsSync.set", { on }))}
        />
      </SettingsSection>
      {differences ? (
        <SettingsSection
          title={gt`Which settings to keep?`}
          footer={gt`These differ from your other computers. Nothing changes until you choose.`}
        >
          {differences.map((difference) => {
            const { shared, local } = sides(difference, gt);
            return (
              <ListRowLayout
                key={difference.key}
                label={settingName(difference, gt)}
                description={[
                  gt`Other computers: ${{ value: shared }}`,
                  gt`This computer: ${{ value: local }}`,
                ].join("\n")}
              />
            );
          })}
          <ListActionRow
            label={gt`Use the other computers’`}
            disabled={busy}
            onPress={() =>
              void run(() => panel.request("settingsSync.set", { on: true, use: "shared" }))
            }
          />
          <ListActionRow
            label={gt`Use this computer’s`}
            disabled={busy}
            onPress={() =>
              void run(() => panel.request("settingsSync.set", { on: true, use: "local" }))
            }
          />
        </SettingsSection>
      ) : null}
    </>
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function settingName({ key, shared, local }: SettingsDifference, gt: GT) {
  if (key.startsWith("providers.")) {
    const named = [local, shared].filter(isObject).find((side) => side.displayName);
    return gt`Provider ${{ name: String(named?.displayName ?? key.slice(10)) }}`;
  }
  const names: Record<string, string> = {
    "keybindings.rules": gt`Keyboard shortcuts`,
    "server.responseStreamingMode": gt`How replies appear`,
    "server.enableProviderUpdateChecks": gt`Check for provider updates`,
    "server.sidebarAutoSettleAfterDays": gt`Settle threads after days`,
    "server.sidebarAutoSettleOnMerge": gt`Settle threads after a merge`,
    "server.defaultThreadEnvMode": gt`Where new threads work`,
    "server.newWorktreesStartFromOrigin": gt`Start worktrees from the remote branch`,
    "server.worktreeSubmodules": gt`Submodules in worktrees`,
    "server.textGenerationModelSelection": gt`Model for titles`,
    "server.sourceControlWritingStyle": gt`Style of commits and pull requests`,
    "server.sourceControlWriterModelSelection": gt`Model for commits and pull requests`,
    "server.usagePriceOverrides": gt`Your model prices`,
  };
  return names[key] ?? key;
}

/** Both sides in words. Sides that read the same still say that they differ. */
function sides(difference: SettingsDifference, gt: GT) {
  const shared = settingValue(difference.key, difference.shared, gt);
  const local = settingValue(difference.key, difference.local, gt);
  const different = gt({ context: "two computers have different values" })`different`;
  return shared === local ? { shared: different, local: different } : { shared, local };
}

function settingValue(key: string, value: unknown, gt: GT): string {
  if (key === "keybindings.rules")
    return value
      ? gt({
          context: "keyboard shortcuts only one computer has",
        })`extra: ${{ count: String(value) }}`
      : gt({ context: "keyboard shortcuts only one computer has" })`no extra ones`;
  if (value === null)
    return key.startsWith("providers.")
      ? gt({ context: "a provider was removed" })`removed`
      : gt({ context: "a setting has no value" })`not set`;
  if (typeof value === "boolean")
    return value
      ? gt({ context: "a setting or provider is on" })`on`
      : gt({ context: "a setting or provider is off" })`off`;
  if (!isObject(value)) {
    const words: Record<string, string> = {
      local: gt({ context: "where new threads work" })`main folder`,
      recursive: gt({ context: "which Git submodules a worktree gets" })`all`,
      "top-level": gt({ context: "which Git submodules a worktree gets" })`top level only`,
      none: gt({ context: "which Git submodules a worktree gets" })`none`,
      turn: gt({ context: "how replies appear" })`when finished`,
      paragraph: gt({ context: "how replies appear" })`paragraph by paragraph`,
    };
    return words[String(value)] ?? String(value);
  }
  if (key.startsWith("providers.")) {
    const models = Array.isArray(value.customModels) ? value.customModels : [];
    return [
      value.displayName,
      settingValue("", value.enabled === true, gt),
      value.accentColor,
      models.map((model) => (isObject(model) ? (model.name ?? model.slug) : model)).join(", "),
      value.autoCompactWindow,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (typeof value.model === "string") return value.model;
  return (
    Object.values(value)
      .filter((part) => typeof part === "string" && part)
      .join(" · ") || String(Object.keys(value).length)
  );
}
