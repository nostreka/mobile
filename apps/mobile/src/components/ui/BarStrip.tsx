import { HeaderHeightContext } from "@react-navigation/elements";
import { use, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { NativeColumnLayoutMetricsContext } from "../../native/native-layout-metrics";
import { useContentTopInset } from "./useBarInset";

/**
 * Keeps `strip` between the AppBar and the content. The strip makes room for the iOS bar, so the
 * content below it must not do that a second time.
 */
export function BarStrip(props: { readonly strip: ReactNode; readonly children: ReactNode }) {
  const top = useContentTopInset();
  const insets = useSafeAreaInsets();
  const metrics = use(NativeColumnLayoutMetricsContext);
  if (!props.strip) return props.children;
  const content = <View className="flex-1">{props.children}</View>;
  return (
    <View className="flex-1" style={{ paddingTop: top }}>
      {props.strip}
      {Platform.OS === "ios" ? (
        <HeaderHeightContext value={0}>
          <NativeColumnLayoutMetricsContext
            value={metrics && { ...metrics, safeArea: { ...metrics.safeArea, top: 0 } }}
          >
            <SafeAreaInsetsContext value={{ ...insets, top: 0 }}>{content}</SafeAreaInsetsContext>
          </NativeColumnLayoutMetricsContext>
        </HeaderHeightContext>
      ) : (
        content
      )}
    </View>
  );
}
