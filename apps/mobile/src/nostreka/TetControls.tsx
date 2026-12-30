import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { useLandscapeColors } from "./Landscape";

export const targetSize = Platform.OS === "android" ? 48 : 44;

export function Action({
  label,
  accessibilityLabel,
  onPress,
  disabled,
  destructive,
}: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      style={styles.action}
    >
      <Text
        style={{
          color: disabled ? colors.muted : destructive ? colors.danger : colors.accent,
          fontWeight: "600",
          opacity: disabled ? 0.6 : 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function DockIcon({
  icon,
  label,
  onPress,
}: {
  icon: AppSymbolName;
  label: string;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.action}
    >
      <SymbolView name={icon} size={18} tintColor={colors.text} />
    </Pressable>
  );
}

export function SearchBox({
  label,
  query,
  onChange,
}: {
  label: string;
  query: string;
  onChange: (query: string) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { fontScale } = useWindowDimensions();
  return (
    <View
      style={{
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 14,
        borderRadius: 23,
        borderWidth: 1,
        borderColor: colors.rim,
        backgroundColor: colors.quiet,
      }}
    >
      <SymbolView name="magnifyingglass" size={16} tintColor={colors.muted} />
      <TextInput
        accessibilityLabel={label}
        placeholder={fontScale > 1.5 ? gt({ context: "search field placeholder" })`Search` : label}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        value={query}
        onChangeText={onChange}
        style={{
          flex: 1,
          minHeight: targetSize,
          paddingVertical: 8,
          fontSize: 16,
          color: colors.text,
        }}
      />
      {query ? (
        <DockIcon icon="xmark.circle.fill" label={gt`Clear search`} onPress={() => onChange("")} />
      ) : null}
    </View>
  );
}

/** A row that shows and hides what is under it. */
export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const colors = useLandscapeColors();
  const [expanded, setExpanded] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}
      >
        <Text style={{ color: colors.accent, fontWeight: "600", flexShrink: 1 }}>{label}</Text>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={12}
          tintColor={colors.accent}
        />
      </Pressable>
      {expanded ? children : null}
    </View>
  );
}

export function focusNotificationHeading(heading: React.ComponentRef<typeof Text> | null) {
  if (!heading) return;
  const frame = requestAnimationFrame(() =>
    AccessibilityInfo.sendAccessibilityEvent(heading, "focus"),
  );
  return () => cancelAnimationFrame(frame);
}

export const styles = StyleSheet.create({
  message: { gap: 5, marginBottom: 10 },
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  buttons: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  action: {
    minWidth: targetSize,
    minHeight: targetSize,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  input: {
    minHeight: 46,
    maxHeight: 124,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    borderRadius: 20,
  },
  card: { padding: 14, marginHorizontal: 12, borderRadius: 18, gap: 8 },
});
