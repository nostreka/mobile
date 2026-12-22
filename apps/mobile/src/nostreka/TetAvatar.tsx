import { useEffect, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  ZoomIn,
} from "react-native-reanimated";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  LinearGradient,
  Path,
  RadialGradient,
  Stop,
} from "react-native-svg";
import type { TetContactPage, TetMatter } from "./tetClient";

// Tet R3 from the Nostreka brand kit. Poses and springs match assets/tet/tet.mjs in nostreka/brand.
type Expression =
  | "idle"
  | "looking"
  | "thinking"
  | "working"
  | "asking"
  | "done"
  | "trouble"
  | "offline";
type Mouth = "smile" | "flat" | "o" | "grin" | "worry";
type Pose = { mouth: Mouth; eyes?: "happy" | "shut"; gx?: number; gy?: number; r?: number };

const POSES: Record<Expression, Pose> = {
  idle: { mouth: "smile" },
  looking: { mouth: "smile", gx: 1.9, gy: 1.7, r: 5 },
  thinking: { mouth: "flat", gx: 1.8, gy: -2.3, r: -5 },
  working: { mouth: "flat", gx: -1.9, gy: 1.5 },
  asking: { mouth: "o", gx: 0.5, gy: -1.5, r: 9 },
  done: { mouth: "grin", eyes: "happy" },
  trouble: { mouth: "worry", gx: -1.3, gy: 1.8, r: -6 },
  offline: { mouth: "flat", eyes: "shut" },
};
const BODY =
  "M24.9 12.25C29.25 8 34.75 8 39.1 12.25L51.15 24.3C55.05 28.2 55.35 33.65 51.05 38.05L40.4 48.7C35.4 53.7 28.6 53.7 23.6 48.7L12.95 38.05C8.65 33.65 8.95 28.2 12.85 24.3Z";
const LINES: Partial<Record<Mouth, string>> = {
  smile: "M28.65 39.76C30.4 42.05 33.6 42.05 35.35 39.76",
  flat: "M29.65 40.5Q32 41.24 34.35 40.5",
  worry: "M29 41.4C30.5 39.5 33.5 39.5 35 41.4",
};
const GAZE = { stiffness: 210, damping: 24 };
const TILT = { stiffness: 150, damping: 11 };
const HOP = { stiffness: 230, damping: 13 };
const LID = { stiffness: 1100, damping: 58 };
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** The bubble's emoji for a running tool, or for the newest work a helper is doing. */
function workOf(page: TetContactPage | null, matters: readonly TetMatter[]) {
  const job = matters.findLast((matter) => matter.state === "working" && matter.canStop);
  if (page?.running) return { working: true, topic: page.presence?.topic, job: Boolean(job) };
  return { working: Boolean(job), topic: job && (job.emoji ?? "🛠️"), job: Boolean(job) };
}

function useExpression(
  page: TetContactPage | null,
  work: ReturnType<typeof workOf>,
  typing: boolean,
  offline: boolean,
) {
  const [celebrating, setCelebrating] = useState(false);
  const began = useRef<{ at: number; job: boolean } | null>(null);
  const { working, job } = work;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Finished work arrives from Tet, and the joy it causes runs on timers.
  useEffect(() => {
    if (working) {
      began.current = { at: began.current?.at ?? Date.now(), job: began.current?.job || job };
      return;
    }
    const last = began.current;
    began.current = null;
    // A quick answer needs no celebration. Work the person waited for does.
    if (!last || (!last.job && Date.now() - last.at < 15000)) return;
    const start = setTimeout(() => setCelebrating(true), 0);
    const end = setTimeout(() => setCelebrating(false), 2600);
    return () => {
      clearTimeout(start);
      clearTimeout(end);
      setCelebrating(false);
    };
  }, [working, job]);
  if (offline) return "offline";
  if (page?.requests.length) return "asking";
  if (working) return work.topic ? "working" : "thinking";
  if (page?.presence?.failed && !typing) return "trouble";
  return celebrating ? "done" : typing ? "looking" : "idle";
}

function Layer({ size, children }: { size: number; children: ReactNode }) {
  return (
    <Svg width={size} height={size} viewBox="8 5.5 48 48">
      {children}
    </Svg>
  );
}

export function TetAvatar({
  page,
  matters = [],
  typing = false,
  offline = false,
  size = 28,
}: {
  page: TetContactPage | null;
  matters?: readonly TetMatter[];
  typing?: boolean;
  offline?: boolean;
  size?: number;
}) {
  const work = workOf(page, matters);
  const expression = useExpression(page, work, typing, offline);
  const pose = POSES[expression];
  const still = useReducedMotion();
  const small = size < 32;
  const unit = size / 48;
  const gx = useSharedValue(pose.gx ?? 0);
  const gy = useSharedValue(pose.gy ?? 0);
  const tilt = useSharedValue(pose.r ?? 0);
  const lift = useSharedValue(0);
  const lid = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Drives native springs and gesture timers while this expression is mounted.
  useEffect(() => {
    const { gx: x = 0, gy: y = 0, r = 0, eyes } = POSES[expression];
    if (still) {
      gx.set(x);
      gy.set(y);
      tilt.set(r);
      lift.set(0);
      lid.set(1);
      return;
    }
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const after = (ms: number, run: () => void) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        run();
      }, ms);
      timers.add(timer);
    };
    // Gestures are short springs with rests between them, and they grow rarer the longer a state lasts.
    const every = (min: number, max: number, run: () => void, calmer = 1) =>
      after(rand(min, max), () => {
        run();
        every(Math.min(min * calmer, 90000), Math.min(max * calmer, 120000), run, calmer);
      });
    const look = (toX: number, toY = y) => {
      gx.set(withSpring(toX, GAZE));
      gy.set(withSpring(toY, GAZE));
    };
    const hop = (height: number) =>
      lift.set(
        withSequence(withSpring(-height, { ...HOP, overshootClamping: true }), withSpring(0, HOP)),
      );
    look(x);
    tilt.set(withSpring(r, TILT));
    lid.set(1);
    if (!eyes) {
      every(2200, 5600, () =>
        lid.set(withSequence(withSpring(0.05, LID), withDelay(20, withSpring(1, LID)))),
      );
    }
    let side = 1;
    const swing = () => {
      side = -side;
      tilt.set(withSpring(r * side, TILT));
    };
    switch (expression) {
      case "idle":
        every(2600, 5200, () => {
          look(rand(-2, 2), rand(-1.3, 1));
          after(rand(700, 1500), () => look(0, 0));
        });
        break;
      case "thinking":
        every(
          1500,
          2300,
          () => {
            swing();
            look(x * side);
          },
          1.08,
        );
        break;
      case "working":
        hop(1.5);
        every(
          2300,
          3200,
          () => {
            for (let i = 1; i <= 5; i++) after(i * 280, () => look(-1.9 + i * 0.76));
            after(1750, () => look(-1.9));
          },
          1.12,
        );
        break;
      case "asking":
        hop(4);
        every(
          3600,
          5000,
          () => {
            swing();
            hop(3);
          },
          1.6,
        );
        break;
      case "done":
        hop(7);
        after(620, () => hop(3));
        break;
      case "trouble":
        every(
          2300,
          3400,
          () => {
            look(0.4, -1);
            after(800, () => look(x));
          },
          1.3,
        );
        break;
      default:
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [expression, still, gx, gy, tilt, lift, lid]);

  const body = useAnimatedStyle(() => ({
    transform: [{ translateY: lift.get() * unit }, { rotate: `${tilt.get()}deg` }],
  }));
  const face = useAnimatedStyle(() => ({
    transform: [{ translateX: gx.get() * 0.45 * unit }, { translateY: gy.get() * 0.38 * unit }],
  }));
  const eyes = useAnimatedStyle(() => ({ transform: [{ scaleY: lid.get() }] }));
  const pupils = useAnimatedStyle(() => ({
    transform: [
      { translateX: gx.get() * unit },
      { translateY: gy.get() * unit },
      { scaleY: lid.get() },
    ],
  }));
  const centres = small ? [24.32, 39.68] : [24.6, 39.4];
  const origin = { transformOrigin: [size / 2, 23.15 * unit, 0] };
  const fill = { position: "absolute" as const, inset: 0 };
  const line = LINES[pose.mouth];
  const bubble = { thinking: "•••", working: work.topic, trouble: "⚠️", done: "✅" }[
    expression as string
  ];
  return (
    <View
      style={{ width: size, height: size, marginRight: bubble ? size * 0.3 : 0 }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View
        style={[fill, { transformOrigin: "50% 88%" }, body, offline && { opacity: 0.6 }]}
      >
        <View style={fill}>
          <Layer size={size}>
            <Defs>
              <RadialGradient id="blue" cx="33%" cy="8%" r="92%">
                {(offline
                  ? ["#c3cfd6", "#aab8c4", "#8f9db0", "#76839a", "#5e6a84", "#454f68"]
                  : ["#6ad9ff", "#38bffa", "#168ff3", "#0c61df", "#1941b7", "#162b7d"]
                ).map((color, index) => (
                  <Stop key={color} offset={index / 5} stopColor={color} />
                ))}
              </RadialGradient>
              <LinearGradient id="edge" x1="42%" y1="0%" x2="58%" y2="100%">
                <Stop offset="0" stopColor="#ecffff" stopOpacity={0.87} />
                <Stop offset="0.333" stopColor="#b1f6ff" stopOpacity={0.12} />
                <Stop offset="0.667" stopColor="#0e68f5" stopOpacity={0.01} />
                <Stop offset="1" stopColor="#b4fbff" stopOpacity={0.45} />
              </LinearGradient>
              <ClipPath id="clip">
                <Path d={BODY} />
              </ClipPath>
            </Defs>
            <Path d={BODY} fill="url(#blue)" />
            {small ? null : (
              <Path
                d={BODY}
                stroke="url(#edge)"
                strokeWidth={1.25}
                fill="none"
                clipPath="url(#clip)"
              />
            )}
          </Layer>
        </View>
        <Animated.View style={[fill, face]}>
          {pose.eyes ? (
            <View style={fill}>
              <Layer size={size}>
                {centres.map((x) => (
                  <Path
                    key={x}
                    d={
                      pose.eyes === "happy"
                        ? `M${x - 4.6} 30.5Q${x} 23.6 ${x + 4.6} 30.5`
                        : `M${x - 4.6} 28.5Q${x} 33 ${x + 4.6} 28.5`
                    }
                    stroke="#fff"
                    strokeWidth={small ? 3.2 : 2.3}
                    strokeLinecap="round"
                    fill="none"
                  />
                ))}
              </Layer>
            </View>
          ) : (
            <>
              <Animated.View style={[fill, origin, eyes]}>
                <Layer size={size}>
                  {centres.map((x) => (
                    <Ellipse
                      key={x}
                      cx={x}
                      cy={28.65}
                      rx={small ? 6.5 : 6}
                      ry={small ? 7.25 : 6.85}
                      fill="#fff"
                    />
                  ))}
                </Layer>
              </Animated.View>
              <Animated.View style={[fill, origin, pupils]}>
                <Layer size={size}>
                  {centres.map((x) => (
                    <Circle key={x} cx={x} cy={29} r={small ? 4.15 : 3.8} fill="#0b1c3c" />
                  ))}
                  {small
                    ? null
                    : centres.map((x) => (
                        <Circle key={x} cx={x - 0.9} cy={27.78} r={0.94} fill="#fff" />
                      ))}
                </Layer>
              </Animated.View>
            </>
          )}
          <View style={fill}>
            <Layer size={size}>
              {line ? (
                <Path
                  d={line}
                  stroke="#051e44"
                  strokeWidth={small ? 2.5 : 1.86}
                  strokeLinecap="round"
                  fill="none"
                />
              ) : pose.mouth === "o" ? (
                <Ellipse cx={32} cy={40.6} rx={1.95} ry={2.7} fill="#051e44" />
              ) : (
                <Path
                  d="M27.7 38.15Q32 38.56 36.3 38.15C37.98 38 36.32 43.86 32 43.86C27.68 43.86 26.02 38 27.7 38.15Z"
                  fill="#051e44"
                />
              )}
            </Layer>
          </View>
        </Animated.View>
      </Animated.View>
      {bubble ? (
        <Animated.View
          key={bubble}
          entering={still ? undefined : ZoomIn.springify().stiffness(260).damping(16)}
          style={{
            position: "absolute",
            left: size * 0.78,
            top: size * -0.17,
            width: size * 0.58,
            height: size * 0.58,
            borderRadius: size,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#fff",
            boxShadow: "0 1px 4px #0a1c4038",
          }}
        >
          <Text
            allowFontScaling={false}
            style={{
              color: "#245aea",
              fontSize: size * (expression === "thinking" ? 0.2 : 0.34),
              lineHeight: size * 0.46,
              textAlign: "center",
            }}
          >
            {bubble}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}
