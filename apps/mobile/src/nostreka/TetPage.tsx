import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { useAnimatedScrollHandler, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brandHeading } from "../components/brandAssets";
import { SymbolView } from "../components/ui/AppSymbol";
import { Landscape, TRAVEL, useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { nostrekaTetClient as tet } from "./tetClient";

export function TetPage({ title, children }: { title: string; children: ReactNode }) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const navigation = useNavigation();
  const { bottom, left, right } = useSafeAreaInsets();
  const scroll = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scroll.set(event.contentOffset.y);
  });
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, backgroundColor: colors.paper, paddingLeft: left, paddingRight: right }}
    >
      <Landscape scroll={scroll}>
        <Pressable
          style={styles.action}
          accessibilityLabel={gt`Back`}
          accessibilityRole="button"
          onPress={() => navigation.goBack()}
        >
          <SymbolView name="chevron.left" size={20} tintColor={colors.text} />
        </Pressable>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[
            brandHeading,
            { flex: 1, color: colors.text, fontSize: 16.25, letterSpacing: -0.52 },
          ]}
        >
          {title}
        </Text>
      </Landscape>
      <Animated.ScrollView
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: TRAVEL + 14,
          paddingBottom: bottom + 24,
          gap: 12,
        }}
      >
        {children}
      </Animated.ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  const colors = useLandscapeColors();
  return (
    <Text
      accessibilityRole="header"
      style={{ color: colors.text, fontWeight: "600", fontSize: 18, marginTop: 10 }}
    >
      {children}
    </Text>
  );
}

export function useTetRead<T>(load: (signal: AbortSignal) => Promise<T>) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; version: number; data?: T }>();
  useFocusEffect(
    useCallback(() => {
      if (grant !== "online") return;
      const controller = new AbortController();
      const { signal } = controller;
      void load(signal).then(
        (data) => {
          if (!signal.aborted) setResult({ load, version, data });
        },
        () => {
          if (!signal.aborted) setResult({ load, version });
        },
      );
      return () => controller.abort();
    }, [load, grant, version]),
  );
  const reload = () => setVersion((v) => v + 1);
  const current =
    grant === "online" && result?.load === load && result.version === version ? result : null;
  const status =
    grant !== "online" ? (
      <Text style={{ color: colors.muted }}>
        {grant === "none" ? gt`Access denied` : gt`Offline`}
      </Text>
    ) : !current ? (
      <Text style={{ color: colors.muted }}>{gt`Loading…`}</Text>
    ) : current.data === undefined ? (
      <View>
        <Text
          accessibilityRole="alert"
          style={{ color: colors.danger }}
        >{gt`Could not load data.`}</Text>
        <Action label={gt`Try again`} onPress={reload} />
      </View>
    ) : null;
  return { data: current?.data, status, reload };
}
