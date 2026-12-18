import { useEffect, useId, useState, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import Animated, {
  useDerivedValue,
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";
import { useControlTheme } from "../components/ui/useControlTheme";

import { TRAVEL } from "./conversationContext";
export { TRAVEL };

export function useLandscapeColors() {
  const night = useControlTheme().colorScheme === "dark";
  return {
    night,
    paper: night ? "#101932" : "#f7f9ff",
    text: night ? "#f5f8ff" : "#131f39",
    muted: night ? "#adbfdf" : "#516381",
    line: night ? "#39496c" : "#c3d0ea",
    accent: night ? "#90b3ff" : "#245aea",
    question: night ? "#ffcb88" : "#a05213",
    surface: night ? "#233153" : "#e4edff",
    selected: night ? "#364c79" : "#ffffff",
    danger: night ? "#ffa59a" : "#b02a3f",
  };
}

const ridges = [
  [
    0.54,
    "#e3bea4",
    "#a47599",
    "M0 141L53 137 77 136 96 132 120 135 151 145 197 146 228 153 261 156 300 153 328 149 363 139 390 135",
  ],
  [
    0.4,
    "#8fb0d2",
    "#6d5b93",
    "M0 122L18 125 43 132 64 139 94 148 127 144 150 142 171 138 190 141 227 149 244 146 261 147 284 138 304 143 323 141 357 127 390 122",
  ],
  [
    0.29,
    "#5686ba",
    "#41447a",
    "M0 131L39 136 64 143 95 148 130 144 163 151 198 155 226 163 251 160 288 148 320 144 346 135 390 131",
  ],
  [
    0.14,
    "#36709f",
    "#222d57",
    "M0 135L45 144 70 152 98 158 130 167 162 171 201 173 229 172 263 161 284 158 312 157 355 146 390 139",
  ],
  [
    0,
    "#265591",
    "#152041",
    "M0 157L45 162 95 165 130 169 170 175 208 176 248 171 270 171 318 167 350 165 390 159",
  ],
] as const;

function Ridge({
  ridge,
  scroll,
  reduced,
  night,
}: {
  ridge: (typeof ridges)[number];
  scroll: SharedValue<number>;
  reduced: boolean;
  night: boolean;
}) {
  const [rate, dayColor, nightColor, path] = ridge;
  const motion = useAnimatedStyle(() => ({
    transform: [{ translateY: (reduced ? 1 : rate) * scroll.get() }],
  }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, motion]}>
      <Svg width="100%" height="100%" viewBox="0 0 390 210" preserveAspectRatio="none">
        <Path d={path + "V212H0Z"} fill={night ? nightColor : dayColor} />
      </Svg>
    </Animated.View>
  );
}

export function Landscape({
  scroll: offset,
  children,
  bottom,
  background,
}: {
  scroll: SharedValue<number>;
  children: ReactNode;
  bottom?: ReactNode;
  background?: string;
}) {
  const scroll = useDerivedValue(() => Math.min(TRAVEL, Math.max(0, offset.get())));
  const { top } = useSafeAreaInsets();
  const id = useId().replace(/[^a-zA-Z0-9-]/g, "");
  const height = top + 67 + TRAVEL;
  const skyStop = (belowTitle: number) => `${((top + 67 + belowTitle) / height) * 100}%`;
  const { night, paper } = useLandscapeColors();
  const [reduced, setReduced] = useState(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the system accessibility setting while this screen is mounted
  useEffect(() => {
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    return () => listener.remove();
  }, []);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: -scroll.get() }] }));
  const sky = useAnimatedStyle(() => ({ transform: [{ translateY: scroll.get() }] }));
  const fade = useAnimatedStyle(() => ({ opacity: scroll.get() / TRAVEL }));
  const skyColors = night
    ? ["#101f41", "#213565", "#7f6caa", "#f8aa97"]
    : ["#84c3fb", "#abd9fe", "#e8e9e2", "#ffce90"];
  const base = background ?? paper;
  return (
    <View
      style={{ paddingTop: top, zIndex: 2, marginBottom: bottom ? -TRAVEL : 0 }}
      pointerEvents="box-none"
    >
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            height,
            overflow: "hidden",
            backgroundColor: skyColors[0],
          },
          slide,
        ]}
      >
        <Animated.View style={[StyleSheet.absoluteFill, sky]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={`sky-${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={skyColors[0]} />
                <Stop offset={skyStop(0)} stopColor={skyColors[1]} />
                <Stop offset={skyStop(28)} stopColor={skyColors[2]} />
                <Stop offset={skyStop(62)} stopColor={skyColors[3]} />
                <Stop offset="100%" stopColor={skyColors[3]} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#sky-${id})`} />
          </Svg>
          <View style={styles.panorama}>
            <Svg width="100%" height="100%" viewBox="0 0 390 210" preserveAspectRatio="none">
              <Defs>
                <RadialGradient id={`glow-${id}`} cx="50%" cy="50%" rx="50%" ry="50%">
                  <Stop offset="0%" stopColor="#ffe7ad" stopOpacity="0.9" />
                  <Stop offset="100%" stopColor="#ffdeab" stopOpacity="0" />
                </RadialGradient>
              </Defs>
              {night ? (
                <Path
                  d="M22 110h1 M57 121h1 M91 112h1 M131 126h1 M183 113h1 M205 120h1 M242 110h1 M312 116h1 M343 111h1 M373 109h1"
                  stroke="#fff"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  opacity="0.8"
                />
              ) : (
                <Path
                  d="M0 120 Q53 113 83 121 L148 125 H0Z M200 113 Q251 104 310 113Z"
                  fill="#ffffff"
                  opacity="0.34"
                />
              )}
              <Ellipse
                cx="277"
                cy="125"
                rx="52"
                ry="19"
                fill={`url(#glow-${id})`}
                opacity={night ? 0.36 : 0.85}
              />
              <Circle cx="277" cy="125" r="9" fill={night ? "#fff8db" : "#fffff9"} />
            </Svg>
          </View>
        </Animated.View>
        <View style={styles.panorama}>
          {ridges.map((ridge) => (
            <Ridge key={ridge[0]} ridge={ridge} night={night} scroll={scroll} reduced={reduced} />
          ))}
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={`mist-${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={base} stopOpacity="0" />
                <Stop offset="100%" stopColor={base} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" y="177" height="33" fill={`url(#mist-${id})`} />
          </Svg>
        </View>
        <Animated.View style={[StyleSheet.absoluteFill, fade]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={`veil-${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={skyColors[0]} />
                <Stop offset="58%" stopColor={skyColors[0]} />
                <Stop offset="100%" stopColor={base} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#veil-${id})`} />
          </Svg>
        </Animated.View>
      </Animated.View>
      <View
        style={{
          height: 67,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 16,
          gap: 10,
        }}
      >
        {children}
      </View>
      {bottom ? (
        <View pointerEvents="box-none" style={{ paddingTop: TRAVEL }}>
          <Animated.View style={[{ backgroundColor: base }, slide]}>{bottom}</Animated.View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panorama: { position: "absolute", left: 0, right: 0, bottom: 0, height: 210 },
});
