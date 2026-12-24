import type {
  McpServerConfig,
  McpStartupFailure,
  ProviderMcpSignInStartInput,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { ListActionRow as Action } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import type { ComputerManagement } from "../../nostreka/computerManagement";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  Field,
  LinkRow,
  Waiting,
  useComputerAction,
  useComputerRead,
  useSignInInterruption,
} from "./computerSettings";

/** Older computers send neither a reason nor `signInExpired`, so their text claims neither. */
function problemText(
  gt: ReturnType<typeof useGT>,
  provider: string,
  { signIn, signInExpired, reason }: McpStartupFailure,
) {
  if (signIn) {
    if (signInExpired === undefined)
      return gt`${{ provider }} needs a sign-in. There isn’t one yet, or it expired.`;
    return signInExpired
      ? gt`The sign-in expired. Sign in again so that ${{ provider }} can use it.`
      : gt`${{ provider }} needs a sign-in. Nobody has signed in yet.`;
  }
  if (reason) return gt`${{ provider }} couldn’t start it. Reason: ${{ reason }}`;
  return reason === null
    ? gt`${{ provider }} couldn’t start it. It didn’t say why.`
    : gt`${{ provider }} couldn’t start it.`;
}

export function ComputerTools({
  panel,
  onInterrupted,
}: {
  panel: ComputerManagement;
  onInterrupted: () => void;
}) {
  const gt = useGT();
  const query = useComputerRead(panel, async () => {
    const [{ mcpServers }, providers] = await Promise.all([
      panel.request("getHostSettings"),
      panel.request("listProviders", {}),
    ]);
    return { mcpServers, providers };
  });
  const discovered = useComputerRead(panel, () => panel.request("tools.agentMcpServers"));
  const { busy, run } = useComputerAction(panel, query.reload);
  const [signIn, setSignIn] = useState<{ target: ProviderMcpSignInStartInput; url: string }>();
  useSignInInterruption(panel, !!signIn, onInterrupted);
  const [callbackUrl, change] = useState("");
  const toggle = (name: string, server: McpServerConfig, enabled: boolean) =>
    void run(async () => {
      const current = (await panel.request("getHostSettings")).mcpServers[name];
      if (!current || JSON.stringify(current) !== JSON.stringify(server)) {
        query.reload();
        throw new Error("Server changed.");
      }
      await panel.request("setHostSettings", { mcpServers: { [name]: { ...current, enabled } } });
    });
  const start = (target: ProviderMcpSignInStartInput) =>
    void run(async () => {
      const { authorizationUrl } = await panel.request("provider.mcpSignIn.start", target);
      change("");
      if (authorizationUrl) setSignIn({ target, url: authorizationUrl });
    });
  if (!query.data) return <Waiting {...query} />;
  const { mcpServers, providers } = query.data;
  if (signIn)
    return (
      <SettingsSection title={signIn.target.server}>
        <LinkRow url={signIn.url} label={gt`Open in browser`} />
        <Field label={gt`Callback URL`} secureTextEntry value={callbackUrl} onChangeText={change} />
        <Action
          label={gt`Finish sign-in`}
          loading={busy}
          disabled={!callbackUrl.trim()}
          onPress={() =>
            void run(async () => {
              await panel.request("provider.mcpSignIn.complete", {
                ...signIn.target,
                callbackUrl: callbackUrl.trim(),
              });
              setSignIn(undefined);
              change("");
            })
          }
        />
        <Action
          label={gt`Cancel`}
          onPress={() => {
            setSignIn(undefined);
            change("");
          }}
        />
      </SettingsSection>
    );
  const failures = providers.flatMap((p) =>
    (p.mcpStartupFailures ?? []).map((f) => ({ ...f, provider: p.displayName })),
  );
  return (
    <>
      <SettingsSection title={gt`MCP servers`}>
        {Object.entries(mcpServers).map(([name, server]) => (
          <SettingsSwitchRow
            key={name}
            label={name}
            subtitle={
              server.transport.type === "http" ? server.transport.url : server.transport.command
            }
            value={server.enabled}
            disabled={busy}
            onValueChange={(value) => toggle(name, server, value)}
          />
        ))}
        {Object.keys(mcpServers).length === 0 ? (
          <ListRowLayout label={gt`No servers found.`} />
        ) : null}
        <Action
          label={gt`Refresh`}
          onPress={() => {
            query.reload();
            discovered.reload();
          }}
        />
      </SettingsSection>
      {failures.length ? (
        <SettingsSection title={gt`Startup failures`}>
          {failures.map(({ provider, ...failure }) => {
            const { name, signIn, projectId, definedBy } = failure;
            const description = problemText(gt, provider, failure);
            return (
              <View key={JSON.stringify([provider, name, signIn, projectId, definedBy])}>
                {signIn ? (
                  <Action
                    label={name}
                    description={description}
                    detail={gt`Sign in`}
                    disabled={busy}
                    onPress={() => start({ ...signIn, server: name })}
                  />
                ) : (
                  <ListRowLayout label={name} description={description} />
                )}
              </View>
            );
          })}
        </SettingsSection>
      ) : null}
      <SettingsSection title={gt`From agents`}>
        {discovered.data ? (
          discovered.data.servers.length ? (
            discovered.data.servers.map((s) => (
              <ListRowLayout
                key={s.name + JSON.stringify(s.sources)}
                label={s.name}
                description={
                  s.transport?.type === "http"
                    ? s.transport.url
                    : (s.transport?.command ?? s.unsupported)
                }
              />
            ))
          ) : (
            <ListRowLayout label={gt`No servers found.`} />
          )
        ) : (
          <Waiting {...discovered} />
        )}
      </SettingsSection>
    </>
  );
}
