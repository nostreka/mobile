import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { ProviderReading } from "./ProviderReading";
import type {
  AcpRegistrySearchAgent,
  ProviderAuthResponse,
  ProviderAuthState,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { View, type ViewInstance } from "react-native";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ListActionRow as Action } from "../../components/ui/ListActionRow";
import { Progress } from "../../components/ui/Progress";
import * as Dialog from "../../components/ui/Dialog";
import { isAppActive, subscribeAppActive } from "../../lib/appState";
import type { ComputerManagement, ManagedProvider } from "../../nostreka/computerManagement";
import {
  createProviderAccount,
  followRegistrySignIn,
  linkDeadline,
  pollProviderProgress,
  providerForAuth,
  registryLinkState,
  registrySignIns,
  type RegistryLink,
} from "../../nostreka/providerAccounts";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  ComputerPageScroll,
  Field,
  LinkRow,
  Waiting,
  useComputerAction,
  useComputerRead,
  useSignInInterruption,
} from "./computerSettings";

function updating(row: ManagedProvider) {
  return row.updateState?.status === "queued" || row.updateState?.status === "running";
}

/** An installation this phone followed. Its computer checks the new CLI after `finished`. */
type NewCli = { instanceId: string; operationId: string; finished: boolean };

function needsOutsideSignIn({ auth }: ManagedProvider) {
  return auth.status === "unauthenticated" && !auth.canAuthenticate && !auth.action;
}

function problemText(gt: ReturnType<typeof useGT>, row: ManagedProvider) {
  const { problem } = row;
  if (row.installed && needsOutsideSignIn(row))
    return gt`Sign in with this provider’s CLI or correct its key in Seszat on this computer, then check again.`;
  switch (problem) {
    case undefined:
    case "checking":
      return undefined;
    case "credentials":
      return gt`Couldn’t read the saved sign-in on this computer. Sign in again.`;
    case "keychain":
      return gt`Couldn’t read the saved sign-in on this computer. Unlock its keychain and check again, or sign in again.`;
    case "tokenSharing":
      return gt`ChatGPT isn’t sharing access with Codex. Sign in again and allow it.`;
    case "path":
      return gt`The CLI file set for this provider is missing or can’t run. Correct its path in Seszat on this computer.`;
    case "plan":
      return gt`This account needs a paid plan. Upgrade it or sign in with another one.`;
    case "server":
      return gt`Couldn’t reach this provider’s server. Check that it’s running and its address in Seszat is correct.`;
    case "blocked":
      return gt`macOS blocks this CLI. Reinstall it on this computer.`;
    case "timeout":
      return gt`The provider didn’t respond in time.`;
    case "failed":
      return gt`The CLI is installed but doesn’t work. If checking again doesn’t help, reinstall it on this computer.`;
    case "unverified":
      return gt`Couldn’t confirm the sign-in.`;
    default:
      return gt`The provider reports a problem. See the details in Seszat on this computer.`;
  }
}

/** Not installed and signed out already say what is wrong, unless there is a more exact reason. */
function showsProblem(row: ManagedProvider) {
  const { enabled, installed, auth, problem } = row;
  return (
    enabled &&
    !!problem &&
    problem !== "checking" &&
    ((installed && (auth.status !== "unauthenticated" || needsOutsideSignIn(row))) ||
      problem === "path" ||
      problem === "tokenSharing")
  );
}

function canSignIn(row: ManagedProvider) {
  return (
    row.enabled &&
    !row.applicationOnly &&
    !updating(row) &&
    (row.auth.canAuthenticate || !!row.auth.action)
  );
}

type Props = {
  hostId: string;
  onInterrupted: () => void;
  panel: ComputerManagement;
  authorize: (action: (client: ComputerManagement) => Promise<void>) => void;
};
export function ComputerProviders({ hostId, panel, authorize, onInterrupted }: Props) {
  const navigation = useNavigation();
  const gt = useGT();
  const [newCli, trackCli] = useState<NewCli>();
  const checkingCli = (row: ManagedProvider) =>
    row.problem === "checking" ||
    (!row.installed && !!newCli?.finished && newCli.instanceId === row.instanceId);
  function providerStatus(row: ManagedProvider) {
    if (updating(row)) return row.updateState?.status === "queued" ? gt`Queued` : gt`Updating…`;
    if (row.driver === "claudeAgent" && row.availability === "unavailable")
      return gt({ context: "provider status" })`Needs setup`;
    if (!row.enabled || row.status === "disabled")
      return gt({ context: "provider status" })`Disabled`;
    if (row.updateState?.status === "failed") return gt`Update failed`;
    if (checkingCli(row)) return gt`Checking…`;
    if (!row.installed) return gt({ context: "provider status" })`Not installed`;
    if (row.auth.status === "unauthenticated")
      return gt({ context: "provider status" })`Sign in required`;
    if (row.availability === "unavailable" || row.status === "error")
      return gt({ context: "provider status" })`Unavailable`;
    return row.status === "ready"
      ? gt({ context: "provider status" })`Ready`
      : gt({ context: "provider status" })`Needs attention`;
  }
  const query = useComputerRead(panel, async (signal) => {
    const check = registrySignIns.get(hostId);
    const refresh = check?.refresh();
    const until = Math.min(check?.until ?? 0, panel.criticalUntil);
    const [providers, settings] = await Promise.all([
      panel.request("listProviders", refresh ? { refresh } : {}),
      panel.request("getHostSettings"),
    ]);
    const waiting = check && check.waiting(providers) && Date.now() < until;
    if (!signal.aborted && !waiting && registrySignIns.get(hostId) === check) {
      registrySignIns.delete(hostId);
    }
    return { providers, settings, followUntil: waiting ? until : undefined };
  });
  const limits = useComputerRead(
    panel.supports("getUsageLimits") ? panel : undefined,
    async () => (await panel.request("getUsageLimits", {})).sources,
  );
  const { run, busy } = useComputerAction(panel, () => {
    query.reload();
    limits.reload();
  });
  const [selected, select] = useState<string>();
  const [adding, add] = useState(false);
  const [login, setLogin] = useState<ManagedProvider>();
  const [action, setAction] = useState<ManagedProvider>();
  const scroll = use(ComputerPageScroll);
  const addedRow = useRef<ViewInstance>(null);
  const added = useRef<string | undefined>(undefined);
  const [lastLink, setLastLink] = useState<RegistryLink>();
  const [updates, setUpdates] = useState(0);
  const update = async ({ driver, instanceId }: ManagedProvider) => {
    setUpdates((count) => count + 1);
    await panel
      .request("server.updateProvider", { provider: driver, instanceId })
      .finally(() => setUpdates((count) => count - 1));
  };
  const focused = useIsFocused();
  const pollUpdates =
    updates > 0 || !!query.data?.providers.some((row) => updating(row) || checkingCli(row));
  if (
    newCli &&
    query.data?.providers.some((p) => p.instanceId === newCli.instanceId && p.installed)
  )
    trackCli(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a CLI that never passes its check must offer Install again
  useEffect(() => {
    if (!newCli?.finished) return;
    const timer = setTimeout(() => trackCli(undefined), 60_000);
    return () => clearTimeout(timer);
  }, [newCli]);
  const followUntil = query.data?.followUntil;
  const refreshProviders = useEffectEvent(() => {
    if (!query.refreshing && panel.active && isAppActive()) query.reload();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates and browser sign-ins are published through provider snapshots
  useEffect(() => {
    if (!focused || login || action) return;
    const stop = pollProviderProgress(panel, pollUpdates, followUntil, () => refreshProviders());
    const unsubscribe = followUntil
      ? subscribeAppActive(() => {
          if (Date.now() < followUntil) refreshProviders();
        })
      : undefined;
    return () => {
      stop?.();
      unsubscribe?.();
    };
  }, [focused, login, action, panel, pollUpdates, followUntil]);
  useSignInInterruption(panel, !!login || !!action, onInterrupted);
  const closeAction = (row: ManagedProvider, outcome: "expired" | "cancelled") => {
    setAction(undefined);
    if (row.auth.action) {
      setLastLink({
        instanceId: row.instanceId,
        elicitationId: row.auth.action.elicitationId,
        outcome,
      });
    }
    query.reload();
  };
  const provider = query.data?.providers.find((p) => p.instanceId === selected);
  const link = provider && registryLinkState(provider, lastLink);
  const expireAction = useEffectEvent((row: ManagedProvider) => closeAction(row, "expired"));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the ACP link and the owner's confirmation have separate deadlines
  useEffect(() => {
    const expiring = action ?? provider;
    const deadline = action ? Math.min(linkDeadline(action), panel.criticalUntil) : link?.deadline;
    if (login || !expiring || deadline === undefined || !Number.isFinite(deadline)) return;
    const timer = setTimeout(() => expireAction(expiring), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [provider, link?.deadline, login, action, panel]);
  const visibleId = login || action ? undefined : provider?.instanceId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- position the new account once its details are laid out, including on return from sign-in
  useLayoutEffect(() => {
    if (selected !== added.current) added.current = undefined;
    if (!visibleId || visibleId !== added.current) return;
    const page = scroll?.current;
    const content = page?.getInnerViewRef();
    if (!page || !content) return;
    addedRow.current?.measureLayout(content, (_, y) => {
      page.scrollTo({ y: Math.max(0, y - page.offsetHeight / 4), animated: false });
    });
  }, [scroll, selected, visibleId]);
  const auth = (row: ManagedProvider, logout = false) =>
    authorize(async (client) => {
      const { instanceId } = row;
      const retry = !logout && lastLink?.instanceId === instanceId;
      const fresh = await providerForAuth(client, row, retry).catch(() => undefined);
      if (!client.active) return;
      if (fresh && !logout && fresh.driver === "acpRegistry" && linkDeadline(fresh) <= Date.now()) {
        closeAction(fresh, "expired");
        return;
      }
      if (!fresh || (!logout && !canSignIn(fresh))) {
        query.reload();
        Dialog.alert(gt`Could not sign in`);
        return;
      }
      if (logout) {
        await client.request("provider.auth.logout", { instanceId }).then(query.reload, () => {
          if (client.active) Dialog.alert(gt`Something went wrong`);
        });
      } else {
        registrySignIns.delete(hostId);
        setLastLink(undefined);
        if (fresh.auth.action) setAction(fresh);
        else setLogin(fresh);
      }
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
              if (result.accepted) {
                registrySignIns.set(
                  hostId,
                  followRegistrySignIn(action.instanceId, elicitationId, result.openUntil),
                );
              }
              setLastLink({
                instanceId: action.instanceId,
                elicitationId,
                outcome: result.accepted ? "accepted" : "failed",
              });
              setAction(undefined);
            })
          }
        />
        <Action label={gt`Cancel`} onPress={() => closeAction(action, "cancelled")} />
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
        {panel.supports("getUsageLimits") ? (
          <Action
            label={gt({ context: "usage view tab, subscription limits" })`Limits`}
            onPress={() =>
              navigation.dispatch(StackActions.push("SettingsComputer", { hostId, page: "usage" }))
            }
          />
        ) : null}
        <Action label={adding ? gt`Cancel` : gt`Add account`} onPress={() => add(!adding)} />
      </SettingsSection>
      {adding ? (
        <AddAccount
          panel={panel}
          reload={query.reload}
          done={(instanceId, row) => {
            add(false);
            select(instanceId);
            added.current = instanceId;
            if (!row) Dialog.alert(gt`Account added. Check again to sign in.`);
            else if (canSignIn(row)) auth(row);
          }}
        />
      ) : null}
      <SettingsSection>
        {providers.map((row) => (
          <View key={row.instanceId} ref={provider === row ? addedRow : undefined}>
            <Action
              leading={<ProviderIcon provider={row.driver} size={22} />}
              label={row.displayName}
              description={[providerStatus(row), row.installedVersion ?? row.version]
                .filter(Boolean)
                .join(" · ")}
              detail={provider === row ? gt`Close` : gt`Manage`}
              onPress={() => select(provider === row ? undefined : row.instanceId)}
            />
            {showsProblem(row) && !updating(row) ? (
              <AppText className="px-4 pb-3 text-foreground-muted">{problemText(gt, row)}</AppText>
            ) : null}
            {row.enabled && row.installed && !row.applicationOnly ? (
              <ProviderReading hostId={hostId} row={row} sources={limits.data ?? []} />
            ) : null}
            {provider === row ? (
              <ProviderDetails
                row={row}
                panel={panel}
                auth={auth}
                reload={query.reload}
                newCli={newCli?.instanceId === row.instanceId ? newCli : undefined}
                trackCli={trackCli}
                signInProblem={link?.problem}
                update={update}
              />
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
  newCli,
  trackCli,
  auth,
  signInProblem,
  update,
}: {
  signInProblem: "expired" | "failed" | undefined;
  update: (row: ManagedProvider) => Promise<void>;
  row: ManagedProvider;
  panel: ComputerManagement;
  reload: () => void;
  newCli: NewCli | undefined;
  trackCli: (cli: NewCli | undefined) => void;
  auth: (row: ManagedProvider, logout?: boolean) => void;
}) {
  const gt = useGT();
  const { instanceId, driver, enabled, installed } = row;
  const [name, rename] = useState(row.displayName);
  const { run, busy } = useComputerAction(panel, reload);
  const [pending, setPending] = useState<"install" | "update" | "cancel">();
  const [error, setError] = useState<string>();
  const missingSdk = driver === "claudeAgent" && row.availability === "unavailable";
  const canInstall = !installed && !missingSdk && row.setup?.canInstall;
  const outdated = installed && row.versionAdvisory?.status === "behind_latest";
  const canUpdate = outdated && row.versionAdvisory?.canUpdate;
  const install = useComputerRead(
    canInstall && enabled && !row.applicationOnly ? panel : undefined,
    () => panel.request("provider.install.status", { instanceId }),
    instanceId,
  );
  const operation = install.data;
  const phase =
    operation?.phase === "downloading"
      ? gt`Downloading…`
      : operation?.phase === "extracting"
        ? gt`Extracting…`
        : operation?.phase === "verifying"
          ? gt`Verifying…`
          : undefined;
  const operationId = operation?.operationId;
  const active = !!operationId && !!phase;
  const followed = !!newCli && newCli.operationId === operationId;
  const checking =
    row.problem === "checking" || (followed && operation?.phase === "succeeded" && !installed);
  const progress = updating(row)
    ? row.updateState?.status === "queued"
      ? gt`Queued`
      : gt`Updating…`
    : pending === "update" || (checking && !pending)
      ? gt`Checking…`
      : (phase ?? (pending ? gt`Installing…` : undefined));
  const failure =
    error ??
    (operation?.phase === "failed"
      ? operation.message?.trim() || gt`Setup failed. Try again.`
      : row.updateState?.status === "failed"
        ? row.updateState.message?.trim() || gt`Setup failed. Try again.`
        : undefined);
  const maintain = (kind: "install" | "update" | "cancel") =>
    void run(async () => {
      setPending(kind);
      setError(undefined);
      try {
        if (kind === "update") await update(row);
        else if (kind === "install") {
          const started = await panel.request("provider.install.start", { instanceId });
          if (started.operationId)
            trackCli({ instanceId, operationId: started.operationId, finished: false });
        } else if (operationId)
          await panel.request("provider.install.cancel", { instanceId, operationId });
      } catch {
        const message =
          kind === "update"
            ? gt`Update failed. Check the connection and permissions on this computer, then retry.`
            : gt`Couldn’t change the installation. Check the connection and try again.`;
        if (kind === "cancel") {
          if (panel.active) Dialog.alert(message);
        } else setError(message);
      }
      setPending(undefined);
      if (kind !== "update") install.reload();
    });
  const installMessage = operation?.message;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- this host exposes installation progress as snapshots
  useEffect(() => {
    if (!active || install.refreshing) return;
    const timer = setTimeout(() => install.reload(), 1500);
    return () => clearTimeout(timer);
  }, [active, install]);
  const refreshInstall = useEffectEvent(reload);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh the provider after the installer reports its new version
  useEffect(() => {
    if (operation?.phase === "succeeded" && !installed) refreshInstall();
  }, [operation?.phase, installed]);
  const succeeded = operation?.phase === "succeeded";
  const followInstall = useEffectEvent((id: string, finished: boolean) => {
    if (newCli?.operationId === id ? finished && !newCli.finished : !finished)
      trackCli({ instanceId, operationId: id, finished });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the provider list keeps following the new CLI after these details close
  useEffect(() => {
    if (operationId && (active || succeeded)) followInstall(operationId, succeeded);
  }, [operationId, active, succeeded]);
  const remove = () =>
    void run(async () => {
      const threads = await panel.request("listProviderThreads", { instanceId });
      const names = threads
        .slice(0, 5)
        .map((t) => t.title || t.threadId)
        .join("\n");
      await Dialog.confirm({
        title: gt`Remove account`,
        message: [
          row.displayName,
          threads.length
            ? gt`These threads will need a different account. Their history stays on this computer.`
            : gt`No threads currently use this account.`,
          threads.length ? `${gt`Threads`} (${threads.length})` : "",
          threads.length > 5 ? gt`${{ names }} and ${{ count: threads.length - 5 }} more` : names,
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
      {missingSdk ? (
        <View className="gap-2 px-4 py-2">
          <AppText>{gt`Claude Code needs its SDK. Run this command on the selected computer, then restart Nostreka AI on it.`}</AppText>
          <AppText selectable className="font-mono text-foreground">
            ~/.local/share/nostreka/ai/nostreka-ai claude-sdk
          </AppText>
        </View>
      ) : enabled && progress ? (
        <>
          <View className="gap-2 px-4 py-3">
            <AppText accessibilityLiveRegion="polite">{progress}</AppText>
            <Progress
              label={progress}
              value={
                operation?.totalBytes ? operation.downloadedBytes / operation.totalBytes : undefined
              }
            />
          </View>
          {active ? (
            <Action
              label={gt`Cancel installation`}
              disabled={busy}
              onPress={() => maintain("cancel")}
            />
          ) : null}
        </>
      ) : enabled ? (
        <>
          {failure ? (
            <AppText accessibilityRole="alert" className="px-4 py-2 text-danger-foreground">
              {failure}
            </AppText>
          ) : installMessage ? (
            <AppText className="px-4 py-2 text-foreground-muted">
              {installMessage === "Installation cancelled."
                ? gt`Installation cancelled.`
                : installMessage}
            </AppText>
          ) : null}
          {install.failed ? (
            <Action
              label={gt`Try again`}
              description={gt`Couldn’t load settings.`}
              onPress={install.reload}
            />
          ) : canInstall || canUpdate ? (
            <Action
              label={failure ? gt`Try again` : canInstall ? gt`Install` : gt`Update`}
              detail={canUpdate ? row.versionAdvisory?.latestVersion : undefined}
              disabled={busy || (canInstall && install.refreshing)}
              onPress={() => maintain(canInstall ? "install" : "update")}
            />
          ) : !installed || outdated ? (
            <AppText className="px-4 py-2 text-foreground-muted">
              {installed
                ? gt`Update the CLI on this computer, then check again.`
                : gt`Install the provider’s CLI on this computer, add it to PATH and check again.`}
            </AppText>
          ) : failure || showsProblem(row) ? (
            <Action
              label={failure ? gt`Refresh` : gt`Check again`}
              disabled={busy}
              onPress={() => void run(() => panel.request("listProviders", { refresh: true }))}
            />
          ) : null}
        </>
      ) : null}
      {!progress && enabled && driver === "acpRegistry" && signInProblem ? (
        <Action
          label={gt`Sign in again`}
          description={
            signInProblem === "expired"
              ? gt`Sign-in expired. Start again.`
              : gt`The sign-in couldn't continue. Try again.`
          }
          disabled={busy}
          onPress={() => auth(row)}
        />
      ) : !progress && canSignIn(row) && (row.auth.action || installed) ? (
        <Action
          label={row.auth.status === "authenticated" ? gt`Sign in again` : gt`Sign in`}
          disabled={busy}
          onPress={() => auth(row)}
        />
      ) : null}
      {enabled && !progress && row.auth.canLogout ? (
        <Action label={gt`Sign out`} disabled={busy} onPress={() => auth(row, true)} />
      ) : null}
      {row.setup?.documentationUrl ? (
        <LinkRow
          label={
            (!installed && !canInstall) || (outdated && !canUpdate)
              ? gt`Setup guide`
              : gt`Documentation`
          }
          url={row.setup.documentationUrl}
        />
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

function AddAccount({
  panel,
  done,
  reload,
}: {
  panel: ComputerManagement;
  reload: () => void;
  done: (instanceId: string, row?: ManagedProvider) => void;
}) {
  const gt = useGT();
  const [displayName, setName] = useState("");
  const [query, search] = useState("");
  const [agents, results] = useState<readonly AcpRegistrySearchAgent[]>();
  const pending = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismissing the form must also dismiss any delayed sign-in
  useEffect(
    () => () => {
      pending.current = false;
    },
    [],
  );
  const { run, busy } = useComputerAction(panel, () => {});
  const create = (
    driver: "claudeAgent" | "codex" | "acpRegistry",
    agent?: AcpRegistrySearchAgent,
  ) =>
    void run(async () => {
      pending.current = true;
      if (agent) await panel.request("server.prepareAcpRegistryAgent", { agentId: agent.id });
      if (!pending.current || !panel.active) return;
      const created = await createProviderAccount(
        panel,
        {
          displayName: displayName.trim() || agent?.name || driver,
          driver,
          agentId: agent?.id,
        },
        reload,
        () => pending.current,
      );
      if (created) done(created.instanceId, created.row);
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
