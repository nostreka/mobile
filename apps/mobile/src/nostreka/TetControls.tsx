import { AccessibilityInfo, Pressable, StyleSheet, Text } from "react-native";
import { useLandscapeColors } from "./Landscape";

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
    minWidth: 44,
    minHeight: 44,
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
