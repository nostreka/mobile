import { type NewMessages, newMessagesLabel } from "@t3tools/client-runtime/state/new-messages";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  type SharedValue,
  useAnimatedStyle,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";

/** Stands above the first message that arrived while the person was away. */
export function NewMessagesLine({ news }: { readonly news: NewMessages }) {
  const label = useMessages()(newMessagesLabel(news));
  return (
    <View
      accessible
      accessibilityLabel={label}
      className="mb-3 flex-row items-center gap-3 px-1 py-1"
    >
      <View className="h-px min-w-4 flex-1 bg-primary/40" />
      <Text className="shrink font-t3-medium text-xs text-primary">{label}</Text>
      <View className="h-px min-w-4 flex-1 bg-primary/40" />
    </View>
  );
}

/** Floats above the message box until the line has been on screen. */
export function JumpToNewButton(props: {
  readonly bottomInset: SharedValue<number>;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { bottomInset } = props;
  const style = useAnimatedStyle(() => ({ bottom: bottomInset.value }));
  return (
    <Animated.View
      pointerEvents="box-none"
      className="absolute inset-x-0 z-[90] items-center"
      style={style}
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(120)}
    >
      <GlassSurface style={{ borderRadius: 24 }}>
        <Button label={gt`Jump to new`} icon="arrow.down" tone="text" onPress={props.onPress} />
      </GlassSurface>
    </Animated.View>
  );
}
