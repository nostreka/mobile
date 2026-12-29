import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useMemo, useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type {
  ConnectDeviceEntry,
  FleetHostPin,
} from "../../nostreka/connect/NostrekaConnect.d.mts";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { useConnectSession } from "../../nostreka/useConnectSession";
import { ComputerAddons } from "./ComputerAddons";
import { FleetConfirmation } from "./ComputerSettingsRouteScreen";
import { useBlockDevices } from "./FleetOfflineBlock";
import { Field } from "./computerSettings";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  computerStateLabel,
  deviceTypeLabel,
  findComputerGroup,
  formatHostLoadText,
  groupFleetDevices,
  roleSummary,
  useAuthorizedFleetAction,
  useFleetData,
} from "./fleetShared";

export function SettingsFleetComputerRouteScreen({
  route,
}: StaticScreenProps<{ readonly computerId: string }>) {
  const { computerId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();

  const leaveScreen = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
  }, [navigation]);

  const fleet = useFleetData(leaveScreen);
  const auth = useAuthorizedFleetAction(m, fleet.reload, leaveScreen);

  const hosts = useMemo(() => fleet.fleetView?.hosts ?? [], [fleet.fleetView?.hosts]);
  const devicesMeta = useMemo(() => fleet.fleetView?.devices ?? {}, [fleet.fleetView?.devices]);
  const dirDevices = useMemo(() => fleet.dirStatus?.devices ?? [], [fleet.dirStatus?.devices]);
  const blocking = useBlockDevices(fleet, dirDevices);
  const dirRoutes = useMemo(() => fleet.dirStatus?.routes ?? [], [fleet.dirStatus?.routes]);
  const lockedByReview = Boolean(fleet.fleetView?.roles.proposal);

  const { computers } = useMemo(
    () => groupFleetDevices(dirDevices, hosts, devicesMeta, fleet.knownNames, locale),
    [dirDevices, hosts, devicesMeta, fleet.knownNames, locale],
  );
  const computer = useMemo(() => findComputerGroup(computers, computerId), [computers, computerId]);

  const [draftName, setDraftName] = useState<string | null>(null);
  const [draftAddress, setDraftAddress] = useState<string | null>(null);
  const [savingDirect, setSavingDirect] = useState(false);
  const [techExpanded, setTechExpanded] = useState(false);
  const [homePickerOpen, setHomePickerOpen] = useState(false);
  const [partialRemoveFailed, setPartialRemoveFailed] = useState(false);
  const { authorizedHosts } = useConnectSession();

  const tetHosts = useMemo(() => hosts.filter((h) => h.services.includes("tet")), [hosts]);
  const currentHome = useMemo(() => tetHosts.find((h) => h.roles?.home === true), [tetHosts]);
  const hasRemoteBrowser = hosts.some((h) => h.services.includes("browser"));
  const primaryBrowser = hosts.find(
    (h) => h.services.includes("browser") && h.placement === "open",
  );

  const title = computer?.name ?? gt`Computer`;

  if (fleet.loading && !fleet.dirStatus) {
    return (
      <SettingsScreen title={title}>
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator />
        </View>
      </SettingsScreen>
    );
  }

  if (!fleet.dirStatus) {
    return (
      <SettingsScreen title={title}>
        <ScreenScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-4 px-5 pt-4 pb-12"
        >
          <AppText className="text-sm text-foreground-muted">
            {gt`You’re offline. Edits are disabled; you can still lock this phone.`}
          </AppText>
        </ScreenScrollView>
      </SettingsScreen>
    );
  }

  if (!computer) {
    return (
      <SettingsScreen title={title}>
        <ScreenScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-4 px-5 pt-4 pb-12"
        >
          <AppText className="text-sm text-foreground-muted">
            {gt`This computer is no longer in Fleet.`}
          </AppText>
        </ScreenScrollView>
      </SettingsScreen>
    );
  }

  // One remote browser serves every computer, so the offer ends with the first one.
  const offersRemoteTabs =
    !hasRemoteBrowser &&
    fleet.supported &&
    !computer.household &&
    !computer.blocked &&
    computer.pins.some((pin) => pin.services.includes("host"));
  const effectiveName = draftName ?? computer.name;
  const reading =
    fleet.unlocked && computer.online
      ? computer.hosts.map((d) => fleet.readings.get(d.id)).find(Boolean)
      : undefined;
  const loadText = formatHostLoadText(reading, fleet.now, locale, m, true);
  const stateText = computerStateLabel(computer, m);
  const rolesLine = fleet.unlocked ? roleSummary(computer, hosts, locale, m) : null;
  const waitingConfirmation = computer.someBlocked
    ? dirDevices.filter((d) => d.operator && !d.blocked && !d.online).map((d) => d.name)
    : [];
  const manageableHost = computer.hosts.find(
    (d) =>
      !fleet.dirStatus?.contactOnly?.includes(d.id) &&
      d.services?.some((s) => s === "host" || s === "tet"),
  );
  const canEdit = fleet.unlocked && !lockedByReview && !fleet.offline;
  const canBlockComputer = !computer.devices.every((d) => d.id === fleet.selfId || d.blocked);

  const primaryHostId = computer.hosts[0]?.id ?? null;
  const directConfig = primaryHostId ? session.getDirectHostConfig(primaryHostId) : null;
  const activeHostPath = primaryHostId
    ? (authorizedHosts.find((h) => h.hostId === primaryHostId)?.path ?? null)
    : null;
  const directPathLabel =
    activeHostPath === "lan"
      ? gt({ context: "connection route to a computer" })`LAN`
      : activeHostPath === "tailnet"
        ? gt({ context: "connection route to a computer" })`Tailnet`
        : activeHostPath === "direct"
          ? gt({ context: "connection route to a computer" })`Direct`
          : activeHostPath === "relay"
            ? gt({ context: "connection route to a computer" })`Relay`
            : null;
  const effectiveAddress = draftAddress ?? directConfig?.custom ?? "";
  const saveDirectAddress = () => {
    if (!primaryHostId) return;
    setSavingDirect(true);
    void session
      .setDirectHostCustomAddress(primaryHostId, effectiveAddress)
      .then((ok) => {
        if (!ok) {
          Dialog.alert(gt`Enter an address as host:port, for example 192.168.1.10:4242.`);
        } else {
          setDraftAddress(null);
        }
      })
      .finally(() => setSavingDirect(false));
  };

  const kindForDevice = (d: ConnectDeviceEntry) =>
    devicesMeta[d.id]?.kind ??
    (d.operator ? (d.services?.includes("browser") ? "remote-browser" : "host") : "browser");

  const saveRename = () => {
    const next = effectiveName.trim();
    if (!next || next === computer.name) return;
    void auth.runAuthorized(
      `${computer.name} · ${gt`Rename`} → ${next}`,
      async () => {
        for (const d of computer.devices) {
          await session.setFleetDevice(d.id, {
            ...devicesMeta[d.id],
            kind: kindForDevice(d),
            name: next,
          });
        }
        setDraftName(null);
      },
      { key: "rename" },
    );
  };

  const confirmChangeTetHome = (selectedId: string) => {
    setHomePickerOpen(false);
    if (selectedId === currentHome?.id) return;
    const nextName = tetHosts.find((h) => h.id === selectedId)?.name ?? selectedId;
    const oldName = currentHome?.name ?? "";
    void Dialog.confirm({
      title: gt`Move Tet home to ${{ next: nextName }}?`,
      message: gt`New conversations with Tet will use ${{ next: nextName }}. Conversations, memory and reminders on ${{ old: oldName }} stay there and aren’t copied.`,
      confirmText: gt`Change Tet home`,
      onConfirm: () =>
        void auth.runAuthorized(
          `${nextName} · ${gt`Tet home`}`,
          async () => {
            await session.saveFleetRoles({ home: selectedId });
          },
          { key: "tet-home" },
        ),
    });
  };

  const runOrderedRemoval = (devices: ReadonlyArray<ConnectDeviceEntry>, targetLabel: string) => {
    setPartialRemoveFailed(false);
    void auth
      .runAuthorized(
        targetLabel,
        async () => {
          for (const d of devices) {
            await session.removeComputer(d.id);
          }
          if (devices.length === computer.devices.length && navigation.canGoBack()) {
            navigation.goBack();
          }
        },
        { key: "remove-computer", rethrow: true },
      )
      .catch(() => {
        setPartialRemoveFailed(true);
        fleet.reload();
      });
  };

  const deviceRouteSummary = (deviceId: string) => {
    const matched = dirRoutes.filter((r) => r.host === deviceId || r.device === deviceId);
    const activeCount = matched.filter((r) => !r.pending).length;
    const pendingCount = matched.filter((r) => Boolean(r.pending)).length;
    if (pendingCount > 0) {
      return gt`Routes: ${{ active: activeCount }} · Pending withdrawals: ${{ pending: pendingCount }}`;
    }
    if (activeCount > 0) {
      return gt`Routes: ${{ active: activeCount }}`;
    }
    return null;
  };

  return (
    <SettingsScreen
      title={title}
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
      {homePickerOpen ? (
        <TetHomePickerModal
          tetHosts={tetHosts}
          currentHomeId={currentHome?.id ?? null}
          dirDevices={dirDevices}
          onCancel={() => setHomePickerOpen(false)}
          onSelect={confirmChangeTetHome}
        />
      ) : null}
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-4 pb-12"
        refreshControl={<RefreshControl refreshing={fleet.refreshing} onRefresh={fleet.reload} />}
      >
        {stateText || rolesLine || loadText ? (
          <View className="gap-1">
            {stateText ? (
              <AppText className="text-sm font-t3-medium text-foreground">{stateText}</AppText>
            ) : null}
            {rolesLine ? (
              <AppText className="text-sm text-foreground-muted">{rolesLine}</AppText>
            ) : null}
            {loadText ? (
              <AppText
                className="text-xs text-foreground-muted"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {loadText}
              </AppText>
            ) : null}
          </View>
        ) : null}

        {computer.someBlocked ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {waitingConfirmation.length > 0
              ? gt`Blocked in Connect. Waiting for confirmation from: ${{ names: waitingConfirmation.join(", ") }}.`
              : gt`Blocked in Connect.`}
          </AppText>
        ) : null}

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
        {auth.drift ? (
          <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
            {auth.drift}
          </AppText>
        ) : null}

        {!fleet.unlocked && fleet.supported && !fleet.offline ? (
          <SettingsSection>
            <ListActionRow icon="shield" label={gt`Unlock Fleet`} onPress={auth.openUnlock} />
          </SettingsSection>
        ) : null}

        {primaryHostId && directConfig ? (
          <SettingsSection title={gt`Direct connection`}>
            {directPathLabel ? (
              <View className="flex-row items-center justify-between px-4 py-3">
                <AppText className="text-sm text-foreground">{gt`Current path`}</AppText>
                <AppText className="text-sm text-foreground-muted">{directPathLabel}</AppText>
              </View>
            ) : null}
            <SettingsSwitchRow
              label={gt`Direct over LAN and tailnet`}
              subtitle={gt`Connect straight to this computer on your local network or tailnet, even when Connect is down.`}
              value={directConfig.enabled}
              disabled={savingDirect}
              onValueChange={(next) => {
                setSavingDirect(true);
                void session
                  .setDirectHostEnabled(primaryHostId, next)
                  .finally(() => setSavingDirect(false));
              }}
            />
            {directConfig.enabled ? (
              <>
                <Field
                  label={gt`Custom address (optional)`}
                  value={effectiveAddress}
                  placeholder="192.168.1.10:4242"
                  maxLength={255}
                  onChangeText={setDraftAddress}
                  onSubmitEditing={saveDirectAddress}
                />
                <ListActionRow
                  label={gt`Save address`}
                  disabled={effectiveAddress.trim() === directConfig.custom || savingDirect}
                  loading={savingDirect}
                  onPress={saveDirectAddress}
                />
              </>
            ) : null}
          </SettingsSection>
        ) : null}

        {canEdit ? (
          <>
            {/* 1. Rename */}
            <SettingsSection title={gt`Name`}>
              <Field
                label={gt`Computer name`}
                value={effectiveName}
                maxLength={60}
                onChangeText={setDraftName}
                onSubmitEditing={saveRename}
              />
              <ListActionRow
                label={gt`Save`}
                disabled={!effectiveName.trim() || effectiveName.trim() === computer.name}
                loading={auth.busyKey === "rename"}
                onPress={saveRename}
              />
            </SettingsSection>

            {/* 2. Role switches */}
            <SettingsSection title={gt`Roles and access`}>
              {computer.pins.map((pin) => (
                <View key={pin.id}>
                  {pin.services.includes("tools") ? (
                    <SettingsSwitchRow
                      label={gt`Tet may run agents here`}
                      value={pin.roles?.agents === true}
                      disabled={auth.busyKey === `agents-${pin.id}`}
                      onValueChange={(next) => {
                        const apply = () =>
                          void auth.runAuthorized(
                            `${computer.name} · ${gt`Tet may run agents here`} → ${next ? gt`On` : gt`Off`}`,
                            async () => {
                              await session.saveFleetRoles({ host: pin.id, enabled: next });
                            },
                            { key: `agents-${pin.id}` },
                          );
                        if (!next) {
                          void Dialog.confirm({
                            title: gt`Stop Tet from running agents on ${{ name: computer.name }}?`,
                            message: gt`You can still start agents yourself.`,
                            confirmText: gt`Turn off`,
                            onConfirm: apply,
                          });
                        } else {
                          apply();
                        }
                      }}
                    />
                  ) : null}

                  {pin.services.includes("host") && fleet.dirStatus?.peer === 1 ? (
                    <SettingsSwitchRow
                      label={gt`Link to my other computers`}
                      subtitle={gt`Agents on linked computers can start work and read threads on each other.`}
                      value={pin.roles?.peer === true}
                      disabled={auth.busyKey === `peer-${pin.id}`}
                      onValueChange={(next) =>
                        void auth.runAuthorized(
                          `${computer.name} · ${gt`Link to my other computers`} → ${next ? gt`On` : gt`Off`}`,
                          async () => {
                            await session.saveFleetRoles({ peer: pin.id, enabled: next });
                          },
                          { key: `peer-${pin.id}` },
                        )
                      }
                    />
                  ) : null}

                  {pin.services.includes("host") && hasRemoteBrowser ? (
                    <SettingsSwitchRow
                      label={gt`Agents can use the remote browser`}
                      value={devicesMeta[pin.id]?.browserAccess !== false}
                      disabled={auth.busyKey === `browser-access-${pin.id}`}
                      onValueChange={(next) =>
                        void auth.runAuthorized(
                          `${computer.name} · ${gt`Agents can use the remote browser`} → ${next ? gt`On` : gt`Off`}`,
                          async () => {
                            await session.saveBrowserAccess({ peer: pin.id, enabled: next });
                          },
                          { key: `browser-access-${pin.id}` },
                        )
                      }
                    />
                  ) : null}

                  {pin.services.includes("browser") ? (
                    <SettingsSwitchRow
                      label={
                        primaryBrowser?.id === pin.id
                          ? gt`Default for new tabs`
                          : gt`Use for new tabs`
                      }
                      subtitle={gt`Open tabs stay where they are.`}
                      value={primaryBrowser?.id === pin.id}
                      disabled={
                        primaryBrowser?.id === pin.id ||
                        auth.busyKey === `primary-browser-${pin.id}`
                      }
                      onValueChange={(next) => {
                        if (!next) return;
                        void auth.runAuthorized(
                          `${computer.name} · ${gt`Use for new tabs`}`,
                          async () => {
                            await session.saveBrowserAccess({ primary: pin.id });
                          },
                          { key: `primary-browser-${pin.id}` },
                        );
                      }}
                    />
                  ) : null}

                  {pin.services.includes("tet") ? (
                    tetHosts.length <= 1 ? (
                      <View className="px-4 py-3">
                        <AppText className="text-sm text-foreground-muted">{gt`Tet home`}</AppText>
                      </View>
                    ) : (
                      <ListRow
                        label={gt`Tet home: ${{ name: currentHome?.name ?? gt`Not set` }}`}
                        detail={gt`Change…`}
                        onPress={() => setHomePickerOpen(true)}
                      />
                    )
                  ) : null}
                </View>
              ))}

              {offersRemoteTabs && computer.system === "macOS" ? (
                <View className="px-4 py-3">
                  <AppText className="text-sm text-foreground-muted">
                    {gt`Remote tabs can’t run on a Mac. To use a Linux computer, choose Add computer → Remote browser.`}
                  </AppText>
                </View>
              ) : offersRemoteTabs ? (
                <ListRow
                  icon="globe"
                  label={gt`Set up remote tabs`}
                  description={
                    computer.online
                      ? gt`Requires Linux x86-64`
                      : gt`This computer is offline. Turn it on before you set them up.`
                  }
                  onPress={() =>
                    navigation.dispatch(StackActions.push("SettingsFleet", { page: "add-browser" }))
                  }
                />
              ) : null}

              <SettingsSwitchRow
                label={gt`Shared with household`}
                value={computer.household}
                disabled={auth.busyKey === "household"}
                onValueChange={(next) =>
                  void auth.runAuthorized(
                    `${computer.name} · ${gt`Shared with household`} → ${next ? gt`On` : gt`Off`}`,
                    async () => {
                      for (const d of computer.devices) {
                        await session.setFleetDevice(d.id, {
                          ...devicesMeta[d.id],
                          kind: kindForDevice(d),
                          name: computer.name,
                          household: next,
                        });
                      }
                    },
                    { key: "household" },
                  )
                }
              />
            </SettingsSection>

            {computer.hosts.map((host, index) => (
              <ComputerAddons
                key={host.id}
                hostId={host.id}
                installation={
                  computer.hosts.length > 1
                    ? (devicesMeta[host.id]?.name ??
                      (host.name && host.name !== host.id.slice(0, 12)
                        ? host.name
                        : computer.pins.find((pin) => pin.id === host.id)?.name) ??
                      gt`Installation ${{ index: index + 1 }}`)
                    : undefined
                }
              />
            ))}

            {/* 3. Providers, usage and storage */}
            {manageableHost ? (
              <SettingsSection>
                <ListRow
                  icon="slider.horizontal.3"
                  label={gt`Providers, usage and storage`}
                  onPress={() =>
                    navigation.dispatch(
                      StackActions.push("SettingsComputer", { hostId: manageableHost.id }),
                    )
                  }
                />
              </SettingsSection>
            ) : null}
          </>
        ) : null}

        {/* 4. Technical details */}
        <SettingsSection>
          <ListActionRow
            label={gt`Technical details`}
            detail={techExpanded ? gt`Hide` : gt`Show`}
            onPress={() => setTechExpanded((open) => !open)}
          />
          {techExpanded
            ? computer.devices.map((device) => {
                const statusText = device.blocked
                  ? gt`Blocked`
                  : device.online
                    ? gt`Online`
                    : gt`Offline`;
                const routesLine = deviceRouteSummary(device.id);
                return (
                  <View key={device.id} className="gap-2 px-4 py-3">
                    <AppText className="text-sm font-t3-medium text-foreground">
                      {deviceTypeLabel(device, m)} · {statusText}
                    </AppText>
                    <AppText selectable className="font-mono text-xs text-foreground-muted">
                      {device.id}
                    </AppText>
                    {routesLine ? (
                      <AppText className="text-xs text-foreground-muted">{routesLine}</AppText>
                    ) : null}
                    {device.id !== fleet.selfId && !device.blocked ? (
                      <ListActionRow
                        label={gt`Block only this device`}
                        tone="danger"
                        onPress={() =>
                          blocking.block(device.name || device.id.slice(0, 12), [device])
                        }
                      />
                    ) : null}
                    {canEdit && device.id !== fleet.selfId && !device.sidebar ? (
                      <ListActionRow
                        label={gt`Remove device`}
                        tone="danger"
                        loading={auth.busyKey === `remove-device-${device.id}`}
                        onPress={() => {
                          void Dialog.confirm({
                            title: gt`Remove ${{ type: deviceTypeLabel(device, m) }}?`,
                            message: device.id,
                            confirmText: gt`Remove`,
                            destructive: true,
                            onConfirm: () =>
                              void auth.runAuthorized(
                                `${computer.name} · ${gt`Remove device`}`,
                                async () => {
                                  await session.removeComputer(device.id);
                                },
                                { key: `remove-device-${device.id}` },
                              ),
                          });
                        }}
                      />
                    ) : null}
                  </View>
                );
              })
            : null}
        </SettingsSection>

        {/* 5. Danger actions */}
        <SettingsSection
          footer={
            canEdit && computer.hasSidebar && computer.browserOnly
              ? gt`This browser syncs tabs. Remove it in Nostreka on a computer, or block it here if you lost it.`
              : partialRemoveFailed
                ? gt`Couldn’t remove every device. Try again.`
                : undefined
          }
        >
          {canBlockComputer ? (
            <ListActionRow
              icon="shield"
              label={gt`Block lost computer`}
              tone="danger"
              onPress={() =>
                blocking.block(
                  computer.name,
                  computer.devices.filter((d) => d.id !== fleet.selfId),
                )
              }
            />
          ) : null}

          {canEdit && computer.hasSidebar && computer.hosts.length > 0 ? (
            <ListActionRow
              icon="trash"
              label={partialRemoveFailed ? gt`Try again` : gt`Remove its services`}
              tone="danger"
              loading={auth.busyKey === "remove-computer"}
              onPress={() => {
                void Dialog.confirm({
                  title: gt`Remove services on ${{ name: computer.name }}?`,
                  message: gt`Removes now: Threads and agents, Space files. Stays: Nostreka browser. It syncs tabs, and only Nostreka on a computer can change their key. If you lost this computer, block it.`,
                  confirmText: gt`Remove its services`,
                  destructive: true,
                  onConfirm: () =>
                    runOrderedRemoval(
                      computer.hosts,
                      `${computer.name} · ${gt`Remove its services`}`,
                    ),
                });
              }}
            />
          ) : canEdit &&
            !computer.hasSidebar &&
            !computer.devices.some((d) => d.id === fleet.selfId) ? (
            <ListActionRow
              icon="trash"
              label={partialRemoveFailed ? gt`Try again` : gt`Remove computer`}
              tone="danger"
              loading={auth.busyKey === "remove-computer"}
              onPress={() => {
                void Dialog.confirm({
                  title: gt`Remove ${{ name: computer.name }}?`,
                  message: gt`Remove ${{ name: computer.name }} and all its devices, including any operators they approved? Downloaded data stays on the computer.`,
                  confirmText: gt`Remove computer`,
                  destructive: true,
                  onConfirm: () =>
                    runOrderedRemoval(
                      [...computer.hosts, ...computer.browsers],
                      `${computer.name} · ${gt`Remove computer`}`,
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

function TetHomePickerModal({
  tetHosts,
  currentHomeId,
  dirDevices,
  onCancel,
  onSelect,
}: {
  readonly tetHosts: ReadonlyArray<FleetHostPin>;
  readonly currentHomeId: string | null;
  readonly dirDevices: ReadonlyArray<ConnectDeviceEntry>;
  readonly onCancel: () => void;
  readonly onSelect: (hostId: string) => void;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState<string | null>(currentHomeId);
  return (
    <Modal visible presentationStyle="pageSheet" onRequestClose={onCancel}>
      <View className="flex-1 bg-sheet">
        <SafeAreaView style={{ flex: 1 }}>
          <ScrollView contentContainerClassName="gap-4 px-5 pt-6 pb-8">
            <AppText
              accessibilityRole="header"
              textRole="headline"
              className="text-center font-t3-semibold"
            >
              {gt`Change Tet home`}
            </AppText>
            <SettingsSection>
              {tetHosts.map((host) => {
                const device = dirDevices.find((d) => d.id === host.id);
                const isOnline = device?.online !== false;
                return (
                  <ListRow
                    key={host.id}
                    label={host.name}
                    detail={isOnline ? gt`Online` : gt`Offline`}
                    selected={picked === host.id}
                    disabled={!isOnline}
                    onPress={() => setPicked(host.id)}
                  />
                );
              })}
            </SettingsSection>
            <SettingsSection>
              <ListActionRow
                label={gt`Continue`}
                disabled={!picked || picked === currentHomeId}
                onPress={() => {
                  if (picked) onSelect(picked);
                }}
              />
              <ListActionRow label={gt`Cancel`} onPress={onCancel} />
            </SettingsSection>
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
