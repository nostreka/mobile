import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useMemo, useState } from "react";
import { Share, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import type {
  FleetInspectHostResult,
  FleetPersonContact,
} from "../../nostreka/connect/NostrekaConnect.d.mts";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { useConnectSession } from "../../nostreka/useConnectSession";
import { FleetConfirmation } from "./ComputerSettingsRouteScreen";
import { PendingBlocks, useBlockDevices } from "./FleetOfflineBlock";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { FleetRecoverySection } from "./FleetRecoverySection";
import { FleetPhoneKeySection } from "./FleetPhoneKeySection";
import { Field } from "./computerSettings";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  computerStateLabel,
  errorStatus,
  formatFailedLogoutCount,
  formatHostLoadText,
  formatRelativeDay,
  formatServicesList,
  formatSessionCountHeader,
  groupFleetDevices,
  roleSummary,
  sessionDisplayName,
  useAuthorizedFleetAction,
  useFleetData,
  VALID_CONNECT_ID,
} from "./fleetShared";

export type FleetSubpage = "sessions" | "contacts" | "add" | "add-browser";

export function SettingsFleetRouteScreen({
  route,
}: StaticScreenProps<{ readonly page?: FleetSubpage } | undefined>) {
  const page = route.params?.page;
  if (page === "sessions") return <FleetSessionsPage />;
  if (page === "contacts") return <FleetContactsPage />;
  if (page === "add" || page === "add-browser") {
    return <FleetAddComputerPage initialKind={page === "add-browser" ? "browser" : undefined} />;
  }
  return <FleetMainPage />;
}

function FleetMainPage() {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const leaveOnRevoke = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
  }, [navigation]);

  const { phraseNeeds = [] } = useConnectSession();
  const fleet = useFleetData(leaveOnRevoke);
  const auth = useAuthorizedFleetAction(m, fleet.reload);

  const hosts = useMemo(() => fleet.fleetView?.hosts ?? [], [fleet.fleetView?.hosts]);
  const devicesMeta = useMemo(() => fleet.fleetView?.devices ?? {}, [fleet.fleetView?.devices]);
  const unlistedHosts = fleet.fleetView?.unlistedHosts ?? [];
  const roles = fleet.fleetView?.roles ?? {};
  const dirDevices = useMemo(() => fleet.dirStatus?.devices ?? [], [fleet.dirStatus?.devices]);
  const blocking = useBlockDevices(fleet, dirDevices);

  const { computers, sessions } = useMemo(
    () => groupFleetDevices(dirDevices, hosts, devicesMeta, fleet.knownNames, locale),
    [dirDevices, hosts, devicesMeta, fleet.knownNames, locale],
  );
  const tetHosts = useMemo(() => hosts.filter((h) => h.services.includes("tet")), [hosts]);
  const lockedByReview = Boolean(roles.proposal);

  // Legacy first-time role review state
  const [reviewHome, setReviewHome] = useState<string | null>(null);
  const [reviewAgents, setReviewAgents] = useState<ReadonlySet<string> | null>(null);
  const effectiveReviewHome = reviewHome ?? roles.proposal?.home ?? null;
  const effectiveReviewAgents = reviewAgents ?? new Set(roles.proposal?.agents ?? []);

  const unknownApprovedHost = dirDevices.some(
    (d) =>
      d.operator &&
      !d.pending &&
      !d.blocked &&
      !d.services?.includes("browser") &&
      !fleet.knownNames.has(d.id),
  );

  const sortedSessions = useMemo(
    () =>
      [...sessions].sort(
        (a, b) =>
          Number(b.id === fleet.selfId) - Number(a.id === fleet.selfId) ||
          (b.lastUsed ?? 0) - (a.lastUsed ?? 0),
      ),
    [sessions, fleet.selfId],
  );
  const latestSessionTs = sortedSessions.reduce((max, s) => Math.max(max, s.lastUsed ?? 0), 0);
  const sessionPreviewNames = (() => {
    const names = sortedSessions
      .slice(0, 2)
      .map((s) => sessionDisplayName(s, fleet.unlocked, fleet.selfId, devicesMeta, m));
    const extra = sortedSessions.length - 2;
    return extra > 0 ? `${names.join(", ")} +${extra}` : names.join(", ");
  })();

  const [phoneNotice, setPhoneNotice] = useState<string | null>(null);
  const allEvents =
    fleet.dirStatus?.fleetEvents?.filter(
      (ev) => ev.kind === "device-added" || ev.kind === "passphrase-changed",
    ) ?? [];
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const dismissedEvents = AsyncResult.isSuccess(preferences)
    ? (preferences.value.dismissedFleetEvents ?? [])
    : null;
  // Once a new device is blocked, there is nothing left to do about it.
  const fleetEvents = dismissedEvents
    ? allEvents.filter(
        ({ id, deviceId }) =>
          !dismissedEvents.includes(id) && !dirDevices.some((d) => d.id === deviceId && d.blocked),
      )
    : [];
  const dismissEvent = (dismissed: number) =>
    void savePreferences({
      // Keep only what Connect still lists.
      dismissedFleetEvents: allEvents
        .map(({ id }) => id)
        .filter((id) => id === dismissed || dismissedEvents?.includes(id)),
    });
  const canAddComputer = fleet.unlocked && fleet.supported && !fleet.offline && !lockedByReview;

  return (
    <SettingsScreen
      title={gt`Fleet`}
      actions={
        canAddComputer
          ? [
              {
                accessibilityLabel: gt`Add computer`,
                icon: "plus",
                onPress: () =>
                  navigation.dispatch(StackActions.push("SettingsFleet", { page: "add" })),
              },
            ]
          : undefined
      }
      refresh={{
        accessibilityLabel: gt`Refresh`,
        onPress: fleet.reload,
      }}
    >
      {auth.prompt ? (
        <FleetConfirmation
          title={auth.prompt.title}
          target={auth.prompt.target}
          description={auth.prompt.description}
          confirmLabel={auth.prompt.confirmLabel}
          onCancel={auth.dismissPrompt}
          onSuccess={auth.handlePromptSuccess}
        />
      ) : null}
      {blocking.sheet}
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-4 pb-12"
        refreshControl={<RefreshControl refreshing={fleet.refreshing} onRefresh={fleet.reload} />}
      >
        {fleet.offline ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground-muted">
            {gt`You’re offline. Edits are disabled; you can still lock this phone.`}
          </AppText>
        ) : null}
        {!fleet.offline && fleet.dirStatus && !fleet.supported ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground-muted">
            {gt`Update Connect to manage Fleet here.`}
          </AppText>
        ) : null}
        {auth.notice ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground">
            {auth.notice}
          </AppText>
        ) : null}
        {auth.notice ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground">
            {auth.notice}
          </AppText>
        ) : null}
        {auth.drift ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {auth.drift}
          </AppText>
        ) : null}

        {phoneNotice ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground">
            {phoneNotice}
          </AppText>
        ) : null}
        <FleetRecoverySection
          dismissed={
            AsyncResult.isSuccess(preferences)
              ? preferences.value.dismissedFleetReplacement
              : undefined
          }
          onDismiss={(at) => void savePreferences({ dismissedFleetReplacement: at })}
          status={fleet.offline ? null : fleet.dirStatus}
          locked={!fleet.unlocked}
          reload={fleet.reload}
          onNotice={setPhoneNotice}
        />
        {fleetEvents.map((ev) => {
          const addedName =
            (ev.deviceId && devicesMeta[ev.deviceId]?.name) ||
            ev.deviceId?.slice(0, 12) ||
            gt`New device`;
          const actorName = ev.actorId && devicesMeta[ev.actorId]?.name;
          const addedDev = ev.deviceId ? dirDevices.find((d) => d.id === ev.deviceId) : undefined;
          return (
            <SettingsSection
              key={ev.id}
              title={
                ev.kind === "device-added"
                  ? gt`New device in your Fleet`
                  : gt`Fleet passphrase was changed`
              }
            >
              <View className="px-4 py-3">
                <AppText className="text-foreground">
                  {ev.kind === "device-added"
                    ? `${addedName}, ${formatRelativeDay(ev.at, locale, m)}`
                    : actorName
                      ? `${actorName}, ${formatRelativeDay(ev.at, locale, m)}`
                      : formatRelativeDay(ev.at, locale, m)}
                </AppText>
              </View>
              {ev.kind === "device-added" && addedDev && !addedDev.blocked ? (
                <ListActionRow
                  icon="shield"
                  label={gt`Block`}
                  tone="danger"
                  onPress={() => blocking.block(addedName, [addedDev])}
                />
              ) : null}
              <ListActionRow
                label={ev.kind === "device-added" ? gt`It’s me` : gt`OK`}
                onPress={() => dismissEvent(ev.id)}
              />
            </SettingsSection>
          );
        })}
        <FleetPhoneKeySection
          key={fleet.selfId}
          offline={fleet.offline}
          announced={dirDevices.find(({ id }) => id === fleet.selfId)?.phoneKey}
          onNotice={setPhoneNotice}
        />

        {blocking.offline ? (
          <SettingsSection>
            <ListActionRow
              icon="shield"
              label={gt`Block a lost device`}
              tone="danger"
              onPress={blocking.choose}
            />
          </SettingsSection>
        ) : null}
        <PendingBlocks knownNames={fleet.knownNames} />

        {!fleet.unlocked && fleet.supported && !fleet.offline ? (
          <SettingsSection
            footer={
              phraseNeeds.length > 0
                ? gt`Your computers offer something new. Enter your Fleet passphrase once to use it here.`
                : unknownApprovedHost
                  ? gt`A new computer is available. Unlock Fleet to use it here.`
                  : gt`Unlock Fleet to manage computers, roles and sessions.`
            }
          >
            <ListActionRow icon="shield" label={gt`Unlock Fleet`} onPress={auth.openUnlock} />
          </SettingsSection>
        ) : null}

        {fleet.unlocked && roles.proposal && !fleet.offline ? (
          <SettingsSection
            title={gt`Confirm computer roles`}
            footer={gt`Choose which computer is your Tet home and where Tet may run agents.`}
          >
            {tetHosts.map((host) => (
              <ListRow
                key={`home-${host.id}`}
                label={host.name}
                description={gt`Tet home`}
                selected={effectiveReviewHome === host.id}
                onPress={() => setReviewHome(host.id)}
              />
            ))}
            {hosts
              .filter((host) => host.services.includes("tools"))
              .map((host) => (
                <SettingsSwitchRow
                  key={`agents-${host.id}`}
                  label={host.name}
                  subtitle={gt`Tet may run agents here`}
                  value={effectiveReviewAgents.has(host.id)}
                  onValueChange={(enabled) => {
                    const next = new Set(effectiveReviewAgents);
                    if (enabled) next.add(host.id);
                    else next.delete(host.id);
                    setReviewAgents(next);
                  }}
                />
              ))}
            <ListActionRow
              label={gt`Save roles`}
              loading={auth.busyKey === "save-roles"}
              onPress={() =>
                void auth.runAuthorized(
                  gt`Confirm computer roles`,
                  async () => {
                    await session.saveFleetRoles({
                      home: effectiveReviewHome,
                      agents: [...effectiveReviewAgents],
                      reviewed: hosts.map((h) => h.id),
                    });
                    setReviewHome(null);
                    setReviewAgents(null);
                  },
                  { key: "save-roles" },
                )
              }
            />
          </SettingsSection>
        ) : null}

        {fleet.unlocked &&
        roles.reviewPeers &&
        roles.reviewPeers.length > 0 &&
        !roles.proposal &&
        !fleet.offline ? (
          <SettingsSection
            title={gt`Link your computers?`}
            footer={gt`Agents on linked computers can start work and read threads on each other (${{
              names: roles.reviewPeers
                .map((id) => hosts.find((h) => h.id === id)?.name ?? id.slice(0, 12))
                .join(", "),
            }}).`}
          >
            <ListActionRow
              label={gt`Link computers`}
              loading={auth.busyKey === "link-peers"}
              onPress={() =>
                void auth.runAuthorized(
                  gt`Link computers`,
                  async () => {
                    await session.saveFleetRoles({
                      reviewPeers: roles.reviewPeers,
                      enabled: true,
                    });
                  },
                  { key: "link-peers" },
                )
              }
            />
            <ListActionRow
              label={gt`Keep separate`}
              loading={auth.busyKey === "keep-separate"}
              onPress={() =>
                void auth.runAuthorized(
                  gt`Keep computers separate`,
                  async () => {
                    await session.saveFleetRoles({
                      reviewPeers: roles.reviewPeers,
                      enabled: false,
                    });
                  },
                  { key: "keep-separate" },
                )
              }
            />
          </SettingsSection>
        ) : null}

        {fleet.unlocked && roles.error && !fleet.offline ? (
          <SettingsSection footer={gt`Some Fleet routes couldn’t be updated.`}>
            <ListActionRow
              label={gt`Try again`}
              loading={auth.busyKey === "reconcile-roles"}
              onPress={() =>
                void auth.runAuthorized(
                  gt`Retry Fleet sync`,
                  async () => {
                    await session.reconcileFleetRoles();
                  },
                  { key: "reconcile-roles" },
                )
              }
            />
          </SettingsSection>
        ) : null}

        {fleet.dirStatus && !fleet.unlocked && computers.length === 0 ? null : (
          <SettingsSection title={gt`Computers`}>
            {fleet.loading && !fleet.dirStatus ? (
              <View className="items-center py-6">
                <AppActivityIndicator />
              </View>
            ) : !fleet.dirStatus ? (
              <View className="px-4 py-4">
                <AppText className="text-sm text-foreground-muted">
                  {gt`Can’t reach Connect. We’ll keep trying.`}
                </AppText>
              </View>
            ) : computers.length === 0 ? (
              <View className="px-4 py-4">
                <AppText className="text-sm text-foreground-muted">{gt`No computers in Fleet.`}</AppText>
              </View>
            ) : (
              computers.map((computer) => {
                const reading =
                  fleet.unlocked && computer.online
                    ? computer.hosts.map((d) => fleet.readings.get(d.id)).find(Boolean)
                    : undefined;
                const loadText = formatHostLoadText(reading, fleet.now, locale, m, false);
                const rolesLine = fleet.unlocked
                  ? roleSummary(computer, hosts, locale, m)
                  : undefined;
                const stateText = computerStateLabel(computer, m);
                const canBlock = !computer.devices.every((d) => d.id === fleet.selfId || d.blocked);
                return (
                  <ListRow
                    key={computer.key}
                    icon={computer.services.has("browser") ? "globe" : "desktopcomputer"}
                    label={computer.name}
                    description={rolesLine || undefined}
                    detail={stateText}
                    meta={
                      loadText ? (
                        <AppText
                          textRole="footnote"
                          className="text-foreground-muted"
                          style={{ fontVariant: ["tabular-nums"] }}
                        >
                          {loadText}
                        </AppText>
                      ) : !fleet.unlocked && canBlock ? (
                        <View className="mt-1 items-start">
                          <Button
                            size="compact"
                            tone="text"
                            label={gt`Block…`}
                            accessibilityLabel={gt`Block ${{ name: computer.name }}`}
                            onPress={() =>
                              blocking.block(
                                computer.name,
                                computer.devices.filter((d) => d.id !== fleet.selfId),
                              )
                            }
                          />
                        </View>
                      ) : undefined
                    }
                    onPress={() =>
                      navigation.dispatch(
                        StackActions.push("SettingsFleetComputer", { computerId: computer.key }),
                      )
                    }
                  />
                );
              })
            )}
            {canAddComputer ? (
              <ListActionRow
                icon="plus"
                label={gt`Add computer`}
                onPress={() =>
                  navigation.dispatch(StackActions.push("SettingsFleet", { page: "add" }))
                }
              />
            ) : null}
          </SettingsSection>
        )}

        {sortedSessions.length > 0 ? (
          <SettingsSection title={gt`Sessions`}>
            <ListRow
              icon="iphone"
              label={formatSessionCountHeader(sortedSessions.length, latestSessionTs, locale, m)}
              description={sessionPreviewNames}
              onPress={() =>
                navigation.dispatch(StackActions.push("SettingsFleet", { page: "sessions" }))
              }
            />
          </SettingsSection>
        ) : null}

        {fleet.unlocked ? (
          <SettingsSection title={gt`Getting back in`}>
            <View className="gap-1 px-4 py-3">
              <AppText className="font-t3-medium text-foreground">{gt`Passphrase`}</AppText>
              <AppText className="text-sm text-foreground-muted">
                {gt`You’ll need it to open Fleet on a new device. We can’t recover it.`}
              </AppText>
            </View>
            {fleet.dirStatus?.newFleet === 1 && (
              <>
                <View className="gap-1 px-4 py-3">
                  <AppText className="font-t3-medium text-foreground">{gt`Without either`}</AppText>
                  <AppText className="text-sm text-foreground-muted">{gt`You start a new Fleet. Conversations stay on your computers.`}</AppText>
                </View>
                {computers.filter((c) => c.services.has("host") && !c.blocked).length === 1 && (
                  <View className="gap-1 px-4 py-3">
                    <AppText className="font-t3-medium text-foreground">{gt`You have one computer with agents`}</AppText>
                    <AppText className="text-sm text-foreground-muted">{gt`If you lose it, your conversations and files are gone. Back it up.`}</AppText>
                  </View>
                )}
              </>
            )}
          </SettingsSection>
        ) : null}

        {fleet.unlocked && unlistedHosts.length > 0 ? (
          <SettingsSection title={gt`Missing from Connect`}>
            {unlistedHosts.map((host) => (
              <ListActionRow
                key={host.id}
                label={gt`${{ name: host.name }} · Missing from Connect`}
                description={gt`Fleet still has this computer’s saved ID. Removing it won’t affect other computers.`}
                detail={fleet.offline ? undefined : gt`Remove`}
                tone="danger"
                disabled={fleet.offline}
                loading={auth.busyKey === `remove-unlisted-${host.id}`}
                onPress={() => {
                  if (fleet.offline) return;
                  void Dialog.confirm({
                    title: gt`Remove ${{ name: host.name }}?`,
                    message: gt`If this computer returns, you’ll need to pair it again.`,
                    confirmText: gt`Remove`,
                    destructive: true,
                    onConfirm: () =>
                      void auth.runAuthorized(
                        `${host.name} · ${gt`Remove`}`,
                        async () => {
                          await session.removeFleetDevice(host.id);
                        },
                        { key: `remove-unlisted-${host.id}` },
                      ),
                  });
                }}
              />
            ))}
          </SettingsSection>
        ) : null}

        {fleet.unlocked && tetHosts.length > 0 ? (
          <SettingsSection title={gt`Contacts with other people’s Tets`}>
            <ListRow
              icon="person.2"
              label={gt`Contacts with other people’s Tets`}
              onPress={() =>
                navigation.dispatch(StackActions.push("SettingsFleet", { page: "contacts" }))
              }
            />
          </SettingsSection>
        ) : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function FleetSessionsPage() {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const leaveOnRevoke = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
  }, [navigation]);

  const fleet = useFleetData(leaveOnRevoke);
  const auth = useAuthorizedFleetAction(m, fleet.reload);

  const hosts = useMemo(() => fleet.fleetView?.hosts ?? [], [fleet.fleetView?.hosts]);
  const devicesMeta = useMemo(() => fleet.fleetView?.devices ?? {}, [fleet.fleetView?.devices]);
  const dirDevices = useMemo(() => fleet.dirStatus?.devices ?? [], [fleet.dirStatus?.devices]);
  const blocking = useBlockDevices(fleet, dirDevices);
  const lockedByReview = Boolean(fleet.fleetView?.roles.proposal);
  const hasRemoteBrowser = hosts.some((h) => h.services.includes("browser"));

  const sortedSessions = useMemo(() => {
    const { sessions } = groupFleetDevices(
      dirDevices,
      hosts,
      devicesMeta,
      fleet.knownNames,
      locale,
    );
    return [...sessions].sort(
      (a, b) =>
        Number(b.id === fleet.selfId) - Number(a.id === fleet.selfId) ||
        (b.lastUsed ?? 0) - (a.lastUsed ?? 0),
    );
  }, [dirDevices, hosts, devicesMeta, fleet.knownNames, fleet.selfId, locale]);

  const nameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sortedSessions) {
      const name = sessionDisplayName(s, fleet.unlocked, fleet.selfId, devicesMeta, m);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  }, [sortedSessions, fleet.unlocked, fleet.selfId, devicesMeta, m]);

  const otherSessions = sortedSessions.filter((s) => s.id !== fleet.selfId);

  const confirmLockPhone = () => {
    void Dialog.confirm({
      title: gt`Lock this phone?`,
      message: gt`This removes its saved Fleet access, even offline. To use it again, sign in and enter your passphrase. Direct connections are kept.`,
      confirmText: gt`Lock this phone`,
      destructive: true,
      onConfirm: () => {
        void session.signOut().then(() => {
          if (navigation.canGoBack()) navigation.goBack();
        });
      },
    });
  };

  return (
    <SettingsScreen
      title={gt`Sessions`}
      refresh={{ accessibilityLabel: gt`Refresh`, onPress: fleet.reload }}
    >
      {auth.prompt ? (
        <FleetConfirmation
          title={auth.prompt.title}
          target={auth.prompt.target}
          description={auth.prompt.description}
          confirmLabel={auth.prompt.confirmLabel}
          onCancel={auth.dismissPrompt}
          onSuccess={auth.handlePromptSuccess}
        />
      ) : null}
      {blocking.sheet}
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-4 pb-12"
        refreshControl={<RefreshControl refreshing={fleet.refreshing} onRefresh={fleet.reload} />}
      >
        {fleet.offline ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground-muted">
            {gt`You’re offline. Edits are disabled; you can still lock this phone.`}
          </AppText>
        ) : null}
        {auth.notice ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground">
            {auth.notice}
          </AppText>
        ) : null}
        {auth.notice ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground">
            {auth.notice}
          </AppText>
        ) : null}
        {auth.drift ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {auth.drift}
          </AppText>
        ) : null}

        {sortedSessions.map((entry) => {
          const isCurrent = entry.id === fleet.selfId;
          const name = sessionDisplayName(entry, fleet.unlocked, fleet.selfId, devicesMeta, m);
          const duplicate = (nameCounts.get(name) ?? 0) > 1;
          const day = formatRelativeDay(entry.lastUsed, locale, m);
          const time =
            duplicate && entry.lastUsed
              ? new Date(entry.lastUsed).toLocaleTimeString(locale, {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : null;
          const when = time
            ? gt`Last used ${{ when: day }} · ${{ time }}`
            : gt`Last used ${{ when: day }}`;
          const headerTitle = isCurrent ? `${name} · ${gt`This phone`}` : name;

          return (
            <SettingsSection key={entry.id} title={headerTitle} footer={when}>
              {isCurrent ? (
                <ListActionRow
                  icon="shield"
                  label={gt`Lock · ${{ name }}`}
                  onPress={confirmLockPhone}
                />
              ) : fleet.unlocked && !fleet.offline && !lockedByReview ? (
                <>
                  {hasRemoteBrowser && fleet.dirStatus?.browserSessions === 1 ? (
                    <SettingsSwitchRow
                      label={gt`Remote browser`}
                      value={devicesMeta[entry.id]?.browserAccess === true}
                      disabled={auth.busyKey === `browser-${entry.id}`}
                      onValueChange={(enabled) =>
                        void auth.runAuthorized(
                          `${name} · ${gt`Remote browser`} → ${enabled ? gt`On` : gt`Off`}`,
                          async () => {
                            await session.saveBrowserAccess({ peer: entry.id, enabled });
                          },
                          { key: `browser-${entry.id}` },
                        )
                      }
                    />
                  ) : null}
                  <ListActionRow
                    label={gt`Log out · ${{ name }}`}
                    tone="danger"
                    loading={auth.busyKey === `logout-${entry.id}`}
                    onPress={() =>
                      void auth.runAuthorized(
                        `${name} · ${gt`Log out`}`,
                        async () => {
                          await session.removeComputer(entry.id);
                        },
                        { key: `logout-${entry.id}` },
                      )
                    }
                  />
                </>
              ) : !entry.blocked ? (
                <ListActionRow
                  label={gt`Block…`}
                  tone="danger"
                  onPress={() => blocking.block(name, [entry])}
                />
              ) : null}
            </SettingsSection>
          );
        })}

        <SettingsSection footer={gt`Sessions expire after 30 days of inactivity.`}>
          {fleet.unlocked && !fleet.offline && !lockedByReview && otherSessions.length > 0 ? (
            <ListActionRow
              label={gt`Log out all others`}
              tone="danger"
              loading={auth.busyKey === "logout-all"}
              onPress={() => {
                void Dialog.confirm({
                  title: gt`Log out all other sessions?`,
                  message: gt`Installed computers stay connected.`,
                  confirmText: gt`Log out all others`,
                  destructive: true,
                  onConfirm: () =>
                    void auth.runAuthorized(
                      gt`Log out all other sessions`,
                      async () => {
                        let failed = 0;
                        for (const other of otherSessions) {
                          try {
                            await session.removeComputer(other.id);
                          } catch {
                            failed++;
                          }
                        }
                        if (failed > 0) {
                          auth.setNotice(formatFailedLogoutCount(failed, m));
                        }
                      },
                      { key: "logout-all" },
                    ),
                });
              }}
            />
          ) : null}
        </SettingsSection>
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function FleetContactsPage() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const leaveOnRevoke = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
  }, [navigation]);

  const fleet = useFleetData(leaveOnRevoke);
  const auth = useAuthorizedFleetAction(m, fleet.reload);
  const [state, setState] = useState<{
    readonly status: "idle" | "loading" | "loaded" | "error";
    readonly items: ReadonlyArray<FleetPersonContact>;
  }>({ status: "idle", items: [] });

  const loadContacts = () => {
    setState({ status: "loading", items: [] });
    void auth
      .runAuthorized(
        gt`Show contacts`,
        async () => {
          const items = await session.personContacts();
          setState({ status: "loaded", items });
        },
        { key: "load-contacts", rethrow: true },
      )
      .then(
        (ok) => {
          if (!ok) {
            setState((prev) => (prev.status === "loading" ? { status: "idle", items: [] } : prev));
          }
        },
        () => {
          setState({ status: "error", items: [] });
        },
      );
  };

  return (
    <SettingsScreen title={gt`Contacts`}>
      {auth.prompt ? (
        <FleetConfirmation
          title={auth.prompt.title}
          target={auth.prompt.target}
          description={auth.prompt.description}
          confirmLabel={auth.prompt.confirmLabel}
          onCancel={() => {
            auth.dismissPrompt();
            setState((prev) => (prev.status === "loading" ? { status: "idle", items: [] } : prev));
          }}
          onSuccess={auth.handlePromptSuccess}
        />
      ) : null}
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-4 pb-12"
      >
        {auth.notice ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground">
            {auth.notice}
          </AppText>
        ) : null}
        {auth.notice ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground">
            {auth.notice}
          </AppText>
        ) : null}
        {auth.drift ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {auth.drift}
          </AppText>
        ) : null}

        {state.status === "idle" ? (
          <SettingsSection>
            <ListActionRow
              label={gt`Show contacts`}
              disabled={fleet.offline}
              onPress={loadContacts}
            />
          </SettingsSection>
        ) : state.status === "loading" ? (
          <View className="items-center gap-3 py-6">
            <AppActivityIndicator />
            <AppText className="text-sm text-foreground-muted">{gt`Loading contacts…`}</AppText>
          </View>
        ) : state.status === "error" ? (
          <SettingsSection footer={gt`Couldn’t load contacts.`}>
            <ListActionRow label={gt`Try again`} onPress={loadContacts} />
          </SettingsSection>
        ) : state.items.length === 0 ? (
          <AppText className="text-sm text-foreground-muted">{gt`No contacts`}</AppText>
        ) : (
          state.items.map((contact) => {
            const name = contact.name || contact.id.slice(0, 12);
            return (
              <SettingsSection
                key={contact.id}
                title={name}
                footer={
                  contact.mutual ? gt`Connected` : gt`Waiting for the other person’s approval`
                }
              >
                <ListActionRow
                  label={gt`Withdraw`}
                  tone="danger"
                  disabled={fleet.offline}
                  loading={auth.busyKey === `withdraw-${contact.id}`}
                  onPress={() => {
                    void Dialog.confirm({
                      title: gt`Withdraw the contact with ${{ name }}?`,
                      message: gt`Your Tets won’t be able to ask each other anything. Answers already received stay. Connecting again needs new approval from both of you.`,
                      confirmText: gt`Withdraw`,
                      destructive: true,
                      onConfirm: () =>
                        void auth.runAuthorized(
                          `${name} · ${gt`Withdraw contact`}`,
                          async () => {
                            await session.withdrawPerson(contact.id);
                            const updated = await session.personContacts();
                            setState({ status: "loaded", items: updated });
                          },
                          { key: `withdraw-${contact.id}` },
                        ),
                    });
                  }}
                />
              </SettingsSection>
            );
          })
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function FleetAddComputerPage({ initialKind }: { readonly initialKind?: "host" | "browser" }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const leaveOnRevoke = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
  }, [navigation]);

  const fleet = useFleetData(leaveOnRevoke);
  const auth = useAuthorizedFleetAction(m, fleet.reload);

  const [kind, setKind] = useState<"host" | "browser" | null>(initialKind ?? null);
  const [stage, setStage] = useState<1 | 2 | 3>(1);
  const [hostId, setHostId] = useState("");
  const [showOptions, setShowOptions] = useState(false);
  const [inspected, setInspected] = useState<FleetInspectHostResult | null>(null);
  const [name, setName] = useState("");
  const [agentsEnabled, setAgentsEnabled] = useState(true);
  const [peerEnabled, setPeerEnabled] = useState(true);
  const [browserEnabled, setBrowserEnabled] = useState(true);
  const [excludedPeers, setExcludedPeers] = useState<ReadonlySet<string>>(() => new Set());
  const [wizardError, setWizardError] = useState<string | null>(null);

  const hosts = useMemo(() => fleet.fleetView?.hosts ?? [], [fleet.fleetView?.hosts]);
  const hasRemoteBrowser = hosts.some((h) => h.services.includes("browser"));
  const executorHosts = useMemo(() => hosts.filter((h) => h.services.includes("host")), [hosts]);
  const isBrowser = kind === "browser";
  const origin = session.getConnectOrigin() ?? "";
  const installCommand = `curl -fsSL https://nostreka.com/install-ai.sh | sh -s -- setup${isBrowser ? " --role browser" : ""} --origin ${origin}`;
  const pairCommand = `${isBrowser ? "nostreka-ai-browser" : "nostreka-ai"} pair --origin ${origin}`;

  const title =
    kind === null
      ? gt`Add computer`
      : stage === 1
        ? gt`1 of 3 · Get the Host ID`
        : stage === 2
          ? gt`2 of 3 · Check computer`
          : gt`3 of 3 · Confirm on the other computer`;

  const checkComputer = () => {
    const trimmed = hostId.trim();
    setHostId(trimmed);
    if (!VALID_CONNECT_ID.test(trimmed)) {
      setWizardError(gt`Paste the full 43-character Host ID from the terminal.`);
      return;
    }
    if (hosts.some((h) => h.id === trimmed)) {
      setWizardError(gt`This computer is already in Fleet.`);
      return;
    }
    setWizardError(null);
    void auth.runAuthorized(
      gt`Check computer`,
      async () => {
        const info = await session.inspectFleetHost(trimmed);
        if (!info) {
          setWizardError(
            gt`No matching request. Check the full Host ID and sign-in on the other computer.`,
          );
          return;
        }
        if (hosts.some((h) => h.id === info.id)) {
          setWizardError(gt`This computer is already in Fleet.`);
          return;
        }
        setInspected(info);
        setAgentsEnabled(info.services.includes("tools"));
        setPeerEnabled(info.services.includes("host"));
        setBrowserEnabled(true);
        setStage(2);
      },
      { key: "inspect-host" },
    );
  };

  const addComputer = () => {
    if (!inspected) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setWizardError(gt`Enter a private name.`);
      return;
    }
    setWizardError(null);
    void auth.runAuthorized(
      `${trimmedName} · ${gt`Add computer`}`,
      async () => {
        const isFirstBrowser = inspected.services.includes("browser") && !hasRemoteBrowser;
        await session.addFleetHost({
          id: inspected.id,
          name: trimmedName,
          services: inspected.services,
          agents: inspected.services.includes("tools") ? agentsEnabled : false,
          peer:
            inspected.services.includes("host") && fleet.dirStatus?.peer === 1 ? peerEnabled : true,
          browser: inspected.services.includes("host") ? browserEnabled : true,
          ...(isFirstBrowser ? { exclude: [...excludedPeers] } : {}),
        });
        setStage(3);
        try {
          await session.reconcileFleetRoles();
        } catch {
          setWizardError(gt`Some Fleet routes couldn’t be updated.`);
        }
      },
      {
        key: "add-host",
        onError: (error: unknown) => {
          const status = errorStatus(error);
          if (status === 410) {
            setWizardError(gt`Pairing expired. Run the command again.`);
            setStage(1);
            return;
          }
          if (status === 409) {
            setWizardError(gt`This computer now offers different services. Check them again.`);
            setStage(1);
            return;
          }
          setWizardError(gt`Couldn’t add this computer. Check your connection and try again.`);
        },
      },
    );
  };

  const ownerId = fleet.dirStatus?.devices?.find((d) => d.manager)?.id ?? fleet.selfId ?? "";
  const matchedNew = fleet.dirStatus?.devices?.find((d) => d.id === inspected?.id);
  const newConnected = Boolean(matchedNew && !matchedNew.pending && matchedNew.online);

  return (
    <SettingsScreen
      title={title}
      refresh={stage === 3 ? { accessibilityLabel: gt`Refresh`, onPress: fleet.reload } : undefined}
    >
      {auth.prompt ? (
        <FleetConfirmation
          title={auth.prompt.title}
          target={auth.prompt.target}
          description={auth.prompt.description}
          confirmLabel={auth.prompt.confirmLabel}
          onCancel={auth.dismissPrompt}
          onSuccess={auth.handlePromptSuccess}
        />
      ) : null}
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-4 pb-12"
      >
        {auth.notice ? (
          <AppText accessibilityRole="alert" className="text-sm text-foreground">
            {auth.notice}
          </AppText>
        ) : null}
        {auth.drift ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {auth.drift}
          </AppText>
        ) : null}
        {wizardError ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {wizardError}
          </AppText>
        ) : null}

        {kind === null ? (
          <SettingsSection>
            <ListRow
              icon="desktopcomputer"
              label={gt`Computer`}
              description={gt`Run agents, Tet or Space files`}
              onPress={() => {
                setKind("host");
                setStage(1);
                setWizardError(null);
              }}
            />
            <ListRow
              icon="globe"
              label={gt`Remote browser`}
              description={gt`Requires Linux x86-64`}
              onPress={() => {
                setKind("browser");
                setStage(1);
                setWizardError(null);
              }}
            />
          </SettingsSection>
        ) : stage === 1 ? (
          <>
            <SettingsSection
              title={gt`Install command`}
              footer={
                isBrowser
                  ? gt`It needs Linux x86-64 and should stay on. A computer that already runs Nostreka AI works too and keeps its threads and settings.`
                  : undefined
              }
            >
              <View className="px-4 py-3">
                <AppText selectable className="font-mono text-sm text-foreground">
                  {installCommand}
                </AppText>
              </View>
              <ListActionRow
                icon="square.on.square"
                label={gt`Copy command`}
                onPress={() => void copyTextWithHaptic(installCommand)}
              />
              <ListActionRow
                icon="square.and.arrow.up"
                label={gt`Share`}
                onPress={() => void Share.share({ message: installCommand }).catch(() => {})}
              />
            </SettingsSection>

            <SettingsSection>
              <ListActionRow
                label={gt`Options and existing installations`}
                description={
                  showOptions
                    ? gt`If it is already installed there, run “${{ command: pairCommand }}” in its terminal to get a new Host ID.`
                    : undefined
                }
                onPress={() => setShowOptions((open) => !open)}
              />
            </SettingsSection>

            <SettingsSection>
              <Field
                label={gt`Host ID`}
                value={hostId}
                placeholder={gt`43-character Host ID`}
                onChangeText={setHostId}
                onSubmitEditing={checkComputer}
              />
              <ListActionRow
                label={gt`Check computer`}
                disabled={!hostId.trim() || fleet.offline}
                loading={auth.busyKey === "inspect-host"}
                onPress={checkComputer}
              />
            </SettingsSection>
          </>
        ) : stage === 2 && inspected ? (
          <>
            <SettingsSection
              title={gt`Computer details`}
              footer={gt`Your other computers get access right away. On other web and phone sessions, unlock Fleet to reach it.`}
            >
              <View className="gap-1 px-4 py-3">
                <AppText textRole="footnote" className="text-foreground-muted">
                  {gt`Host ID`}
                </AppText>
                <AppText selectable className="font-mono text-xs text-foreground">
                  {inspected.id}
                </AppText>
              </View>
              <View className="gap-1 px-4 py-3">
                <AppText textRole="footnote" className="text-foreground-muted">
                  {gt`Services`}
                </AppText>
                <AppText className="text-sm text-foreground">
                  {formatServicesList(inspected.services, m)}
                </AppText>
              </View>
              <Field
                label={gt`Private name`}
                value={name}
                maxLength={60}
                placeholder={gt`Private name`}
                onChangeText={setName}
              />
              {inspected.services.includes("tools") ? (
                <SettingsSwitchRow
                  label={gt`Tet may run agents here`}
                  value={agentsEnabled}
                  onValueChange={setAgentsEnabled}
                />
              ) : null}
              {inspected.services.includes("host") && fleet.dirStatus?.peer === 1 ? (
                <SettingsSwitchRow
                  label={gt`Link to my other computers`}
                  subtitle={gt`Agents on linked computers can start work and read threads on each other.`}
                  value={peerEnabled}
                  onValueChange={setPeerEnabled}
                />
              ) : null}
              {inspected.services.includes("host") && hasRemoteBrowser ? (
                <SettingsSwitchRow
                  label={gt`Agents can use the remote browser`}
                  value={browserEnabled}
                  onValueChange={setBrowserEnabled}
                />
              ) : null}
            </SettingsSection>

            {inspected.services.includes("browser") &&
            !hasRemoteBrowser &&
            executorHosts.length > 0 ? (
              <SettingsSection title={gt`Computers allowed to use this browser`}>
                {executorHosts.map((host) => (
                  <SettingsSwitchRow
                    key={host.id}
                    label={host.name}
                    value={!excludedPeers.has(host.id)}
                    onValueChange={(allowed) => {
                      const next = new Set(excludedPeers);
                      if (allowed) next.delete(host.id);
                      else next.add(host.id);
                      setExcludedPeers(next);
                    }}
                  />
                ))}
              </SettingsSection>
            ) : null}

            <SettingsSection>
              <ListActionRow
                label={gt`Add computer`}
                disabled={!name.trim() || fleet.offline}
                loading={auth.busyKey === "add-host"}
                onPress={addComputer}
              />
            </SettingsSection>
          </>
        ) : (
          <>
            <SettingsSection
              title={gt`Owner ID`}
              footer={gt`Paste this Owner ID into the terminal and confirm there. Keep your passphrase here.`}
            >
              <View className="px-4 py-3">
                <AppText selectable className="font-mono text-xs text-foreground">
                  {ownerId}
                </AppText>
              </View>
              <ListActionRow
                icon="square.on.square"
                label={gt`Copy Owner ID`}
                disabled={!ownerId}
                onPress={() => void copyTextWithHaptic(ownerId)}
              />
              <ListActionRow
                icon="square.and.arrow.up"
                label={gt`Share`}
                disabled={!ownerId}
                onPress={() => void Share.share({ message: ownerId }).catch(() => {})}
              />
            </SettingsSection>

            <SettingsSection footer={newConnected ? gt`Connected` : gt`Waiting for the computer…`}>
              <ListActionRow
                label={gt`Done`}
                onPress={() => {
                  fleet.reload();
                  navigation.goBack();
                }}
              />
            </SettingsSection>
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
