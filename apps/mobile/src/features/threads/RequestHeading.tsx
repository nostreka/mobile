import IconKey from "@tabler/icons-react-native/IconKey";
import { View } from "react-native";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { withUniwind } from "uniwind";

const KeyIcon = withUniwind(IconKey, {
  color: { fromClassName: "colorClassName", styleProperty: "accentColor" },
});

export function RequestHeading({ icon, title }: { icon: AppSymbolName | "key"; title: string }) {
  return (
    <View className="shrink flex-row items-center gap-1.5">
      {icon === "key" ? (
        <KeyIcon size={16} colorClassName="accent-warning-foreground" />
      ) : (
        <SymbolView name={icon} size={16} tintColorClassName="accent-warning-foreground" />
      )}
      <AppText
        accessibilityRole="header"
        className="shrink font-t3-bold text-sm text-warning-foreground"
      >
        {title}
      </AppText>
    </View>
  );
}
