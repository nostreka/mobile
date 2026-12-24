import { staleLimit } from "@t3tools/shared/usageLimits";
import { encode } from "../../nostreka/connect/transport.mjs";
import type {
  ProviderConsumeResetCreditInput,
  ServerProviderUsageLimits,
  UsageAccessRequest,
} from "@t3tools/contracts";
import { usageAccessReadsLabel } from "@t3tools/client-runtime/state/usage-access";
import { useMessages, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { ListActionRow as Action } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import * as Dialog from "../../components/ui/Dialog";
import { useNowMinuteMs } from "../../lib/clock";
import type { ComputerManagement, ComputerSettings } from "../../nostreka/computerManagement";
import { AccountLimits, useQuotaLabel } from "../usage/UsageLimitsSection";
import { usageWindowName } from "../../i18n/providerLabels";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { Field, Waiting, useComputerAction, useComputerRead } from "./computerSettings";

type Source = ComputerSettings["usageLimitSources"][string];
export function ComputerLimits({
  panel,
  requests,
  refresh,
}: {
  panel: ComputerManagement;
  requests: readonly UsageAccessRequest[];
  refresh: () => Promise<void>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const quotaLabel = useQuotaLabel();
  const now = useNowMinuteMs(true);
  const query = useComputerRead(panel, async () => {
    const [limits, settings] = await Promise.all([
      panel.request("getUsageLimits", {}),
      panel.request("getHostSettings"),
    ]);
    return { ...limits, configured: settings.usageLimitSources };
  });
  const [editing, edit] = useState<string>();
  const { busy, run } = useComputerAction(panel, () => {
    query.reload();
    void refresh();
  });
  if (!query.data) return <Waiting {...query} />;
  const { providers, sources, configured } = query.data;
  const update = async () => panel.request("getUsageLimits", { refresh: true });
  const seen = new Set<string>();
  const reset = (
    label: string,
    limits: ServerProviderUsageLimits,
    target: ProviderConsumeResetCreditInput,
  ) => {
    const credits = limits.resetCredits;
    if (
      !credits?.availableCount ||
      limits.unavailable ||
      ("sourceId" in target && !target.creditId)
    )
      return null;
    const id = limits.credentialFingerprint ?? credits.nextCreditId;
    if (id && seen.has(id)) return null;
    if (id) seen.add(id);
    return (
      <Action
        label={gt`Use credit`}
        detail={String(credits.availableCount)}
        disabled={busy}
        onPress={() =>
          void Dialog.confirm({
            title: label,
            message: gt`Use one credit to reset Codex limits? This cannot be undone.`,
            confirmText: gt`Use credit`,
            onConfirm: () =>
              void run(async () => {
                try {
                  const result = await panel.request("provider.consumeResetCredit", target);
                  Dialog.alert(
                    {
                      reset: gt`Limits reset.`,
                      noCredit: gt`No credits left.`,
                      alreadyRedeemed: gt`Credit already used.`,
                      nothingToReset: gt`No limits to reset.`,
                    }[result.outcome],
                    result.warning,
                  );
                } catch {
                  Dialog.alert(gt`Check your balance before trying again.`);
                }
                await update();
              }),
          })
        }
      />
    );
  };
  return (
    <>
      <SettingsSection>
        <Action label={gt`Refresh`} loading={busy} onPress={() => void run(update)} />
      </SettingsSection>
      {providers
        .filter(
          (p) =>
            p.enabled &&
            (p.usageLimits || p.usageAccess || requests.some((r) => r.instanceId === p.instanceId)),
        )
        .map((p) => {
          const limits = p.usageLimits;
          return (
            <SettingsSection key={p.instanceId}>
              {limits ? (
                <AccountLimits
                  driver={p.driver}
                  label={p.displayName}
                  instanceLabel={p.displayName}
                  first
                  now={now}
                  detail={undefined}
                  limits={{
                    ...limits,
                    windows: limits.windows.map((w, index) => ({
                      ...w,
                      id: w.id ?? String(index),
                      kind: w.kind ?? "other",
                    })),
                  }}
                />
              ) : null}
              {limits?.needsUsageAccess ||
              p.usageAccess ||
              requests.some((r) => r.instanceId === p.instanceId) ? (
                <SettingsSwitchRow
                  label={gt`Usage access`}
                  subtitle={[p.displayName, usageAccessReadsLabel(p.driver, messages)].join(" · ")}
                  disabled={busy}
                  value={p.usageAccess === "allowed"}
                  onValueChange={(allowed) =>
                    void run(async () => {
                      await panel.request("setProviderUsageAccess", {
                        instanceId: p.instanceId,
                        usageAccess: allowed ? "allowed" : "denied",
                      });
                      await update();
                    })
                  }
                />
              ) : null}
              {p.driver === "codex" && limits
                ? reset(p.displayName, limits, { instanceId: p.instanceId })
                : null}
            </SettingsSection>
          );
        })}
      {sources.map((source) => (
        <SettingsSection key={source.id} title={source.label} footer={source.error}>
          {source.accounts.map((account) => (
            <View key={account.id}>
              <AccountLimits
                driver={account.driver}
                label={account.driver}
                instanceLabel={account.email ?? account.id}
                detail={account.plan}
                limits={account.usageLimits}
                first
                now={now}
              />
              {account.driver === "codex"
                ? reset(source.label + " · " + account.id, account.usageLimits, {
                    sourceId: source.id,
                    accountId: account.id,
                    creditId: account.usageLimits.resetCredits?.nextCreditId ?? "",
                  })
                : null}
            </View>
          ))}
          {source.quotaAccounts?.map((account) =>
            account.windows.map((window) => (
              <ListRowLayout
                key={account.id + window.id}
                label={account.label}
                description={usageWindowName(window.label, messages)}
                detail={
                  staleLimit(source.checkedAt, window.resetsAt, now)
                    ? gt({ context: "limit reading" })`Out of date`
                    : quotaLabel(window)
                }
              />
            )),
          )}
        </SettingsSection>
      ))}
      <SettingsSection title={gt`Usage sources`}>
        {Object.entries(configured).map(([id, source]) => (
          <Action
            key={id}
            label={source.label ?? id}
            description={source.url}
            detail={source.enabled ? gt`Enabled` : gt`Disabled`}
            onPress={() => edit(id)}
          />
        ))}
        <Action label={gt`Add source`} onPress={() => edit("")} />
      </SettingsSection>
      {editing !== undefined ? (
        <SourceEditor
          key={editing}
          source={configured[editing]}
          cancel={() => edit(undefined)}
          save={(value) =>
            void run(async () => {
              const id = editing || encode(crypto.getRandomValues(new Uint8Array(18)));
              await panel.request("setHostSettings", { usageLimitSources: { [id]: value } });
              edit(undefined);
            })
          }
          busy={busy}
        />
      ) : null}
    </>
  );
}

function SourceEditor({
  source,
  save,
  cancel,
  busy,
}: {
  source?: Source;
  save: (source: (Source & { managementKey?: string }) | null) => void;
  cancel: () => void;
  busy: boolean;
}) {
  const gt = useGT();
  const [label, setLabel] = useState(source?.label ?? "");
  const [url, setUrl] = useState(source?.url ?? "");
  const [enabled, toggle] = useState(source?.enabled ?? true);
  const [proxy, change] = useState(source?.kind === "cliproxy");
  const [key, setKey] = useState<string>();
  const changed = source && (source.url !== url.trim() || proxy !== (source.kind === "cliproxy"));
  return (
    <SettingsSection>
      <Field label={gt`Name`} value={label} onChangeText={setLabel} />
      <Field label={gt`URL`} value={url} onChangeText={setUrl} />
      <SettingsSwitchRow label={gt`CLIProxy`} value={proxy} onValueChange={change} />
      <Field
        label={gt`Management key`}
        secureTextEntry
        value={key ?? ""}
        placeholder={
          source?.managementKeySet && !changed && key === undefined ? "••••••" : undefined
        }
        onChangeText={setKey}
      />
      {source?.managementKeySet ? <Action label={gt`Clear`} onPress={() => setKey("")} /> : null}
      <SettingsSwitchRow label={gt`Enabled`} value={enabled} onValueChange={toggle} />
      <Action
        label={gt`Save`}
        disabled={busy || !/^https?:\/\//i.test(url.trim())}
        onPress={() =>
          save({
            label: label.trim() || undefined,
            url: url.trim(),
            enabled,
            kind: proxy ? "cliproxy" : "http",
            managementKey: key ?? (changed ? "" : undefined),
          })
        }
      />
      {source ? (
        <Action
          label={gt`Remove`}
          tone="danger"
          disabled={busy}
          onPress={() =>
            void Dialog.confirm({
              title: source.label ?? source.url,
              confirmText: gt`Remove`,
              destructive: true,
              onConfirm: () => save(null),
            })
          }
        />
      ) : null}
      <Action label={gt`Cancel`} onPress={cancel} />
    </SettingsSection>
  );
}
