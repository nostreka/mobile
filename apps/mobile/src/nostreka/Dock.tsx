import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLandscapeColors } from "./Landscape";

/** The bar under the thread list. */
export function Dock({ children }: { children: ReactNode }) {
  const colors = useLandscapeColors();
  const { bottom } = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.dock,
        {
          backgroundColor: colors.quiet,
          experimental_backgroundImage: colors.night
            ? "linear-gradient(150deg, #2c3c62, #1c294b)"
            : undefined,
          boxShadow: colors.night ? "0 7px 23px #060e274d" : "0 4px 16px #2c436e18",
          marginBottom: Math.max(bottom, 8),
          borderColor: colors.night ? "#ffffff24" : "#dfe5f3",
        },
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 11,
    marginTop: 3,
    padding: 6,
    borderRadius: 32,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
