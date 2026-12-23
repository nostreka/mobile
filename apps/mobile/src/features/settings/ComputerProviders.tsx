import type {
  AcpRegistrySearchAgent,
  ProviderAuthResponse,
  ProviderAuthState,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ListActionRow as Action } from "../../components/ui/ListActionRow";
import * as Dialog from "../../components/ui/Dialog";
import type { ComputerManagement, ManagedProvider } from "../../nostreka/computerManagement";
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

type Props = {
  onInterrupted: () => void;
  panel: ComputerManagement;
  authorize: (action: (client: ComputerManagement) => Promise<void>) => void;
};
export function ComputerProviders({ panel, authorize, onInterrupted }: Props) {
  const gt = useGT();
  function providerStatus(row: ManagedProvider) {
    if (row.driver === "claudeAgent" && row.availability === "unavailable")
      return gt({ context: "provider status" })`Needs setup`;
    if (!row.enabled || row.status === "disabled")
      return gt({ context: "provider status" })`Disabled`;
    if (!row.installed) return gt({ context: "provider status" })`Not installed`;
    if (row.auth.status === "unauthenticated")
      return gt({ context: "provider status" })`Sign in required`;
    if (row.availability === "unavailable" || row.status === "error")
      return gt({ context: "provider status" })`Unavailable`;
    return row.status === "ready"
      ? gt({ context: "provider status" })`Ready`
      : gt({ context: "provider status" })`Needs attention`;
  }
  const query = useComputerRead(panel, async () => {
    const [providers, settings] = await Promise.all([
      panel.request("listProviders", {}),
      panel.request("getHostSettings"),
    ]);
    return { providers, settings };
  });
  const { run, busy } = useComputerAction(panel, query.reload);
  const [selected, select] = useState<string>();
  const [adding, add] = useState(false);
  const [login, setLogin] = useState<ManagedProvider>();
  const [action, setAction] = useState<ManagedProvider>();
  useSignInInterruption(panel, !!login || !!action, onInterrupted);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an ACP approval link cannot remain active past the owner's deadline
  useEffect(() => {
    if (!action) return;
    const timer = setTimeout(
      () => setAction(undefined),
      Math.max(0, panel.criticalUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [action, panel]);
  const provider = query.data?.providers.find((p) => p.instanceId === selected);
  const auth = (row: ManagedProvider, logout = false) =>
    authorize(async (client) => {
      const { instanceId } = row;
      const providers = await client.request("listProviders", {}).catch(() => undefined);
      if (!client.active) return;
      const fresh = providers?.find((p) => p.instanceId === instanceId);
      if (
        !fresh?.enabled ||
        fresh.applicationOnly ||
        fresh.driver !== row.driver ||
        fresh.auth.action?.elicitationId !== row.auth.action?.elicitationId
      ) {
        query.reload();
        Dialog.alert(gt`Could not sign in`);
        return;
      }
      if (logout) {
        await client.request("provider.auth.logout", { instanceId }).then(query.reload, () => {
          if (client.active) Dialog.alert(gt`Something went wrong`);
        });
      } else if (fresh.auth.action) setAction(fresh);
      else setLogin(fresh);
    });
  if (login)
    return (
      <SignIn
        panel={panel}
        row={login}
        restart={() => {
          setLogin(undefined);
          auth(login);
        }}
        close={() => {
          setLogin(undefined);
          query.reload();
        }}
      />
    );
  if (action?.auth.action) {
    const { url, message, elicitationId } = action.auth.action;
    return (
      <SettingsSection title={action.displayName} footer={message}>
        <LinkRow
          url={url}
          label={gt`Open in browser`}
          onOpen={() =>
            void run(async () => {
              const result = await panel.request("server.acceptAcpRegistryUrlAuth", {
                instanceId: action.instanceId,
                elicitationId,
              });
              if (!result.accepted) throw new Error("Declined.");
              setAction(undefined);
            })
          }
        />
        <Action label={gt`Cancel`} onPress={() => setAction(undefined)} />
      </SettingsSection>
    );
  }
  if (!query.data) return <Waiting {...query} />;
  const { providers, settings } = query.data;
  return (
    <>
      <SettingsSection>
        <SettingsSwitchRow
          label={gt`Update providers automatically`}
          value={settings.autoUpdateProviders}
          disabled={busy}
          onValueChange={(autoUpdateProviders) =>
            void run(() => panel.request("setHostSettings", { autoUpdateProviders }))
          }
        />
        <Action
          label={gt`Refresh`}
          loading={busy}
          onPress={() => void run(() => panel.request("listProviders", { refresh: true }))}
        />
        <Action label={adding ? gt`Cancel` : gt`Add account`} onPress={() => add(!adding)} />
      </SettingsSection>
      {adding ? (
        <AddAccount
          panel={panel}
          done={() => {
            add(false);
            query.reload();
          }}
        />
      ) : null}
      <SettingsSection>
        {providers.map((row) => (
          <View key={row.instanceId}>
            <Action
              leading={<ProviderIcon provider={row.driver} size={22} />}
              label={row.displayName}
              description={[providerStatus(row), row.installedVersion ?? row.version]
                .filter(Boolean)
                .join(" · ")}
              detail={provider === row ? gt`Close` : gt`Manage`}
              onPress={() => select(provider === row ? undefined : row.instanceId)}
            />
            {provider === row ? (
              <ProviderDetails row={row} panel={panel} auth={auth} reload={query.reload} />
            ) : null}
          </View>
        ))}
      </SettingsSection>
    </>
  );
}

function ProviderDetails({
  row,
  panel,
  reload,
  auth,
}: {
  row: ManagedProvider;
  panel: ComputerManagement;
  reload: () => void;
  auth: (row: ManagedProvider, logout?: boolean) => void;
}) {
  const gt = useGT();
  const { instanceId, driver, enabled, installed } = row;
  const [name, rename] = useState(row.displayName);
  const { run, busy } = useComputerAction(panel, reload);
  const install = useComputerRead(
    row.setup?.canInstall ? panel : undefined,
    () => panel.request("provider.install.status", { instanceId }),
    instanceId,
  );
  const operation = install.data;
  const progress =
    operation?.phase === "downloading"
      ? gt`Downloading…`
      : operation?.phase === "extracting"
        ? gt`Extracting…`
        : operation?.phase === "verifying"
          ? gt`Verifying…`
          : undefined;
  const active = !!operation?.operationId && !!progress;
  const installMessage = operation?.message;
  const repeatsProgress =
    active &&
    [
      "Downloading Codex.",
      "Extracting Codex.",
      "Checking Codex.",
      "Checking the installed runtime.",
      "Extracting the verified runtime.",
      "Checking the downloaded runtime.",
      "Downloading Google's official Antigravity runtime.",
    ].includes(installMessage ?? "");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- this host exposes installation progress as snapshots
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => install.reload(), 1500);
    return () => clearTimeout(timer);
  }, [active, install]);
  const refreshInstall = useEffectEvent(reload);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh the provider after the installer reports its new version
  useEffect(() => {
    if (operation?.phase === "succeeded" && !installed) refreshInstall();
  }, [operation?.phase, installed]);
  const remove = () =>
    void run(async () => {
      const threads = await panel.request("listProviderThreads", { instanceId });
      await Dialog.confirm({
        title: gt`Remove account`,
        message: [
          row.displayName,
          ...threads.slice(0, 5).map((t) => t.title),
          threads.length > 5 ? "…" : "",
        ]
          .filter(Boolean)
          .join("\n"),
        confirmText: gt`Remove`,
        destructive: true,
        onConfirm: () => void run(() => panel.request("removeProviderInstance", { instanceId })),
      });
    });
  if (row.applicationOnly)
    return (
      <AppText className="px-4 pb-3 text-foreground-muted">{gt`Managed by the application`}</AppText>
    );
  return (
    <View className="bg-subtle">
      <SettingsSwitchRow
        label={gt`Enabled`}
        value={enabled}
        disabled={busy}
        onValueChange={(value) =>
          void run(() => panel.request("setProviderEnabled", { instanceId, enabled: value }))
        }
      />
      {installMessage && !repeatsProgress ? (
        <AppText className="px-4 py-2 text-foreground-muted">
          {installMessage === "Installation cancelled."
            ? gt`Installation cancelled.`
            : installMessage}
        </AppText>
      ) : null}
      {active && operation?.operationId ? (
        <Action
          label={gt`Cancel installation`}
          detail={progress}
          disabled={busy}
          onPress={() =>
            void run(async () => {
              await panel.request("provider.install.cancel", {
                instanceId,
                operationId: operation.operationId!,
              });
              install.reload();
            })
          }
        />
      ) : enabled && !installed && row.setup?.canInstall ? (
        <Action
          label={gt`Install`}
          disabled={busy}
          onPress={() =>
            void run(async () => {
              await panel.request("provider.install.start", { instanceId });
              install.reload();
            })
          }
        />
      ) : null}
      {enabled &&
      installed &&
      row.versionAdvisory?.status === "behind_latest" &&
      row.versionAdvisory.canUpdate ? (
        <Action
          label={gt`Update`}
          detail={row.versionAdvisory.latestVersion}
          loading={busy}
          onPress={() =>
            void run(() => panel.request("server.updateProvider", { provider: driver, instanceId }))
          }
        />
      ) : null}
      {enabled && (row.auth.action || (row.auth.canAuthenticate && installed)) ? (
        <Action
          label={row.auth.status === "authenticated" ? gt`Sign in again` : gt`Sign in`}
          disabled={busy}
          onPress={() => auth(row)}
        />
      ) : null}
      {enabled && row.auth.canLogout ? (
        <Action label={gt`Sign out`} disabled={busy} onPress={() => auth(row, true)} />
      ) : null}
      {row.setup?.documentationUrl ? (
        <LinkRow label={gt`Documentation`} url={row.setup.documentationUrl} />
      ) : null}
      {String(instanceId) !== driver ? (
        <>
          <Field label={gt`Name`} maxLength={128} value={name} onChangeText={rename} />
          <Action
            label={gt`Rename`}
            disabled={busy || !name.trim() || name.trim() === row.displayName}
            onPress={() =>
              void run(() =>
                panel.request("renameProviderInstance", { instanceId, displayName: name.trim() }),
              )
            }
          />
          <Action label={gt`Remove account`} tone="danger" disabled={busy} onPress={remove} />
        </>
      ) : null}
    </View>
  );
}

function AddAccount({ panel, done }: { panel: ComputerManagement; done: () => void }) {
  const gt = useGT();
  const [displayName, setName] = useState("");
  const [query, search] = useState("");
  const [agents, results] = useState<readonly AcpRegistrySearchAgent[]>();
  const { run, busy } = useComputerAction(panel, () => {});
  const create = (
    driver: "claudeAgent" | "codex" | "acpRegistry",
    agent?: AcpRegistrySearchAgent,
  ) =>
    void run(async () => {
      if (agent) await panel.request("server.prepareAcpRegistryAgent", { agentId: agent.id });
      await panel.request("createProviderInstance", {
        displayName: displayName.trim() || agent?.name || driver,
        driver,
        agentId: agent?.id,
      });
      done();
    });
  return (
    <SettingsSection title={gt`Add account`}>
      <Field label={gt`Name`} maxLength={128} value={displayName} onChangeText={setName} />
      <Action
        label={gt`Codex`}
        disabled={busy || !displayName.trim()}
        onPress={() => create("codex")}
      />
      <Action
        label={gt`Claude`}
        disabled={busy || !displayName.trim()}
        onPress={() => create("claudeAgent")}
      />
      <Field label={gt`ACP Registry`} maxLength={120} value={query} onChangeText={search} />
      <Action
        label={gt`Search`}
        loading={busy}
        onPress={() =>
          void run(async () =>
            results(
              (await panel.request("server.searchAcpRegistry", { query: query.trim(), limit: 30 }))
                .agents,
            ),
          )
        }
      />
      {agents?.length === 0 ? (
        <AppText className="p-4 text-foreground-muted">{gt`No results`}</AppText>
      ) : null}
      {agents?.map((agent) => (
        <Action
          key={agent.id}
          label={agent.name}
          description={agent.description}
          disabled={busy}
          onPress={() =>
            void Dialog.confirm({
              title: agent.name,
              message: [
                agent.authors.join(", "),
                agent.version,
                gt`Only install agents you trust.`,
              ].join("\n"),
              confirmText: gt`Install`,
              onConfirm: () => create("acpRegistry", agent),
            })
          }
        />
      ))}
    </SettingsSection>
  );
}

function SignIn({
  panel,
  row,
  restart,
  close,
}: {
  panel: ComputerManagement;
  row: ManagedProvider;
  restart: () => void;
  close: () => void;
}) {
  const gt = useGT();
  const { instanceId } = row;
  const [state, set] = useState<ProviderAuthState>();
  const [failure, fail] = useState<"expired" | "failed">();
  const [started, setStarted] = useState(false);
  const { run, busy } = useComputerAction(panel, () => {});
  const receive = useEffectEvent((event: ProviderAuthState) => {
    // A new subscription replays the previous attempt alongside the available methods.
    const previous = !started && ["cancelled", "failed", "succeeded"].includes(event.phase);
    set(previous ? { ...event, message: null } : event);
    if (started && event.phase === "succeeded") close();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host streams provider sign-in events until the channel closes
  useEffect(() => {
    let active = true;
    const stop = panel.watchAuth((event) => {
      if (event.instanceId !== instanceId || !active) return;
      receive(event);
    });
    void panel.request("provider.auth.subscribe", { instanceId }).catch(() => {
      if (active) fail("failed");
    });
    const timer = setTimeout(
      () => {
        if (active) fail("expired");
      },
      Math.max(0, panel.criticalUntil - Date.now()),
    );
    return () => {
      active = false;
      clearTimeout(timer);
      stop();
    };
  }, [panel, instanceId]);
  function signInMessage(message: string) {
    switch (message) {
      case "Starting sign-in.":
        return gt`Starting sign-in…`;
      case "Complete sign-in to continue.":
        return gt`Complete sign-in to continue.`;
      case "Checking provider sign-in.":
        return gt`Verifying…`;
      case "Sign-in is in progress in another client.":
        return gt`Sign-in is in progress on another device.`;
      case "Sign-in cancelled.":
        return gt`Sign-in cancelled.`;
      case "Sign-in expired. Start again.":
        return gt`Sign-in expired. Start again.`;
      case "Sign-in failed. Start again.":
        return gt`The sign-in couldn't continue. Try again.`;
      case "Sign-in complete.":
        return gt`Signed in`;
      case "Signed out.":
        return gt`Signed out`;
      default:
        return message;
    }
  }
  const flowId = state?.flowId;
  const interaction = state?.interaction;
  const ongoing = state && ["starting", "waiting", "verifying"].includes(state.phase);
  const cancel = () => {
    if (started && ongoing && flowId && !failure)
      void run(async () => {
        await panel.request("provider.auth.cancel", { instanceId, flowId });
        close();
      });
    else close();
  };
  const start = (methodId?: string) =>
    void run(async () => {
      setStarted(true);
      const result = await panel.request("provider.auth.start", { instanceId, methodId });
      if (result.phase === "succeeded") close();
      else set(result);
    });
  return (
    <SettingsSection title={row.displayName}>
      {failure ? (
        <Action
          label={gt`Sign in again`}
          description={
            failure === "expired"
              ? gt`The 30 minutes for sign-in have passed.`
              : gt`Could not sign in`
          }
          onPress={restart}
        />
      ) : !state ? (
        <AppActivityIndicator />
      ) : (
        <>
          {state.message ? (
            <AppText className="p-4 text-foreground">{signInMessage(state.message)}</AppText>
          ) : null}
          {!ongoing ? (
            state.methods?.length ? (
              state.methods.map((method) => (
                <Action
                  key={method.id}
                  label={method.name}
                  description={method.description ?? undefined}
                  disabled={busy}
                  onPress={() => start(method.id)}
                />
              ))
            ) : (
              <Action label={gt`Continue`} disabled={busy} onPress={() => start()} />
            )
          ) : !started ? (
            <AppActivityIndicator />
          ) : flowId ? (
            <Interaction
              key={flowId + interaction?.id}
              state={state}
              flowId={flowId}
              panel={panel}
            />
          ) : (
            <AppActivityIndicator />
          )}
        </>
      )}
      <Action label={gt`Cancel`} disabled={busy} onPress={cancel} />
    </SettingsSection>
  );
}

function Interaction({
  panel,
  state,
  flowId,
}: {
  panel: ComputerManagement;
  state: ProviderAuthState;
  flowId: string;
}) {
  const gt = useGT();
  const { interaction, instanceId } = state;
  const { run, busy } = useComputerAction(panel, () => {});
  const [values, set] = useState<Record<string, string>>({});
  const respond = (response: ProviderAuthResponse) =>
    void run(async () => {
      if (!interaction) return;
      await panel.request("provider.auth.respond", {
        instanceId,
        flowId,
        interactionId: interaction.id,
        response,
      });
      set({});
    });
  const field = (name: string, label: string, secret = true) => (
    <Field
      key={name}
      label={label}
      secureTextEntry={secret}
      autoComplete="off"
      value={values[name] ?? ""}
      onChangeText={(value) => set({ ...values, [name]: value })}
    />
  );
  if (interaction?.type === "credentials")
    return (
      <>
        {interaction.fields.map((f) => field(f.name, f.label, f.secret))}
        <Action
          label={gt`Continue`}
          disabled={busy}
          onPress={() => respond({ type: "credentials", values })}
        />
      </>
    );
  if (interaction?.type === "terminal")
    return (
      <>
        <AppText selectable className="px-4 font-mono text-foreground">
          {interaction.output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")}
        </AppText>
        {field("data", gt`Response`)}
        <Action
          label={gt`Send`}
          disabled={busy}
          onPress={() => respond({ type: "terminal", data: (values.data ?? "") + "\r" })}
        />
      </>
    );
  const url = interaction?.url ?? state.authorizationUrl;
  if (!url) return <AppActivityIndicator />;
  const consent = interaction?.type === "browser" && interaction.requiresConsent;
  return (
    <>
      {interaction?.type === "deviceCode" ? (
        <AppText selectable className="p-4 text-foreground">
          {interaction.userCode}
        </AppText>
      ) : null}
      <LinkRow
        url={url}
        label={consent ? gt`Allow and open in browser` : gt`Open in browser`}
        onOpen={() => {
          if (consent) respond({ type: "browser", action: "accept" });
        }}
      />
      {consent ? (
        <Action
          label={gt`Decline`}
          onPress={() => respond({ type: "browser", action: "decline" })}
        />
      ) : null}
      {!interaction || (interaction.type === "browser" && interaction.acceptsCallback) ? (
        <>
          {field("callback", interaction?.callbackKind === "code" ? gt`Code` : gt`Callback URL`)}
          <Action
            label={gt`Continue`}
            disabled={busy || !values.callback}
            onPress={() =>
              void run(() =>
                panel.request("provider.auth.complete", {
                  instanceId,
                  flowId,
                  callbackUrl: values.callback!.trim(),
                }),
              )
            }
          />
        </>
      ) : null}
    </>
  );
}
