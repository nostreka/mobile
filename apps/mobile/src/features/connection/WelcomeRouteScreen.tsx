import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { brandHeading, NOSTREKA_CONNECT, NOSTREKA_NAME } from "../../components/brandAssets";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { environmentCatalog } from "../../connection/catalog";
import { releaseLaunchSplashForWelcome } from "../../lib/launch-splash";
import { useConnectSession } from "../../nostreka/useConnectSession";

export function WelcomeRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const dark = useControlTheme().colorScheme === "dark";
  const { phase, lastError } = useConnectSession();
  const paired = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalog) => catalog.entries.size > 0,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the native launch splash after Welcome mounts.
  useEffect(() => {
    releaseLaunchSplashForWelcome();
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Pairing also completes outside this route, including direct links.
  useEffect(() => {
    if (focused && (paired || phase === "connected")) navigation.goBack();
  }, [focused, paired, phase, navigation]);

  return (
    <ScreenScrollView
      style={{ backgroundColor: dark ? "#12151b" : "#ffffff" }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 28,
        paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 24,
      }}
    >
      <View className="w-full max-w-[410px] items-center">
        <Image
          source={
            dark
              ? require("../../../assets/splash/welcome-dark.png")
              : require("../../../assets/splash/welcome-light.png")
          }
          style={{ width: 132, height: 70 }}
          contentFit="contain"
        />
        <Text
          accessibilityRole="header"
          className="mt-8 text-center"
          style={{
            ...brandHeading,
            fontSize: 32,
            letterSpacing: -1,
            color: dark ? "#ffffff" : "#171c24",
          }}
        >
          {NOSTREKA_NAME}
        </Text>
        <Text
          className="mt-3 max-w-[280px] text-center text-base leading-6"
          style={{ color: dark ? "#bed3ff" : "#5c697d" }}
        >
          {phase === "revoked" && lastError
            ? m(lastError)
            : gt`Sign in once to connect to all your computers.`}
        </Text>
        <Pressable
          accessibilityRole="button"
          className="mt-10 min-h-[54px] w-full items-center justify-center rounded-full px-5 py-3 active:opacity-75"
          style={{ backgroundColor: dark ? "#90b3ff" : "#245aea" }}
          onPress={() => navigation.navigate("ConnectOnboarding")}
        >
          <Text
            className="text-center text-base font-t3-bold"
            style={{ color: dark ? "#12151b" : "#ffffff" }}
          >
            {NOSTREKA_CONNECT}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          className="mt-2 min-h-[52px] justify-center px-4"
          onPress={() => navigation.navigate("ConnectionsNew", { mode: "direct" })}
        >
          <Text
            className="text-center"
            style={{ color: dark ? "#90b3ff" : "#245aea" }}
          >{gt`Pair with a QR code or address`}</Text>
        </Pressable>
      </View>
    </ScreenScrollView>
  );
}
