import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { brandHeading } from "../components/brandAssets";
import { SymbolView } from "../components/ui/AppSymbol";
import { Landscape, useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { nostrekaTetClient as tet } from "./tetClient";

export function TetFrame({
  title,
  heading,
  action,
  onBack,
  avoidKeyboard = true,
  children,
}: {
  title: string;
  /** Stands in place of the title. */
  heading?: ReactNode;
  action?: ReactNode;
  /** Goes back inside the page. Without it, Back leaves the page. */
  onBack?: (() => void) | undefined;
  /** Off for a page whose own scroll view makes room for the keyboard. */
  avoidKeyboard?: boolean;
  children: ReactNode;
}) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const navigation = useNavigation();
  const { left, right } = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      behavior="padding"
      enabled={avoidKeyboard}
      style={{ flex: 1, backgroundColor: colors.paper, paddingLeft: left, paddingRight: right }}
    >
      <Landscape>
        <Pressable
          style={styles.action}
          accessibilityLabel={gt`Back`}
          accessibilityRole="button"
          onPress={onBack ?? (() => navigation.goBack())}
        >
          <SymbolView name="chevron.left" size={20} tintColor={colors.text} />
        </Pressable>
        {heading ?? (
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
        )}
        {action}
      </Landscape>
      {children}
    </KeyboardAvoidingView>
  );
}

export function TetPage({
  title,
  action,
  onBack,
  children,
}: {
  title: string;
  action?: ReactNode;
  onBack?: (() => void) | undefined;
  children: ReactNode;
}) {
  const { bottom } = useSafeAreaInsets();
  return (
    <TetFrame title={title} action={action} onBack={onBack}>
      <Animated.ScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 14,
          paddingBottom: bottom + 24,
          gap: 12,
        }}
      >
        {children}
      </Animated.ScrollView>
    </TetFrame>
  );
}

export function Row({
  title,
  subtitle,
  onPress,
}: {
  title: string;
  subtitle?: string | undefined;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        minHeight: 44,
        paddingVertical: 10,
        gap: 4,
        justifyContent: "center",
        borderBottomColor: colors.line,
        borderBottomWidth: 1,
      }}
    >
      <Text style={{ fontWeight: "600", color: colors.accent, fontSize: 16 }}>{title}</Text>
      {subtitle ? <Text style={{ color: colors.muted }}>{subtitle}</Text> : null}
    </Pressable>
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

export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <View>
      <Text
        accessibilityRole="alert"
        style={{ color: colors.danger }}
      >{gt`Could not load data.`}</Text>
      <Action label={gt`Try again`} onPress={onRetry} />
    </View>
  );
}

/**
 * `keep` shows the previous answer while `reload` fetches a new one, and so does a new `revision`.
 * `last` also stays while Tet is offline and after a read that failed. `lastError` is how the
 * latest finished read failed, and stays until another one finishes.
 */
export function useTetRead<T>(
  load: (signal: AbortSignal, revision: string) => Promise<T>,
  keep = false,
  revision = "",
) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const [reloads, setReloads] = useState(0);
  const version = `${reloads}/${revision}`;
  const [result, setResult] = useState<{
    load: typeof load;
    version: string;
    data?: T;
    error?: unknown;
    last?: T | undefined;
  }>();
  useFocusEffect(
    useCallback(() => {
      if (grant !== "online") return;
      const controller = new AbortController();
      const { signal } = controller;
      void load(signal, revision).then(
        (data) => {
          if (!signal.aborted) setResult({ load, version, data, last: data });
        },
        (error: unknown) => {
          if (signal.aborted) return;
          setResult((before) => ({
            load,
            version,
            error,
            last: before?.load === load ? before.last : undefined,
          }));
        },
      );
      return () => controller.abort();
    }, [load, grant, version, revision]),
  );
  const reload = () => setReloads((count) => count + 1);
  const own = grant === "online" && result?.load === load ? result : null;
  const current = own?.version === version || (keep && own?.data !== undefined) ? own : null;
  const status =
    grant !== "online" ? (
      <Text style={{ color: colors.muted }}>
        {grant === "none" ? gt`Access denied` : gt`Offline`}
      </Text>
    ) : !current ? (
      <Text style={{ color: colors.muted }}>{gt`Loading…`}</Text>
    ) : current.data === undefined ? (
      <LoadFailed onRetry={reload} />
    ) : null;
  const last = grant !== "none" && result?.load === load ? result.last : undefined;
  return {
    data: current?.data,
    error: current?.error,
    last,
    lastError: own?.error,
    status,
    reload,
  };
}
