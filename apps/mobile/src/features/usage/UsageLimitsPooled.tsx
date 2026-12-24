import { environmentIdsKey } from "@t3tools/client-runtime/state/usage";
import { Atom } from "effect/reactivity";
import { serverEnvironment } from "../../state/server";
import { splitEnvironmentIds } from "./usageLimitsRefresh";
import { collectRoutingLimits } from "./routingLimits";
import { usageWindowName } from "../../i18n/providerLabels";
import { usageLimitsShowUsedAtom } from "../../state/preferences";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EnvironmentId,
  type ServerProviderUsageWindow,
  type ModelRoutingStateResult,
} from "@t3tools/contracts";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  staleLimit,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
  type LimitAccount,
} from "@t3tools/shared/usageLimits";
import { collectExternalUsageLinks, collectLimitNotices } from "@t3tools/shared/usageLimitsCopy";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { use, useState } from "react";
import { Pressable, View } from "react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { MessageResolver } from "../../i18n/messages";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { WindowRow, ResetCredits, resetLabels, useQuotaLabel } from "./UsageLimitsSection";

const routingLimitsAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const hosts: { name: string; state: ModelRoutingStateResult }[] = [];
    const missing: string[] = [];
    const offline: string[] = [];
    let pending = false;
    for (const environmentId of splitEnvironmentIds(key)) {
      const presentation = get(environmentPresentations.presentationAtom(environmentId));
      if (!presentation) continue;
      const name = presentation.entry.target.label;
      if (presentation.connection.phase !== "connected") {
        offline.push(name);
        continue;
      }
      if (!presentation.serverConfig?.environment.capabilities.threadModelRouting) {
        missing.push(name);
        continue;
      }
      const result = get(serverEnvironment.modelRoutingState({ environmentId, input: {} }));
      if (result._tag === "Success") hosts.push({ name, state: result.value });
      else if (result._tag === "Failure") missing.push(name);
      else pending = true;
    }
    return { hosts, missing, offline, pending };
  }),
);

function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName) return account.displayName;
  if (!account.email) return providerClients.get(account.driver)?.label ?? account.driver;
  return (
    emailInitials(account.email) || resolve(msg({ context: "fallback account name" })`Account`)
  );
}

function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
}) {
  const quotaLabel = useQuotaLabel();
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const navigation = useNavigation();
  const routing = useAtomValueWhileVisible(
    routingLimitsAtom(environmentIdsKey(selected.keys())),
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const pools = collectRoutingLimits(routing.hosts, now);
  const online = new Map([...selected].filter(([, p]) => p.connection.phase === "connected"));
  const accounts = collectLimitAccounts(online, { now });
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const quotaSources = collectHttpQuotaSources(online);
  const m = useMessages();
  const notices = collectLimitNotices(online, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const gt = useGT();
  return (
    <View className="gap-4">
      {!routing.pending &&
      !routing.missing.length &&
      !routing.offline.length &&
      !accounts.length &&
      pools.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? gt`Select a computer to see limits.`
            : gt`No provider on the selected computers reports subscription limits.`}
        </Text>
      ) : null}
      {routing.offline.map((name) => (
        <Text key={name} className="text-sm text-foreground-muted">
          {name} · {gt`Offline`}
        </Text>
      ))}
      {routing.missing.map((name) => (
        <Text key={name} className="text-sm text-foreground-muted">
          {name} · {gt`Update Nostreka AI on this computer to see all limits.`}
        </Text>
      ))}
      {pools.map((pool) => (
        <View key={pool.name} className="gap-3 rounded-[24px] bg-grouped-card p-4">
          <Text className="text-base font-t3-medium text-foreground">{pool.name}</Text>
          <Text className="text-sm text-foreground-muted">{pool.hosts.join(", ")}</Text>
          {!pool.windows.length ? (
            <Text className="text-sm text-foreground-muted">{gt({
              context: "limit reading",
            })`No reading`}</Text>
          ) : null}
          {pool.windows.map((w) => {
            const name =
              w.kind === "session"
                ? "Session"
                : w.kind === "weekly"
                  ? "Weekly"
                  : w.kind === "monthly"
                    ? "Monthly"
                    : w.windowId;
            const value =
              w.remaining === null
                ? w.stale
                  ? gt({ context: "limit reading" })`Out of date`
                  : gt({ context: "limit reading" })`No reading`
                : showUsed
                  ? gt`${{ used: Math.round(100 - w.remaining) }}% used`
                  : gt({
                      context: "limit reading",
                    })`${{ remaining: w.remaining > 0 && w.remaining < 1 ? "<1" : Math.round(w.remaining) }}% left`;
            return (
              <View key={JSON.stringify([w.windowId, w.model])} className="gap-1">
                <Text className="text-base text-foreground">
                  {[usageWindowName(name, m), w.model || w.models.join(", "), value]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {w.remaining !== null && w.resetsAt ? (
                  <Text className="text-sm text-foreground-muted">{gt({
                    context: "limit reading",
                  })`Resets ${{ time: new Date(w.resetsAt).toLocaleString() }}`}</Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
      {quotaSources.map((source) => (
        <View key={source.key} className="gap-3 rounded-[24px] bg-grouped-card p-4">
          <Text className="text-base font-t3-medium text-foreground">{source.label}</Text>
          {source.quotaAccounts?.map((account) => (
            <View key={account.id} className="gap-1">
              <Text className="text-sm font-t3-medium text-foreground">{account.label}</Text>
              {account.windows.map((window) => {
                const stale = staleLimit(source.checkedAt, window.resetsAt, now);
                const reset = stale ? null : resetLabels(window, now, m);
                return (
                  <View key={window.id} className="flex-row justify-between gap-3">
                    <Text className="shrink text-sm text-foreground-muted">
                      {usageWindowName(window.label, m)}
                    </Text>
                    <Text className="text-sm text-foreground-muted">
                      {stale ? gt({ context: "limit reading" })`Out of date` : quotaLabel(window)}
                      {reset ? ` · ${reset.compact}` : ""}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      ))}
      {accounts.map((account) => {
        const provider = providerClients.get(account.driver)?.label ?? account.driver;
        const name = accountName(account, m);
        const count = account.limits.resetCredits?.availableCount ?? 0;
        return (
          <View key={account.key} className="gap-3 rounded-[24px] bg-grouped-card p-4">
            <View className="flex-row items-center gap-2">
              <ProviderIcon provider={account.driver} size={20} />
              <Text className="flex-1 text-base font-t3-medium text-foreground">
                {[provider, name === provider ? null : name, account.sourceLabel]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {count > 0 ? (
                <>
                  <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                  <Text className="text-sm text-foreground">{count}</Text>
                </>
              ) : null}
            </View>
            <Text className="text-sm text-foreground-muted">
              {account.environments.map((h) => h.label).join(", ")}
            </Text>
            {account.limits.windows.map((window) => (
              <Pressable
                key={window.id}
                accessibilityRole="button"
                className="min-h-11 justify-center"
                onPress={() =>
                  navigation.navigate("SettingsUsageAccount", {
                    accountKey: account.key,
                    windowId: window.id,
                    windowKind: window.kind,
                    environmentIds:
                      selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds],
                  })
                }
              >
                <WindowRow
                  window={window}
                  checkedAt={account.limits.checkedAt}
                  color={null}
                  now={now}
                />
              </Pressable>
            ))}
          </View>
        );
      })}
      {externalLinks.map((link) => (
        <View
          key={`${link.driver}:${link.url}`}
          className="gap-3 rounded-xl border border-border-subtle p-4"
        >
          <Text className="text-base font-t3-medium text-foreground">{link.label}</Text>
          <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text className="text-sm text-foreground-muted">{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-11 justify-center"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-medium text-primary">
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </View>
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3.5 py-3"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {notices.map((notice) => (
              <Text key={notice} className="text-sm font-t3-medium text-warning-foreground">
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-sm font-t3-medium text-warning-foreground">
                <T>
                  <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                  known values.
                </T>
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: ServerProviderUsageWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(
    new Map([...selected].filter(([, p]) => p.connection.phase === "connected")),
    { now },
  );
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const window = account?.limits.windows.find((w) => w.id === windowId && w.kind === windowKind);
  const stale = account && window && staleLimit(account.limits.checkedAt, window.resetsAt, now);
  const evenPace = window ? paceRemainingPercent(window, now) : null;
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  const m = useMessages();
  return (
    <SettingsScreen title={gt({ context: "screen title" })`Account`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !window ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected computers.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={revealed ? gt`Hide account email` : gt`Reveal account email`}
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {usageWindowName(window.label, m)}
              </Text>
              {stale ? (
                <Text className="text-sm text-foreground-muted">{gt({
                  context: "limit reading",
                })`Out of date`}</Text>
              ) : (
                <>
                  <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                    {showUsed ? (
                      <T>
                        <Var>{usageLimitDisplayPercent(remainingPercent(window), true)}</Var>% used
                      </T>
                    ) : (
                      gt({
                        context: "limit reading",
                      })`${{ remaining: remainingPercent(window) }}% left`
                    )}
                  </Text>
                  {window.resetsAt ? (
                    <Text selectable className="text-sm text-foreground-muted">
                      <T>
                        Resets{" "}
                        <Var>
                          {new Date(window.resetsAt).toLocaleString(undefined, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </Var>
                      </T>
                    </Text>
                  ) : null}
                  {evenPace !== null ? (
                    <Text className="text-sm text-foreground-muted">
                      {showUsed ? (
                        <T>
                          Even pace: <Var>{usageLimitDisplayPercent(evenPace, true)}</Var>% used by
                          now
                        </T>
                      ) : (
                        <T>
                          Even pace: <Var>{evenPace}</Var>% left by now
                        </T>
                      )}
                    </Text>
                  ) : null}
                </>
              )}
            </View>
            <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt({ context: "heading for environments signed in to the account" })`Signed in`
                  : gt({ context: "heading for where account limits come from" })`Source`}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && account.limits.resetCredits ? (
              <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
