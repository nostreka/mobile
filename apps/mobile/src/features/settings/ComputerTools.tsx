import type {
  AgentMcpServer,
  McpGatewayServer,
  McpServerConfig,
  McpServerTransport,
  McpStartupFailure,
  McpStartupMessageInput,
  McpStartupMessageResult,
  McpStartupReason,
  McpStartupReasonCode,
  ProviderMcpSignInStartInput,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Fragment, useState } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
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

type GT = ReturnType<typeof useGT>;

/** The causes the engine recognizes (`McpStartupReasonCode`). A newer engine can send others. */
function causeText(gt: GT, { code, value = "" }: McpStartupReason) {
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
  gt: GT,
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

function transportSummary(transport: McpServerTransport | undefined) {
  if (!transport) return "";
  return transport.type === "http"
    ? transport.url
    : [transport.command, ...transport.args].join(" ");
}

function canShareAddress(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") return true;
    return (
      parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}

type GatewayRowState = {
  text: string;
  sharedAction: "sign-in" | "sign-in-again" | null;
  signOut: boolean;
  threadSignIn: boolean;
  threadNote: string;
};

function gatewayRowState(
  gt: GT,
  {
    server,
    entry,
    gatewayEnabled,
    reported,
    hasNonSignInFailure,
  }: {
    server: McpGatewayServer;
    entry: McpServerConfig;
    gatewayEnabled: boolean;
    reported: boolean;
    hasNonSignInFailure: boolean;
  },
): GatewayRowState | null {
  const sessionOnly = gt`Signing in here works only while the agent’s session is active.`;
  const withSession = (text: string) => `${text} ${sessionOnly}`;
  if (server.signIn === "signed-in") {
    if (!entry.enabled)
      return {
        text: gt`Signed in, but this server is off.`,
        sharedAction: null,
        signOut: true,
        threadSignIn: false,
        threadNote: "",
      };
    if (!gatewayEnabled)
      return {
        text: gt`Signed in, but shared sign-in is off.`,
        sharedAction: null,
        signOut: true,
        threadSignIn: reported,
        threadNote: "",
      };
    return reported
      ? {
          text: "",
          sharedAction: "sign-in-again",
          signOut: true,
          threadSignIn: false,
          threadNote: "",
        }
      : {
          text: gt`Signed in for every agent.`,
          sharedAction: null,
          signOut: true,
          threadSignIn: false,
          threadNote: "",
        };
  }
  if (!entry.enabled) {
    return reported
      ? {
          text: gt`Turn this server on to sign in.`,
          sharedAction: null,
          signOut: false,
          threadSignIn: false,
          threadNote: "",
        }
      : null;
  }
  if (server.unavailable === "runs-locally" || entry.transport.type !== "http") {
    return reported
      ? {
          text: "",
          sharedAction: null,
          signOut: false,
          threadSignIn: true,
          threadNote: withSession(
            gt`This server starts with a command, so it can’t use shared sign-in.`,
          ),
        }
      : null;
  }
  if (server.unavailable === "insecure-address") {
    return reported
      ? {
          text: "",
          sharedAction: null,
          signOut: false,
          threadSignIn: true,
          threadNote: withSession(gt`Shared sign-in needs an https:// address.`),
        }
      : null;
  }
  if (server.signIn === "no-sign-in") {
    return reported
      ? {
          text: "",
          sharedAction: null,
          signOut: false,
          threadSignIn: true,
          threadNote: withSession(gt`This server doesn’t offer a shared sign-in.`),
        }
      : null;
  }
  if (server.signIn === "unreachable") {
    const text = gt`The server didn’t answer, so its sign-in couldn’t be checked.`;
    if (reported)
      return {
        text: "",
        sharedAction: null,
        signOut: false,
        threadSignIn: true,
        threadNote: withSession(text),
      };
    return gatewayEnabled && !hasNonSignInFailure
      ? { text, sharedAction: null, signOut: false, threadSignIn: false, threadNote: "" }
      : null;
  }
  if (!gatewayEnabled) {
    return reported
      ? {
          text: "",
          sharedAction: null,
          signOut: false,
          threadSignIn: true,
          threadNote: withSession(gt`Turn on shared sign-in above to sign in without a thread.`),
        }
      : null;
  }
  return reported
    ? {
        text: "",
        sharedAction: "sign-in",
        signOut: false,
        threadSignIn: false,
        threadNote: "",
      }
    : {
        text: gt`No shared sign-in yet.`,
        sharedAction: "sign-in",
        signOut: false,
        threadSignIn: false,
        threadNote: "",
      };
}

function agentFailureNote(
  gt: GT,
  provider: string,
  match: AgentMcpServer | undefined,
  mcpServers: Record<string, McpServerConfig>,
) {
  if (!match) return "";
  const sessionOnly = gt`Signing in here works only while the agent’s session is active.`;
  const transport = match.transport;
  if (!transport) return `${gt`Uses SSE, which can’t be copied.`} ${sessionOnly}`;
  if (transport.type !== "http")
    return `${gt`This server starts with a command, so it can’t use shared sign-in.`} ${sessionOnly}`;
  if (!canShareAddress(transport.url))
    return `${gt`Shared sign-in needs an https:// address.`} ${sessionOnly}`;
  const copied = Object.values(mcpServers).some(
    (s) => transportSummary(s.transport) === transportSummary(transport),
  );
  if (copied)
    return gt`This is ${{ provider }}’s own entry. The copy above has a separate sign-in.`;
  return gt`This sign-in belongs to ${{ provider }}. To sign in without a thread, copy the server in Nostreka on a computer, then use shared sign-in.`;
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

type ActiveSignIn =
  | { mode: "thread"; server: string; target: ProviderMcpSignInStartInput; url: string }
  | { mode: "gateway"; server: string; url: string };

export function ComputerTools({
  panel,
  onInterrupted,
}: {
  panel: ComputerManagement;
  onInterrupted: () => void;
}) {
  const gt = useGT();
  const hasGateway =
    panel.supports("mcpGateway.servers") &&
    panel.supports("mcpGateway.signIn.start") &&
    panel.supports("mcpGateway.signIn.complete") &&
    panel.supports("mcpGateway.signOut");
  const query = useComputerRead(panel, async () => {
    const [{ mcpServers, mcpGatewayEnabled }, providers] = await Promise.all([
      panel.request("getHostSettings"),
      panel.request("listProviders", {}),
    ]);
    return { mcpServers, mcpGatewayEnabled: mcpGatewayEnabled === true, providers };
  });
  const discovered = useComputerRead(panel, () => panel.request("tools.agentMcpServers"));
  const gateway = useComputerRead(panel, async () =>
    hasGateway ? panel.request("mcpGateway.servers") : null,
  );
  // Optimistic local state so switches and sign-in/out reflect at once until the next reload answers.
  const [localSignIn, setLocalSignIn] = useState<
    Record<string, { signIn: "signed-in" | "signed-out"; baseData: typeof gateway.data }>
  >({});
  const [localGatewayEnabled, setLocalGatewayEnabled] = useState<{
    enabled: boolean;
    baseData: typeof query.data;
  }>();
  const reloadAll = () => {
    query.reload();
    if (hasGateway) gateway.reload();
  };
  const { busy, run } = useComputerAction(panel, reloadAll);
  const [signIn, setSignIn] = useState<ActiveSignIn>();
  useSignInInterruption(panel, !!signIn, onInterrupted);
  const [callbackUrl, change] = useState("");
  const [working, setWorking] = useState(false);

  const toggle = (name: string, server: McpServerConfig, enabled: boolean) =>
    void run(async () => {
      const current = (await panel.request("getHostSettings")).mcpServers[name];
      if (!current || JSON.stringify(current) !== JSON.stringify(server)) {
        query.reload();
        throw new Error("Server changed.");
      }
      await panel.request("setHostSettings", { mcpServers: { [name]: { ...current, enabled } } });
    });

  const toggleGateway = (enabled: boolean) => {
    if (busy || working || !panel.active) return;
    setLocalGatewayEnabled({ enabled, baseData: query.data });
    void run(async () => {
      try {
        await panel.request("setHostSettings", { mcpGatewayEnabled: enabled });
      } catch (error) {
        setLocalGatewayEnabled(undefined);
        throw error;
      }
    });
  };

  const startThread = (target: ProviderMcpSignInStartInput) =>
    void run(async () => {
      const { authorizationUrl } = await panel.request("provider.mcpSignIn.start", target);
      change("");
      if (authorizationUrl)
        setSignIn({ mode: "thread", server: target.server, target, url: authorizationUrl });
    });

  const startGateway = (server: string, fallback?: ProviderMcpSignInStartInput) => {
    if (busy || working || !panel.active) return;
    setWorking(true);
    void (async () => {
      let url: string | null = null;
      let mode: "gateway" | "thread" = "gateway";
      try {
        ({ authorizationUrl: url } = await panel.request("mcpGateway.signIn.start", { server }));
      } catch {
        if (!panel.active) return;
        if (!fallback) {
          Dialog.alert(
            gt`Couldn’t start the sign-in`,
            gt`The server may be unavailable or accept only apps registered with it.`,
          );
          return;
        }
        mode = "thread";
        try {
          ({ authorizationUrl: url } = await panel.request("provider.mcpSignIn.start", fallback));
        } catch {
          if (panel.active)
            Dialog.alert(
              gt`Couldn’t start the sign-in`,
              gt`The server may be unavailable or accept only apps registered with it.`,
            );
          return;
        }
      }
      if (!panel.active) return;
      change("");
      if (url) {
        setSignIn(
          mode === "gateway"
            ? { mode: "gateway", server, url }
            : { mode: "thread", server, target: fallback!, url },
        );
      } else {
        reloadAll();
      }
    })().finally(() => setWorking(false));
  };

  const finishSignIn = () => {
    if (!signIn || busy || working || !panel.active) return;
    const url = callbackUrl.trim();
    if (!url) return;
    setWorking(true);
    void (async () => {
      try {
        if (signIn.mode === "gateway") {
          await panel.request("mcpGateway.signIn.complete", {
            server: signIn.server,
            callbackUrl: url,
          });
          setLocalSignIn((prev) => ({
            ...prev,
            [signIn.server]: { signIn: "signed-in", baseData: gateway.data },
          }));
        } else {
          await panel.request("provider.mcpSignIn.complete", {
            ...signIn.target,
            callbackUrl: url,
          });
        }
        if (!panel.active) return;
        setSignIn(undefined);
        change("");
        reloadAll();
      } catch {
        if (panel.active)
          Dialog.alert(
            gt`Couldn’t finish the sign-in`,
            gt`Start again and paste the whole address within 10 minutes.`,
          );
      }
    })().finally(() => setWorking(false));
  };

  const signOutGateway = (server: string) => {
    if (busy || working || !panel.active) return;
    setWorking(true);
    void (async () => {
      try {
        await panel.request("mcpGateway.signOut", { server });
        if (!panel.active) return;
        setLocalSignIn((prev) => ({
          ...prev,
          [server]: { signIn: "signed-out", baseData: gateway.data },
        }));
        reloadAll();
      } catch {
        if (panel.active) Dialog.alert(gt`Couldn’t sign out of ${{ server }}`, gt`Try again.`);
      }
    })().finally(() => setWorking(false));
  };

  if (!query.data) return <Waiting {...query} />;
  const { mcpServers, providers } = query.data;
  const gatewayEnabled =
    localGatewayEnabled && localGatewayEnabled.baseData === query.data
      ? localGatewayEnabled.enabled
      : query.data.mcpGatewayEnabled;
  const isBusy = busy || working;

  if (signIn)
    return (
      <SettingsSection
        title={signIn.server}
        footer={gt`Approve access in the browser. If it ends on a page that doesn’t load, copy that page’s address and paste it here.`}
      >
        <LinkRow url={signIn.url} label={gt`Open in browser`} />
        <Field label={gt`Callback URL`} secureTextEntry value={callbackUrl} onChangeText={change} />
        <Action
          label={gt`Finish sign-in`}
          loading={isBusy}
          disabled={!callbackUrl.trim()}
          onPress={() => void finishSignIn()}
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

  const gatewayMap =
    hasGateway && gateway.data
      ? new Map(
          gateway.data.servers.map((s) => {
            const override = localSignIn[s.name];
            return [
              s.name,
              override && override.baseData === gateway.data
                ? { ...s, signIn: override.signIn }
                : s,
            ] as const;
          }),
        )
      : null;

  const failures = providers.flatMap((p) =>
    (p.mcpStartupFailures ?? []).map((f) => ({
      ...f,
      provider: p.displayName,
      driver: p.driver,
      instanceId: p.instanceId,
    })),
  );

  const gatewayFooter = gatewayEnabled
    ? gt`Sign in to a server here once, and every agent on this computer can use it. This computer keeps the sign-in and passes the agents’ requests to the server. Works for the servers below that have an https:// address.`
    : `${gt`Sign in to a server here once, and every agent on this computer can use it. This computer keeps the sign-in and passes the agents’ requests to the server. Works for the servers below that have an https:// address.`} ${gt`Saved sign-ins stay until you sign out.`}`;

  return (
    <>
      {hasGateway ? (
        <SettingsSection footer={gatewayFooter}>
          <SettingsSwitchRow
            label={gt`Shared sign-in`}
            value={gatewayEnabled}
            disabled={isBusy}
            onValueChange={toggleGateway}
          />
          {!gateway.data ? (
            <ListRowLayout
              label={
                gateway.failed
                  ? gt`Couldn’t check shared sign-ins. Refresh to try again.`
                  : gt`Checking sign-ins…`
              }
            />
          ) : null}
        </SettingsSection>
      ) : null}
      <SettingsSection title={gt`MCP servers`}>
        {Object.entries(mcpServers).map(([name, server]) => {
          const gw = gatewayMap?.get(name);
          const serverFailures = failures.filter(
            (f) => f.definedBy === "settings" && f.name === name,
          );
          const reported = serverFailures.some((f) => !!f.signIn);
          const hasNonSignInFailure = serverFailures.some((f) => !f.signIn);
          const state = gw
            ? gatewayRowState(gt, {
                server: gw,
                entry: server,
                gatewayEnabled,
                reported,
                hasNonSignInFailure,
              })
            : null;
          return (
            <Fragment key={name}>
              <SettingsSwitchRow
                label={name}
                subtitle={
                  server.transport.type === "http" ? server.transport.url : server.transport.command
                }
                value={server.enabled}
                disabled={isBusy}
                onValueChange={(value) => toggle(name, server, value)}
              />
              {state?.signOut ? (
                <Action
                  label={gt`Sign out of ${{ name }}`}
                  description={state.text || undefined}
                  disabled={isBusy}
                  onPress={() => void signOutGateway(name)}
                />
              ) : null}
              {!reported && state?.sharedAction ? (
                <Action
                  label={
                    state.sharedAction === "sign-in-again"
                      ? gt`Sign in again to ${{ name }}`
                      : gt`Sign in to ${{ name }}`
                  }
                  description={state.text || undefined}
                  disabled={isBusy}
                  onPress={() => void startGateway(name)}
                />
              ) : null}
              {!reported && !state?.signOut && !state?.sharedAction && state?.text ? (
                <ListRowLayout label={gt`Couldn’t check the sign-in`} description={state.text} />
              ) : null}
            </Fragment>
          );
        })}
        {Object.keys(mcpServers).length === 0 ? (
          <ListRowLayout label={gt`No servers found.`} />
        ) : null}
        <Action
          label={gt`Refresh`}
          onPress={() => {
            setLocalSignIn({});
            query.reload();
            discovered.reload();
            if (hasGateway) gateway.reload();
          }}
        />
      </SettingsSection>
      {failures.length ? (
        <SettingsSection title={gt`Startup failures`}>
          {failures.map(({ provider, driver, instanceId, ...failure }) => {
            const { name, signIn: target, projectId, definedBy } = failure;
            const baseDescription = problemText(gt, provider, failure);
            let description = baseDescription;
            let actionDetail: string | null = target ? gt`Sign in` : null;
            let onPress: (() => void) | null = target
              ? () => startThread({ ...target, server: name })
              : null;

            if (hasGateway && target) {
              if (definedBy === "settings" && gatewayMap?.has(name) && mcpServers[name]) {
                const state = gatewayRowState(gt, {
                  server: gatewayMap.get(name)!,
                  entry: mcpServers[name],
                  gatewayEnabled,
                  reported: true,
                  hasNonSignInFailure: false,
                });
                if (state?.sharedAction) {
                  actionDetail =
                    state.sharedAction === "sign-in-again" ? gt`Sign in again` : gt`Sign in`;
                  onPress = () => void startGateway(name, { ...target, server: name });
                } else if (state?.threadSignIn) {
                  description = [baseDescription, state.threadNote].filter(Boolean).join(" ");
                } else {
                  actionDetail = null;
                  onPress = null;
                  if (state?.text && !state.signOut) {
                    description = [baseDescription, state.text].filter(Boolean).join(" ");
                  }
                }
              } else if (definedBy === "agent") {
                const match = discovered.data?.servers.find(
                  (s) => s.name === name && s.sources.some((src) => src.driver === driver),
                );
                const note = agentFailureNote(gt, provider, match, mcpServers);
                if (note) description = `${baseDescription} ${note}`;
              } else if (definedBy === "project") {
                description = `${baseDescription} ${gt`This server belongs to a project, so its sign-in isn’t managed here.`}`;
              }
            }

            return (
              <View key={JSON.stringify([instanceId, name, target, projectId, definedBy])}>
                {actionDetail && onPress ? (
                  <Action
                    label={name}
                    description={description}
                    detail={actionDetail}
                    disabled={isBusy}
                    onPress={onPress}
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
