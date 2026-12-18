import { ConversationContext } from "./conversationContext";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { use, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { useControlTheme } from "../components/ui/useControlTheme";
import { useWorkspaceBackNavigation } from "../features/layout/workspace/useAndroidWorkspaceNavigation";
import { NativeStackScreenOptions } from "../native/StackHeader";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { useAtomCommand } from "../state/use-atom-command";
import { Landscape, useLandscapeColors } from "./Landscape";

export function Conversation({ children }: { children: ReactNode }) {
  const pro = useAtomValue(
    mobilePreferencesAtom,
    (result) => AsyncResult.isSuccess(result) && result.value.proMode === true,
  );
  const scroll = useSharedValue(0);
  return <ConversationContext value={{ pro, scroll }}>{children}</ConversationContext>;
}

export function ConversationHeader({
  title,
  subtitle,
  tools,
  onBack,
}: {
  title?: string;
  subtitle?: string;
  tools?: ReactNode;
  onBack?: () => void;
}) {
  const mode = use(ConversationContext)!;
  const save = useAtomCommand(saveMobilePreferences);
  const colors = useLandscapeColors();
  const theme = useControlTheme();
  const back = useWorkspaceBackNavigation();
  const gt = useGT();
  const pro = "Pro";
  return (
    <>
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <Landscape
        scroll={mode.scroll}
        background={theme.colors["--color-thread-canvas"]}
        bottom={mode.pro ? tools : null}
      >
        <Pressable
          accessibilityLabel={gt`Threads`}
          accessibilityRole="button"
          onPress={onBack ?? back}
          style={{ width: 36, height: 44, justifyContent: "center" }}
        >
          <SymbolView name="chevron.left" size={20} tintColor={colors.text} />
        </Pressable>
        <Pressable
          style={{ flex: 1 }}
          disabled={!title}
          onPress={() => title && Dialog.alert(title)}
        >
          {title ? (
            <Text style={{ color: colors.text, fontWeight: "600", fontSize: 16 }} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          {subtitle ? (
            <Text style={{ color: colors.text, fontSize: 12 }} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </Pressable>
        <View
          style={{
            flexDirection: "row",
            padding: 3,
            borderRadius: 24,
            backgroundColor: colors.surface,
          }}
        >
          {[false, true].map((value) => (
            <Pressable
              accessibilityRole="tab"
              key={String(value)}
              accessibilityState={{ selected: mode.pro === value }}
              style={{
                paddingHorizontal: 10,
                minHeight: 38,
                minWidth: 44,
                borderRadius: 20,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: value === mode.pro ? colors.selected : undefined,
              }}
              onPress={() => {
                if (mode.pro !== value) void save({ proMode: value });
              }}
            >
              <Text
                style={{
                  fontWeight: "600",
                  fontSize: 14,
                  color: mode.pro === value ? colors.accent : colors.text,
                }}
              >
                {value ? pro : gt`Chat`}
              </Text>
            </Pressable>
          ))}
        </View>
      </Landscape>
    </>
  );
}
