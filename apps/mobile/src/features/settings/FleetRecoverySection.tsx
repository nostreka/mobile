import * as WebBrowser from "expo-web-browser";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { ConnectStatusResponse } from "../../nostreka/connect/NostrekaConnect.d.mts";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { SettingsSection } from "./components/SettingsSection";
import { FleetRecovery, type RecoveryEntry } from "./FleetRecovery";

export function FleetRecoverySection({
  status,
  locked,
  reload,
  onNotice,
  dismissed,
  onDismiss,
}: {
  readonly status: ConnectStatusResponse | null;
  readonly locked: boolean;
  readonly reload: () => void;
  readonly dismissed: number | undefined;
  readonly onDismiss: (at: number) => void;
  readonly onNotice: (message: string) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [sheet, setSheet] = useState<{
    entry: RecoveryEntry;
    status: ConnectStatusResponse;
    origin: string;
  }>();
  const origin = session.getConnectOrigin();
  const open = (entry: RecoveryEntry) => {
    if (status && origin) setSheet({ entry, status, origin });
  };
  const close = () => {
    setSheet(undefined);
    reload();
  };
  const replacement = status?.replacement;
  return (
    <>
      {sheet && (
        <Modal visible presentationStyle="pageSheet" onRequestClose={close}>
          <View className="flex-1 bg-sheet">
            <SafeAreaView style={{ flex: 1 }}>
              <ScrollView
                automaticallyAdjustKeyboardInsets
                keyboardShouldPersistTaps="handled"
                contentContainerClassName="gap-5 px-5 pt-6 pb-8"
              >
                <FleetRecovery {...sheet} onClose={close} onDone={close} />
              </ScrollView>
            </SafeAreaView>
          </View>
        </Modal>
      )}
      {replacement && replacement.at !== dismissed && (
        <SettingsSection
          title={
            replacement.restored
              ? gt`Old Fleet restored.`
              : gt`A new Fleet was started on your account`
          }
        >
          <AppText className="text-sm text-foreground-muted px-4 py-3">
            {new Date(replacement.at).toLocaleString(locale)}
          </AppText>
          <ListActionRow label={gt`It wasn’t me`} onPress={() => open("notme")} />
          <ListActionRow label={gt`OK`} onPress={() => onDismiss(replacement.at)} />
        </SettingsSection>
      )}
      {status?.newFleet === 1 && !replacement && (
        <SettingsSection title={status.oldFleets?.length ? gt`New Fleet` : undefined}>
          <ListRow
            label={gt`Move your computers`}
            detail={
              status.oldFleets?.length
                ? gt({ context: "Fleet recovery action" })`Finish`
                : undefined
            }
            onPress={() => open("moves")}
          />
        </SettingsSection>
      )}
      {status?.oldFleets?.map((old) => (
        <SettingsSection title={gt`Old Fleet`} key={old.id}>
          <ListRow
            label={gt`Restore`}
            description={gt`Can be restored until ${{ until: new Date(old.until).toLocaleDateString(locale, { day: "numeric", month: "long" }) }}`}
            onPress={() => open(old)}
          />
        </SettingsSection>
      ))}
      {origin && locked && status?.newFleet === 1 && (
        <SettingsSection>
          <ListActionRow
            icon="shield"
            label={gt`Block a lost device`}
            onPress={() =>
              void WebBrowser.openBrowserAsync(origin + "/login").then(reload, () =>
                onNotice(gt`Could not open the sign-in page.`),
              )
            }
          />
        </SettingsSection>
      )}
    </>
  );
}
