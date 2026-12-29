import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type {
  ConnectDeviceEntry,
  OfflineFleet,
} from "../../nostreka/connect/NostrekaConnect.d.mts";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { useCanBlockWithoutConnect } from "../../nostreka/useConnectSession";
import { FleetPassphraseConfirmation } from "./FleetConfirmation";
import { SettingsSection } from "./components/SettingsSection";
import {
  deviceTypeLabel,
  groupFleetDevices,
  offlineFleetDevices,
  openBlockDevicesFlow,
} from "./fleetShared";

interface BlockTarget {
  readonly name: string;
  readonly devices: ReadonlyArray<ConnectDeviceEntry>;
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** Blocks on the account page, or with the saved Fleet while Connect is out of reach. */
export function useBlockDevices(
  fleet: { readonly offline: boolean; readonly reload: () => void },
  allDevices: ReadonlyArray<ConnectDeviceEntry>,
) {
  const m = useMessages();
  const offline = useCanBlockWithoutConnect() && fleet.offline;
  const [preselected, setPreselected] = useState<ReadonlyArray<string> | null>(null);
  return {
    offline,
    choose: () => setPreselected([]),
    block: (label: string, devices: ReadonlyArray<ConnectDeviceEntry>) => {
      if (offline) setPreselected(devices.map((device) => device.id));
      else openBlockDevicesFlow(label, devices, allDevices, m, fleet.reload);
    },
    sheet: preselected ? (
      <OfflineBlockSheet preselected={preselected} onClose={() => setPreselected(null)} />
    ) : null,
  };
}

function OfflineBlockSheet({
  preselected,
  onClose,
}: {
  readonly preselected: ReadonlyArray<string>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const [fleet, setFleet] = useState<OfflineFleet | null>(null);
  const [target, setTarget] = useState<BlockTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const choices = useMemo((): ReadonlyArray<BlockTarget> => {
    if (!fleet) return [];
    const { computers, sessions } = groupFleetDevices(
      offlineFleetDevices(fleet),
      fleet.hosts,
      fleet.devices,
      NO_NAMES,
      locale,
    );
    return [...computers, ...sessions.map((device) => ({ name: device.name, devices: [device] }))];
  }, [fleet, locale]);

  const unlock = async (passphrase: string) => {
    const opened = await session.openOfflineFleet(passphrase);
    const devices = offlineFleetDevices(opened).filter(({ id }) => preselected.includes(id));
    setFleet(opened);
    if (devices[0]) setTarget({ name: devices[0].name, devices });
    return { changed: false, added: [] };
  };

  const block = async () => {
    if (!fleet || !target) return;
    setBusy(true);
    setFailed(false);
    try {
      await session.blockWithoutConnect(fleet, target.devices);
      onClose();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  const title = target ? gt`Block ${{ name: target.name }}?` : gt`Block a lost device`;
  return (
    <Modal visible presentationStyle="pageSheet" onRequestClose={onClose}>
      <View className="flex-1 bg-sheet">
        <SafeAreaView style={{ flex: 1 }}>
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-4 px-5 pt-6 pb-8"
          >
            <AppText
              accessibilityRole="header"
              textRole="headline"
              className="text-center font-t3-semibold"
            >
              {title}
            </AppText>
            {!fleet ? (
              <>
                <AppText className="text-center text-sm text-foreground-muted">
                  {gt`Connect is out of reach. Your passphrase opens the copy of Fleet saved on this phone.`}
                </AppText>
                <FleetPassphraseConfirmation
                  confirmLabel={gt`Continue`}
                  description={title}
                  unlock={unlock}
                  onCancel={onClose}
                />
              </>
            ) : target ? (
              <>
                <AppText selectable className="text-center text-xs text-foreground-muted">
                  {target.devices
                    .map((device) => `${deviceTypeLabel(device, m)}: ${device.id}`)
                    .join("\n")}
                </AppText>
                <AppText className="text-center text-sm text-foreground-muted">
                  {gt`Computers connected directly to this phone end its access now. Others learn about the block when Connect is back.`}
                </AppText>
                <AppText className="text-center text-sm text-foreground-muted">
                  {gt`You can’t undo a block. Downloaded files stay on the device.`}
                </AppText>
                <SettingsSection
                  footer={
                    failed ? gt`Couldn’t save the block on this phone. Try again.` : undefined
                  }
                >
                  <ListActionRow
                    icon="shield"
                    label={gt`Block`}
                    tone="danger"
                    loading={busy}
                    onPress={() => void block()}
                  />
                  <ListActionRow
                    label={gt`Choose another device`}
                    disabled={busy}
                    onPress={() => setTarget(null)}
                  />
                  <ListActionRow label={gt`Cancel`} disabled={busy} onPress={onClose} />
                </SettingsSection>
              </>
            ) : (
              <>
                <SettingsSection>
                  {choices.map((choice) => (
                    <ListRow
                      key={choice.devices[0]!.id}
                      label={choice.name}
                      description={[
                        ...choice.devices.map((device) => deviceTypeLabel(device, m)),
                        // A block can't be undone, so devices with the same name need their IDs.
                        ...(choices.some((other) => other !== choice && other.name === choice.name)
                          ? [choice.devices[0]!.id.slice(0, 12)]
                          : []),
                      ].join(" · ")}
                      onPress={() => setTarget(choice)}
                    />
                  ))}
                </SettingsSection>
                <SettingsSection>
                  <ListActionRow label={gt`Cancel`} onPress={onClose} />
                </SettingsSection>
              </>
            )}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

/** Which computers saved each block, until Connect takes it over. */
export function PendingBlocks({
  knownNames,
}: {
  readonly knownNames: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const saved = useSyncExternalStore(
    session.ownerBlocks.subscribe,
    session.ownerBlocks.getSnapshot,
  );
  const blocks = session.pendingBlocks(saved);
  if (blocks.length === 0) return null;
  const blocked = new Set(blocks.map(({ block }) => block.target));
  return (
    <SettingsSection
      title={gt`Blocked without Connect`}
      footer={gt`This phone sends the block to Connect as soon as it’s back.`}
    >
      {blocks.map(({ block, name, confirmed }) => {
        const names = confirmed.map((id) => knownNames.get(id) ?? id.slice(0, 12)).join(", ");
        const waiting = [...knownNames]
          .filter(([id]) => !confirmed.includes(id) && !blocked.has(id))
          .map(([, host]) => host)
          .join(", ");
        return (
          <View key={block.target} className="gap-1 px-4 py-3">
            <AppText className="font-t3-medium text-foreground">{name}</AppText>
            {names ? (
              <AppText className="text-sm text-foreground-muted">
                {gt`Confirmed by: ${{ names }}`}
              </AppText>
            ) : null}
            {waiting ? (
              <AppText className="text-sm text-foreground-muted">
                {gt`Not confirmed yet: ${{ names: waiting }}`}
              </AppText>
            ) : null}
          </View>
        );
      })}
    </SettingsSection>
  );
}
