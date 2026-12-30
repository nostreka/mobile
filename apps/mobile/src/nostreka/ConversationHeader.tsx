import { ConversationContext } from "./conversationContext";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { use, useLayoutEffect, useState, type ReactNode } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { Easing, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { brandHeading } from "../components/brandAssets";
import { ScopedPalette } from "../features/settings/appearance/AppearancePreferencesProvider";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";

import { useWorkspaceBackNavigation } from "../features/layout/workspace/useAndroidWorkspaceNavigation";
import { NativeStackScreenOptions } from "../native/StackHeader";
import { useReduceMotionEnabled } from "../lib/appState";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { useAtomCommand } from "../state/use-atom-command";
import { Landscape, useLandscapeColors } from "./Landscape";

export function Conversation({ draft, children }: { draft: boolean; children: ReactNode }) {
  const pro = useAtomValue(
    mobilePreferencesAtom,
    (result) => AsyncResult.isSuccess(result) && result.value.proMode === true,
  );
  const scroll = useSharedValue(0);
  const colors = useLandscapeColors();
  const progress = useSharedValue(1);
  const room = useSharedValue(386);
  const [settling, setSettling] = useState(false);
  const reduced = useReduceMotionEnabled();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reset the artwork when a route is reused for a new draft
  useLayoutEffect(() => {
    if (draft) progress.set(1);
  }, [draft, progress]);
  const settleDraft = () => {
    if (reduced) {
      progress.set(0);
      setSettling(false);
      return;
    }
    setSettling(true);
    progress.set(
      withTiming(0, { duration: 370, easing: Easing.bezier(0.36, 0.1, 0.23, 1) }, (finished) => {
        if (finished) scheduleOnRN(setSettling, false);
      }),
    );
  };
  return (
    <ConversationContext
      value={{
        pro,
        scroll,
        draft,
        panorama: draft || settling ? { progress, room } : null,
        settleDraft,
      }}
    >
      <ScopedPalette
        colors={{
          "--color-screen": colors.paper,
          "--color-header": colors.paper,
          "--color-thread-canvas": colors.paper,
          "--color-card-alt": colors.paper,
          "--color-card": colors.quiet,
          "--color-subtle": colors.surface,
          "--color-foreground": colors.text,
          "--color-foreground-secondary": colors.muted,
          "--color-foreground-muted": colors.muted,
          "--color-placeholder": colors.muted,
          "--color-foreground-tertiary": colors.muted,
          "--color-icon-subtle": colors.muted,
          "--color-border": colors.rim,
          "--color-border-subtle": colors.line,
          "--color-user-bubble": colors.bubble,
          "--color-user-bubble-foreground": colors.bubbleText,
          "--color-user-bubble-foreground-muted": colors.bubbleMuted,
          "--color-md-user-code-bg": "rgba(255, 255, 255, 0.18)",
          "--color-md-user-code-text": colors.text,
          "--color-md-user-fence-bg": colors.surface,
          "--color-md-body": colors.text,
          "--color-md-strong": colors.text,
          "--color-md-link": colors.accent,
          "--color-primary": colors.night ? "#c9dcff" : colors.accent,
          "--color-primary-foreground": colors.night ? "#111a32" : "#fff",
          "--color-icon": colors.text,
          "--color-icon-muted": colors.muted,
          "--color-primary-text": colors.accent,
          "--color-prominent-action": colors.night ? "#c9dcff" : colors.accent,
          "--color-prominent-action-foreground": colors.night ? "#111a32" : "#fff",
          "--color-composer-surface": colors.quiet,
          "--color-composer-border": colors.night ? "#ffffff30" : "#d6e0ef",
          "--color-composer-panel": colors.paper,
        }}
      >
        {children}
      </ScopedPalette>
    </ConversationContext>
  );
}

const DETAIL_MAX_SCALE = 2;

export function ConversationHeader({
  title,
  space,
  onOpenSpace,
  project,
  onOpenProject,
  computer,
  status,
  tools,
  menu,
  pullRequests,
  onBack,
}: {
  title?: string;
  /** The name of the thread's Space, or undefined when nobody can tell where the thread is. */
  space?: string | undefined;
  onOpenSpace?: (() => void) | undefined;
  /** Optional project assigned to this thread inside its Space. */
  project?: string | undefined;
  onOpenProject?: (() => void) | undefined;
  /** Gives way first when the line is too narrow. */
  computer?: string | undefined;
  /** What is wrong or going on. Has a line of its own and is never shortened. */
  status?: string | undefined;
  tools?: ReactNode;
  menu?: ReactNode;
  /** Takes a line of its own under the title. */
  pullRequests?: ReactNode;
  onBack?: () => void;
}) {
  const mode = use(ConversationContext)!;
  const save = useAtomCommand(saveMobilePreferences);
  const colors = useLandscapeColors();

  const back = useWorkspaceBackNavigation();
  const gt = useGT();
  const pro = "Pro";
  const detail = {
    color: colors.night ? "#f3f6ff" : "#243d61",
    fontWeight: "500",
    fontSize: 11.75,
    lineHeight: 15,
  } as const;
  // Large text widens the mode switch and leaves the title's column too narrow for a Space's name.
  const roomy = useWindowDimensions().fontScale > 1.3;
  const place =
    space || computer || status ? (
      <View
        style={[
          { flexDirection: "row", flexWrap: "wrap", columnGap: 7, marginTop: 3 },
          roomy && { width: "100%", paddingHorizontal: 8 },
        ]}
      >
        {space ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Open Space: ${{ space }}`}
            hitSlop={{ top: 4, bottom: 16, left: 8, right: 4 }}
            onPress={onOpenSpace}
            style={({ pressed }) => ({
              flexDirection: "row",
              gap: 3,
              maxWidth: "100%",
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <SymbolView name="square.grid.2x2" size={12} tintColor={detail.color} />
            <Text
              maxFontSizeMultiplier={DETAIL_MAX_SCALE}
              style={[detail, { flexShrink: 1, fontWeight: "600" }]}
            >
              {space}
            </Text>
          </Pressable>
        ) : null}
        {project ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Change project: ${{ project }}`}
            hitSlop={{ top: 4, bottom: 16, left: 4, right: 4 }}
            onPress={onOpenProject}
            style={({ pressed }) => ({
              flexDirection: "row",
              gap: 3,
              maxWidth: "100%",
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <SymbolView name="folder" size={12} tintColor={detail.color} />
            <Text
              maxFontSizeMultiplier={DETAIL_MAX_SCALE}
              style={[detail, { flexShrink: 1, fontWeight: "600" }]}
            >
              {project}
            </Text>
          </Pressable>
        ) : null}
        {computer ? (
          <Text
            style={[detail, { flexGrow: 1, flexShrink: 1, flexBasis: 52 }]}
            numberOfLines={1}
            maxFontSizeMultiplier={DETAIL_MAX_SCALE}
          >
            {computer}
          </Text>
        ) : null}
        {status ? (
          <Text maxFontSizeMultiplier={DETAIL_MAX_SCALE} style={[detail, { width: "100%" }]}>
            {status}
          </Text>
        ) : null}
      </View>
    ) : null;
  return (
    <>
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <Landscape
        scroll={mode.scroll}
        draft={mode.draft}
        panorama={mode.panorama}
        bottom={mode.pro ? tools : null}
      >
        <Pressable
          accessibilityLabel={gt`Threads`}
          accessibilityRole="button"
          onPress={onBack ?? back}
          style={{ width: 44, height: 44, justifyContent: "center", alignItems: "center" }}
        >
          <SymbolView name="sidebar.left" size={20} tintColor={colors.text} />
        </Pressable>
        <View
          style={{
            flexGrow: 1,
            flexBasis: title ? 100 : 0,
            justifyContent: "center",
            minHeight: 44,
          }}
        >
          {title ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                Dialog.alert(title, [space, computer, status].filter(Boolean).join(" · "))
              }
            >
              <Text
                style={[brandHeading, { color: colors.text, fontSize: 16.25, lineHeight: 19.5 }]}
                ellipsizeMode="tail"
                numberOfLines={2}
              >
                {title}
              </Text>
            </Pressable>
          ) : null}
          {roomy ? null : place}
        </View>
        <View
          style={{
            flexDirection: "row",
            padding: 3,
            marginRight: 5,
            borderRadius: 21,
            backgroundColor: colors.night ? "#12224896" : "#5e8dc13d",
          }}
        >
          {[false, true].map((value) => (
            <Pressable
              accessibilityRole="tab"
              hitSlop={{ top: 7, bottom: 7 }}
              key={String(value)}
              accessibilityState={{ selected: mode.pro === value }}
              style={{
                paddingHorizontal: 9,
                minHeight: 30,
                minWidth: 44,
                borderRadius: 20,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor:
                  value === mode.pro ? (colors.night ? "#e8efff" : "#fff") : undefined,
              }}
              onPress={() => {
                if (mode.pro !== value) void save({ proMode: value });
              }}
            >
              <Text
                style={{
                  fontWeight: mode.pro === value ? "600" : "500",
                  fontSize: 13,
                  color:
                    mode.pro === value
                      ? colors.night
                        ? "#1f3154"
                        : "#153962"
                      : colors.night
                        ? "#ebf1ff"
                        : "#21375d",
                }}
              >
                {value ? pro : gt`Chat`}
              </Text>
            </Pressable>
          ))}
        </View>
        {menu}
        {roomy ? place : null}
        {pullRequests}
      </Landscape>
    </>
  );
}
