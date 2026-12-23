import { Image } from "expo-image";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useControlTheme } from "../components/ui/useControlTheme";
import { useReduceMotionEnabled } from "../lib/appState";
import { TRAVEL } from "./conversationContext";
export { TRAVEL };

export function useLandscapeColors() {
  const night = useControlTheme().colorScheme === "dark";
  return {
    night,
    paper: night ? "#101932" : "#f7f9ff",
    text: night ? "#f4f6ff" : "#131f39",
    muted: night ? "#b0bdd9" : "#516381",
    line: night ? "#ffffff23" : "#d9e1ef",
    rim: night ? "#ffffff32" : "#cbd6e9",
    accent: night ? "#a1c0ff" : "#245aea",
    question: night ? "#ffbf96" : "#a05213",
    surface: night ? "#24335b" : "#e4ecfc",
    selected: night ? "#364568" : "#ffffff",
    bubble: "#245aea",
    bubbleText: "#ffffff",
    bubbleMuted: "#dee6fc",
    quiet: night ? "#1c294a" : "#ffffff",
    success: night ? "#69d7ae" : "#087558",
    danger: night ? "#ffa59a" : "#b02a3f",
    system: {
      background: night ? "#342d21" : "#fff8e9",
      border: night ? "#5f4c2b" : "#eedbb5",
      heading: night ? "#ffd487" : "#85510a",
    },
  };
}

// The artwork includes the mockup's 39pt status area. Only the space above the controls varies.
const day = {
  horizon: require("../../assets/landscape/day-horizon.webp"),
  blank: require("../../assets/landscape/day-blank.webp"),
  sky: require("../../assets/landscape/day-sky.webp"),
  peaks: [
    require("../../assets/landscape/day-peak0.webp"),
    require("../../assets/landscape/day-peak1.webp"),
    require("../../assets/landscape/day-peak2.webp"),
    require("../../assets/landscape/day-peak3.webp"),
    require("../../assets/landscape/day-peak4.webp"),
  ],
};
const night = {
  horizon: require("../../assets/landscape/night-horizon.webp"),
  blank: require("../../assets/landscape/night-blank.webp"),
  sky: require("../../assets/landscape/night-sky.webp"),
  peaks: [
    require("../../assets/landscape/night-peak0.webp"),
    require("../../assets/landscape/night-peak1.webp"),
    require("../../assets/landscape/night-peak2.webp"),
    require("../../assets/landscape/night-peak3.webp"),
    require("../../assets/landscape/night-peak4.webp"),
  ],
};

function Fade({ height, color, start = 0 }: { height: number; color: string; start?: number }) {
  return (
    <View
      style={{
        position: "absolute",
        bottom: 0,
        left: 0,
        right: 0,
        height,
        experimental_backgroundImage: `linear-gradient(to bottom, ${color}00 ${start}%, ${color} 100%)`,
      }}
    />
  );
}

export function TimelineLandscape({
  scroll,
  title,
  action,
  children,
}: {
  scroll: SharedValue<number>;
  title: ReactNode;
  /** Sits beside the title and leaves with it. */
  action?: ReactNode;
  children: ReactNode;
}) {
  const { top } = useSafeAreaInsets();
  const colors = useLandscapeColors();
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.min(TRAVEL, scroll.get()) }],
  }));
  const height = top + TRAVEL + 55;
  const pull = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.max(0, -scroll.get()) }],
  }));
  const collapse = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.min(TRAVEL, Math.max(0, scroll.get())) }],
  }));
  const art = useAnimatedStyle(() => ({
    transform: [
      { translateY: -Math.min(TRAVEL, Math.max(0, scroll.get())) },
      { scale: 1 + Math.max(0, -scroll.get()) / height },
    ],
  }));
  const fade = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, scroll.get() / 85)) }));
  return (
    <View pointerEvents="box-none" style={{ paddingTop: top, zIndex: 2, marginBottom: -TRAVEL }}>
      <Animated.View
        pointerEvents="none"
        style={[styles.art, { height, overflow: "hidden", transformOrigin: "top" }, art]}
      >
        <Image
          source={colors.night ? night.horizon : day.horizon}
          contentFit="cover"
          style={{ height: top + 177, width: "100%" }}
        />
      </Animated.View>
      <View
        pointerEvents="none"
        style={[
          styles.art,
          {
            height: top,
            experimental_backgroundImage: colors.night
              ? "linear-gradient(to bottom, #11193286, #11193260 54%, #11193200)"
              : "linear-gradient(to bottom, #b1d6fa80, #b1d6fa00)",
          },
        ]}
      />
      <Animated.View pointerEvents="none" style={[{ height: TRAVEL, overflow: "hidden" }, pull]}>
        <Animated.View style={[{ paddingTop: 10, paddingHorizontal: 19 }, collapse]}>
          {title}
        </Animated.View>
      </Animated.View>
      {action ? (
        <Animated.View style={[{ position: "absolute", top: top + 6, right: 13 }, collapse]}>
          {action}
        </Animated.View>
      ) : null}
      <Animated.View style={[{ paddingTop: 2, paddingBottom: 7 }, slide]}>
        <Fade height={55} color={colors.paper} start={8} />
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.paper }, fade]} />
        {children}
      </Animated.View>
    </View>
  );
}

const rates = [0.54, 0.4, 0.29, 0.14, 0];
function Ridge({
  source,
  rate,
  scroll,
}: {
  source: number;
  rate: number;
  scroll: SharedValue<number>;
}) {
  const motion = useAnimatedStyle(() => ({ transform: [{ translateY: rate * scroll.get() }] }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, motion]}>
      <Image source={source} contentFit="fill" style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

function Mountains({ scroll, height }: { scroll: SharedValue<number>; height: number }) {
  const colors = useLandscapeColors();
  const scene = colors.night ? night : day;
  const reduced = useReduceMotionEnabled();
  const sky = useAnimatedStyle(() => ({ transform: [{ translateY: scroll.get() }] }));
  const veil = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, (scroll.get() - 19) / 85) * (reduced ? 2.4 : 1)),
  }));
  return (
    <View
      style={[styles.art, { height, backgroundColor: colors.paper, overflow: "hidden" }]}
      pointerEvents="none"
    >
      <Animated.View style={[StyleSheet.absoluteFill, sky]}>
        <Image source={scene.sky} contentFit="fill" style={StyleSheet.absoluteFill} />
      </Animated.View>
      {rates.map((rate, i) => (
        <Ridge key={rate} rate={reduced ? 0 : rate} source={scene.peaks[i]} scroll={scroll} />
      ))}
      <Animated.View style={[StyleSheet.absoluteFill, sky, veil]}>
        <Image source={scene.sky} contentFit="fill" style={StyleSheet.absoluteFill} />
        <View
          style={{
            position: "absolute",
            top: height - 132,
            left: 0,
            right: 0,
            bottom: 0,
            experimental_backgroundImage: `linear-gradient(to bottom, ${colors.paper}00, ${colors.paper} 27.27%)`,
          }}
        />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, veil]}>
        <Fade height={29} color={colors.paper} />
      </Animated.View>
      <Fade height={9} color={colors.paper} />
    </View>
  );
}

function DraftLandscape({
  progress,
  room,
}: {
  progress: SharedValue<number>;
  room: SharedValue<number>;
}) {
  const { top } = useSafeAreaInsets();
  const colors = useLandscapeColors();
  const style = useAnimatedStyle(() => ({
    height: Math.max(top + 67, Math.min(top + 386, top + 67 + room.get())),
    opacity: Math.min(1, progress.get() / 0.64),
    transform: [{ translateY: -96 * (1 - progress.get()) }],
  }));
  return (
    <Animated.View pointerEvents="none" style={[styles.art, { overflow: "hidden" }, style]}>
      <Image
        source={colors.night ? night.blank : day.blank}
        style={{ width: "100%", height: top + 386 }}
        contentFit="cover"
      />
      <Fade color={colors.paper} height={88} />
    </Animated.View>
  );
}

export function Landscape({
  scroll: offset,
  children,
  bottom,
  panorama,
  draft,
}: {
  scroll: SharedValue<number>;
  children: ReactNode;
  bottom?: ReactNode;
  panorama?: { progress: SharedValue<number>; room: SharedValue<number> } | null;
  draft?: boolean;
}) {
  const scroll = useDerivedValue(() => Math.min(TRAVEL, Math.max(0, offset.get())));
  const { top } = useSafeAreaInsets();
  const { paper } = useLandscapeColors();
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: -scroll.get() }] }));
  return (
    <View
      pointerEvents="box-none"
      style={{ paddingTop: top, zIndex: 2, marginBottom: bottom ? -TRAVEL : 0 }}
    >
      {!draft ? (
        <Animated.View style={[styles.art, { height: top + 171 }, slide]} pointerEvents="none">
          <Mountains scroll={scroll} height={top + 171} />
        </Animated.View>
      ) : null}
      {panorama ? <DraftLandscape {...panorama} /> : null}
      <View
        style={{
          minHeight: 67,
          flexWrap: "wrap",
          paddingHorizontal: 8,
          flexDirection: "row",
          alignItems: "center",
          paddingBottom: 10,
          gap: 5,
        }}
      >
        {children}
      </View>
      {bottom ? (
        <View pointerEvents="box-none" style={{ paddingTop: TRAVEL }}>
          <Animated.View style={[{ backgroundColor: paper }, slide]}>{bottom}</Animated.View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ art: { position: "absolute", top: 0, left: 0, right: 0 } });
