import type {
  McpServerConfig,
  McpStartupFailure,
  McpStartupMessageInput,
  McpStartupMessageResult,
  McpStartupReason,
  McpStartupReasonCode,
  ProviderMcpSignInStartInput,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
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

/** The causes the engine recognizes (`McpStartupReasonCode`). A newer engine can send others. */
function causeText(gt: ReturnType<typeof useGT>, { code, value = "" }: McpStartupReason) {
  switch (code as McpStartupReasonCode) {
    case "not-found":
      return gt`The command or a file it needs wasn’t found.`;
    case "permission-denied":
      return gt`Access was denied.`;
    case "not-executable":
      return gt`The file can’t run on this computer.`;
    case "variable-not-set":
      return gt`The environment variable ${{ value }} isn’t set.`;
    case "timeout":
      return gt`The server didn’t answer within ${{ value }} s.`;
    case "connection-refused":
      return gt`The server refused the connection.`;
    case "address-not-found":
      return gt`The server’s address wasn’t found.`;
    case "unreachable":
      return gt`The server couldn’t be reached.`;
    case "connection-closed":
      return gt`The server closed the connection.`;
    case "http-status":
      return gt`The server answered with HTTP ${{ value }}.`;
    case "server-error":
      return gt`The server answered with error ${{ value }}.`;
    default:
      return undefined;
  }
}

/** Older computers send no reason, `hasMessage` or `signInExpired`, so their text claims none of it. */
function problemText(
  gt: ReturnType<typeof useGT>,
  provider: string,
  { signIn, signInExpired, reason, hasMessage }: McpStartupFailure,
) {
  if (signIn) {
    if (signInExpired === undefined)
      return gt`${{ provider }} needs a sign-in. There isn’t one yet, or it expired.`;
    return signInExpired
      ? gt`The sign-in expired. Sign in again so that ${{ provider }} can use it.`
      : gt`${{ provider }} needs a sign-in. Nobody has signed in yet.`;
  }
  const failed = gt`${{ provider }} couldn’t start it.`;
  if (reason === null) return `${failed} ${gt`It didn’t say why.`}`;
  const cause = reason && causeText(gt, reason);
  if (cause) return `${failed} ${cause}`;
  return hasMessage
    ? `${failed} ${gt`Its message may contain private data, so it is shown only when you ask.`}`
    : failed;
}

function WholeMessage({
  panel,
  target,
}: {
  panel: ComputerManagement;
  target: McpStartupMessageInput;
}) {
  const gt = useGT();
  const [shown, show] = useState<McpStartupMessageResult>();
  const { busy, run } = useComputerAction(panel, () => {});
  if (!shown)
    return (
      <Action
        label={gt`Show full message`}
        loading={busy}
        onPress={() =>
          void run(async () => show(await panel.request("provider.mcpStartupMessage", target)))
        }
      />
    );
  return (
    <View>
      <View className="gap-2 px-4 py-3">
        <AppText textRole="footnote" className="text-foreground-muted">
          {shown.message === null
            ? gt`This message is gone. Refresh the list.`
            : gt`It may contain private data.`}
        </AppText>
        {shown.message === null ? null : (
          <AppText selectable textRole="footnote" className="font-mono text-foreground">
            {shown.message}
          </AppText>
        )}
      </View>
      <Action label={gt`Hide message`} onPress={() => show(undefined)} />
    </View>
  );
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
    (p.mcpStartupFailures ?? []).map((f) => ({
      ...f,
      provider: p.displayName,
      instanceId: p.instanceId,
    })),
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
          {failures.map(({ provider, instanceId, ...failure }) => {
            const { name, signIn, projectId, definedBy } = failure;
            const description = problemText(gt, provider, failure);
            return (
              <View key={JSON.stringify([instanceId, name, signIn, projectId, definedBy])}>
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
                {failure.hasMessage && panel.supports("provider.mcpStartupMessage") ? (
                  <WholeMessage panel={panel} target={{ instanceId, name, definedBy, projectId }} />
                ) : null}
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
