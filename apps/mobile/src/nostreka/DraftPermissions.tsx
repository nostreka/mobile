import type { ModelSelection, RuntimeMode, ServerConfig } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Text, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import {
  RUNTIME_MODE_CHOICES,
  runtimeModeChoicesForSupportedModes,
  withManagedRuntimeModeLimits,
} from "../features/threads/thread-settings-options";
import { useLandscapeColors } from "./Landscape";
import { pickerStyle } from "./pickerStyle";

/** What the agent of a new thread may do, shown and chosen before its first message. */
export function DraftPermissions(props: {
  readonly mode: RuntimeMode;
  readonly model: ModelSelection | null;
  readonly config: ServerConfig | null;
  readonly disabled: boolean;
  readonly onChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const { mode, config } = props;
  const current = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === mode);
  if (!current) return null;
  const provider = config?.providers.find(
    ({ instanceId }) => instanceId === props.model?.instanceId,
  );
  const choices = withManagedRuntimeModeLimits(
    runtimeModeChoicesForSupportedModes(provider?.supportedRuntimeModes),
    [config?.managedPolicy],
    m,
  );
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${gt`Permissions`} · ${m(current.label)}`}
      title={gt`Permissions`}
      actions={choices.map((choice) => ({
        id: choice.mode,
        title: m(choice.label),
        subtitle: choice.disabledReason ?? m(choice.description),
        state: choice.mode === mode ? "on" : "off",
        attributes: { disabled: props.disabled || choice.disabledReason !== undefined },
      }))}
      onPressAction={({ nativeEvent }) => {
        const picked = choices.find((choice) => choice.mode === nativeEvent.event);
        if (picked && !props.disabled) props.onChange(picked.mode);
      }}
    >
      <View style={[pickerStyle, { backgroundColor: colors.quiet, borderColor: colors.rim }]}>
        <SymbolView name="exclamationmark.shield" size={17} tintColor={colors.muted} />
        <Text
          numberOfLines={1}
          style={{ color: colors.text, fontSize: 13.5, fontWeight: "500", flexShrink: 1 }}
        >
          {m(current.label)}
        </Text>
        <SymbolView name="chevron.down" size={13} tintColor={colors.muted} />
      </View>
    </Menu>
  );
}
