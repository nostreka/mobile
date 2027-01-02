// oxlint-disable effecttsgo/node-builtin-import -- Build config runs before an Effect runtime exists.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import type { ExpoConfig } from "expo/config";

import { loadRepoEnv } from "../../scripts/lib/public-config.ts";
import { permissionLocales, permissionTexts } from "./permissionTexts.ts";

type AppVariant = "development" | "preview" | "production";

function resolveBuildThrough(): string | undefined {
  try {
    const raw = NodeChildProcess.execFileSync("git", ["show", "-s", "--format=%ct", "HEAD"], {
      cwd: NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const seconds = Number(raw);
    if (!Number.isSafeInteger(seconds) || seconds <= 0) return undefined;
    return new Date((seconds - 86_400) * 1000).toISOString().slice(0, 10);
  } catch {
    return undefined;
  }
}

const repoEnv = loadRepoEnv();
Object.assign(process.env, repoEnv);
// Expo's TypeScript setup otherwise installs `typescript` on every start; we typecheck with tsrs.
process.env.EXPO_NO_TYPESCRIPT_SETUP = "1";
// Inlined into the JS bundle so OTAs carry their own date without changing the native fingerprint.
if (!process.env.EXPO_PUBLIC_NOSTREKA_BUILD_THROUGH) {
  const buildThrough = resolveBuildThrough();
  if (buildThrough) process.env.EXPO_PUBLIC_NOSTREKA_BUILD_THROUGH = buildThrough;
}

const APP_VARIANT = resolveAppVariant(repoEnv.APP_VARIANT);
const appleTeamId = repoEnv.NOSTREKA_IOS_APPLE_TEAM_ID?.trim();
const isIosPersonalTeamBuild = !appleTeamId || repoEnv.T3CODE_IOS_PERSONAL_TEAM === "1";
const iosExtensionsEnabled = !isIosPersonalTeamBuild && repoEnv.NOSTREKA_IOS_EXTENSIONS === "1";
const appHost = repoEnv.EXPO_PUBLIC_NOSTREKA_APP_HOST?.trim();
const clerkHost = repoEnv.NOSTREKA_CLERK_HOST?.trim();
const updatesUrl = repoEnv.NOSTREKA_UPDATES_URL?.trim();
const runtimeVersionPolicy =
  process.env.MOBILE_VERSION_POLICY ??
  (APP_VARIANT === "development" ? "appVersion" : "fingerprint");

// Compiled into the native project. Without a relay, Observe's native side could dispatch to
// Expo's own ingest before observe.ts turns it off; `.invalid` never resolves (RFC 6761).
const observeEndpointUrl = repoEnv.T3CODE_RELAY_URL?.trim()
  ? new URL("/v1/mobile/observe", repoEnv.T3CODE_RELAY_URL.trim()).toString()
  : "https://observe.invalid";

const VARIANT_CONFIG = {
  development: { appName: "Nostreka Dev", scheme: "nostreka-dev", id: "com.nostreka.ai.dev" },
  preview: {
    appName: "Nostreka Preview",
    scheme: "nostreka-preview",
    id: "com.nostreka.ai.preview",
  },
  production: { appName: "Nostreka", scheme: "nostreka", id: "com.nostreka.ai" },
} as const;

function resolveAppVariant(value: string | undefined): AppVariant {
  switch (value) {
    case "development":
    case "preview":
    case "production":
      return value;
    case undefined:
      return "production";
    default:
      throw new Error("APP_VARIANT must be development, preview, or production.");
  }
}

const variant = VARIANT_CONFIG[APP_VARIANT];
const iosBundleIdentifier = variant.id;
const notificationsEnabled = !isIosPersonalTeamBuild && repoEnv.NOSTREKA_IOS_NOTIFICATIONS === "1";
const notificationBundleId =
  repoEnv.NOSTREKA_IOS_NOTIFICATION_BUNDLE_ID?.trim() || `${iosBundleIdentifier}.notifications`;
const notificationGroup = `$(AppIdentifierPrefix)${repoEnv.NOSTREKA_IOS_NOTIFICATION_KEYCHAIN_GROUP?.trim() || notificationBundleId}`;
const apnsEnvironment = APP_VARIANT === "development" ? "development" : "production";
const brandFont = "./assets/fonts/SchibstedGrotesk-Variable.ttf";
const adaptiveIcon = {
  backgroundColor: "#e4edff",
  foregroundImage: "./assets/android-icon-foreground.png",
  monochromeImage: "./assets/android-icon-mark.png",
};

const dmSansFonts = {
  regular: "@expo-google-fonts/dm-sans/400Regular/DMSans_400Regular.ttf",
  medium: "@expo-google-fonts/dm-sans/500Medium/DMSans_500Medium.ttf",
  bold: "@expo-google-fonts/dm-sans/700Bold/DMSans_700Bold.ttf",
} as const;

const mesloFonts = {
  regular: "./assets/fonts/MesloLGS-NF-Regular.ttf",
  bold: "./assets/fonts/MesloLGS-NF-Bold.ttf",
} as const;

const notificationPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "./plugins/withNotificationService.cjs",
  { bundleId: notificationBundleId, group: notificationGroup },
];

const widgetsPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-widgets",
  {
    bundleIdentifier: `${iosBundleIdentifier}.widgets`,
    groupIdentifier: `group.${iosBundleIdentifier}`,
    enablePushNotifications: true,
    // Frequent updates need the iOS entitlement to avoid early throttling.
    frequentUpdates: true,
    enableAndroid: true,
    widgets: [
      {
        name: "SubscriptionUsage",
        displayName: "Subscription usage",
        description: "Subscription quotas from your connected Nostreka AI environments.",
        ios: {
          configuration: {
            title: "Subscription usage",
            description:
              "Both shows Session and Weekly when available. The Lock Screen shows the tightest selected limit.",
            parameters: {
              codexPeriod: {
                title: "Codex limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
              claudePeriod: {
                title: "Claude limits",
                type: "enum",
                default: "auto",
                values: [
                  { name: "Both", value: "auto" },
                  { name: "Session", value: "session" },
                  { name: "Weekly", value: "weekly" },
                ],
              },
            },
          },
          supportedFamilies: [
            "systemSmall",
            "systemMedium",
            "systemLarge",
            "systemExtraLarge",
            "accessoryRectangular",
          ],
        },
        android: {
          minWidth: 250,
          minHeight: 180,
          minResizeWidth: 180,
          minResizeHeight: 130,
          targetCellWidth: 4,
          targetCellHeight: 3,
          resizeMode: "both",
          // The embedded layout renders before first launch; publishing replaces it with stored props.
          initialLayout: "./src/widgets/SubscriptionUsage.android.tsx",
        },
      },
      {
        name: "AgentActivity",
        displayName: "Agent Activity",
        description: "Shows the current state of active Nostreka AI agents.",
        android: null,
        ios: {
          supportedFamilies: ["systemSmall", "systemMedium", "accessoryRectangular"],
          // Embeds the layout so the gallery preview and a new widget render
          // before the app has run once; the app replaces it on publish.
          initialLayout: "./src/widgets/AgentActivityWidget.tsx",
        },
      },
    ],
  },
];

const sharingPlugin: NonNullable<ExpoConfig["plugins"]>[number] = [
  "expo-sharing",
  {
    ios: {
      enabled: iosExtensionsEnabled,
      extensionBundleIdentifier: `${iosBundleIdentifier}.sharing`,
      appGroupId: `group.${iosBundleIdentifier}`,
      activationRule: {
        supportsText: true,
        supportsWebUrlWithMaxCount: 1,
        supportsImageWithMaxCount: 8,
        supportsMovieWithMaxCount: 8,
        supportsFileWithMaxCount: 8,
      },
    },
    android: {
      enabled: true,
      singleShareMimeTypes: ["*/*"],
      multipleShareMimeTypes: ["*/*"],
    },
  },
];

// Match iOS PostScript names on Android so RN and the native composer share fonts before runtime loading.

const microphonePermission = permissionTexts.NSMicrophoneUsageDescription;

const config: ExpoConfig = {
  name: variant.appName,
  slug: "nostreka-mobile",
  platforms: ["ios", "android"],
  scheme: variant.scheme,
  version: repoEnv.NOSTREKA_MOBILE_VERSION ?? repoEnv.T3CODE_MOBILE_VERSION ?? "0.2.0",
  runtimeVersion: {
    // Skip costly fingerprinting on dev launches; preview and production OTAs require matching native projects.
    policy: runtimeVersionPolicy,
  },
  locales: permissionLocales,
  orientation: "portrait",
  icon: "./assets/nostreka.png",
  userInterfaceStyle: "automatic",
  updates: updatesUrl ? { enabled: true, url: updatesUrl } : { enabled: false },
  ios: {
    icon: "./assets/nostreka.png",
    supportsTablet: true,
    requireFullScreen: process.env.T3_SHOWCASE_CAPTURE_BUILD === "1",
    bundleIdentifier: iosBundleIdentifier,
    entitlements: {
      "keychain-access-groups": [
        `$(AppIdentifierPrefix)${iosBundleIdentifier}`,
        ...(notificationsEnabled ? [notificationGroup] : []),
      ],
      ...(notificationsEnabled
        ? { "com.apple.developer.usernotifications.communication": true }
        : {}),
    },
    ...(appleTeamId ? { appleTeamId } : {}),
    ...(!appHost && !clerkHost
      ? {}
      : {
          associatedDomains: [
            ...(clerkHost ? [`applinks:${clerkHost}`, `webcredentials:${clerkHost}`] : []),
            ...(appHost ? [`applinks:${appHost}`] : []),
          ],
        }),
    infoPlist: {
      ...(notificationsEnabled
        ? {
            NotificationAccessGroup: notificationGroup,
            NSUserActivityTypes: ["INSendMessageIntent"],
          }
        : {}),
      UISupportedInterfaceOrientations: [
        "UIInterfaceOrientationPortrait",
        "UIInterfaceOrientationLandscapeLeft",
        "UIInterfaceOrientationLandscapeRight",
      ],
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: true,
      },
      NSLocalNetworkUsageDescription: permissionTexts.NSLocalNetworkUsageDescription,
      // Built with the iOS 27 SDK, only view controllers can hide or style the status bar.
      UIViewControllerBasedStatusBarAppearance: true,
      NSPhotoLibraryAddUsageDescription: permissionTexts.NSPhotoLibraryAddUsageDescription,
      // System picture in picture needs background audio to start and survive outside the app.
      UIBackgroundModes: ["audio"],
      ITSAppUsesNonExemptEncryption: false,
      // Capture builds disable multitasking because iPadOS otherwise ignores orientation requests.
      ...(process.env.T3_SHOWCASE_CAPTURE_BUILD === "1"
        ? {
            "UISupportedInterfaceOrientations~ipad": [
              "UIInterfaceOrientationPortrait",
              "UIInterfaceOrientationPortraitUpsideDown",
              "UIInterfaceOrientationLandscapeLeft",
              "UIInterfaceOrientationLandscapeRight",
            ],
          }
        : {}),
    },
  },
  android: {
    icon: "./assets/nostreka.png",
    package: variant.id,
    ...(repoEnv.T3CODE_ANDROID_GOOGLE_SERVICES_FILE
      ? { googleServicesFile: repoEnv.T3CODE_ANDROID_GOOGLE_SERVICES_FILE }
      : {}),
    adaptiveIcon,
    // JS back dispatch needs RN's Android 16 shim and withAndroidPredictiveBackCompat on Android 13-15.
    predictiveBackGestureEnabled: true,
    // expo-sensors declares this for its pedometer, which the app does not use.
    blockedPermissions: ["android.permission.ACTIVITY_RECOGNITION"],
    intentFilters: appHost
      ? [
          {
            action: "VIEW",
            autoVerify: true,
            data: [{ scheme: "https", host: appHost, pathPrefix: "/threads/" }],
            category: ["BROWSABLE", "DEFAULT"],
          },
        ]
      : [],
  },
  web: {
    favicon: "./assets/nostreka.png",
  },
  plugins: [
    ...(iosExtensionsEnabled ? [] : ["./plugins/withoutIosPersonalTeamCapabilities.cjs"]),
    "expo-asset",
    [
      "expo-font",
      {
        ios: {
          fonts: [
            brandFont,
            dmSansFonts.regular,
            dmSansFonts.medium,
            dmSansFonts.bold,
            mesloFonts.regular,
            mesloFonts.bold,
          ],
        },
        android: {
          fonts: [
            {
              fontFamily: "Schibsted Grotesk",
              fontDefinitions: [{ path: brandFont, weight: 700 }],
            },
            {
              fontFamily: "DMSans-Regular",
              fontDefinitions: [{ path: dmSansFonts.regular, weight: 400 }],
            },
            {
              fontFamily: "DMSans-Medium",
              fontDefinitions: [{ path: dmSansFonts.medium, weight: 500 }],
            },
            {
              fontFamily: "DMSans-Bold",
              // Android picks fallback glyphs (such as Vietnamese) at the requested weight, so bold text
              // asks for 700; the 400 entry lets a relative bold step (Typeface.BOLD) land on 700 too.
              fontDefinitions: [
                { path: dmSansFonts.bold, weight: 400 },
                { path: dmSansFonts.bold, weight: 700 },
              ],
            },
            {
              // One family for both weights, as on iOS, so fontWeight picks the bold file.
              fontFamily: "MesloLGS-NF-Regular",
              fontDefinitions: [
                { path: mesloFonts.regular, weight: 400 },
                { path: mesloFonts.bold, weight: 700 },
              ],
            },
          ],
        },
      },
    ],
    ["expo-secure-store", { faceIDPermission: permissionTexts.NSFaceIDUsageDescription }],
    "expo-sqlite",
    ...(iosExtensionsEnabled
      ? ["./plugins/withShareExtensionDisplayName.cjs", sharingPlugin]
      : !appleTeamId || repoEnv.EAS_BUILD_PLATFORM === "android"
        ? [sharingPlugin]
        : []),
    // Mods run in reverse. Set APNs before widgets default to development, then add the logo after target creation.
    ...(iosExtensionsEnabled ? ["./plugins/withWidgetLogoAsset.cjs", widgetsPlugin] : []),
    [
      "expo-notifications",
      {
        icon: "./assets/android-notification-icon.png",
        color: "#245aea",
        mode: apnsEnvironment,
      },
    ],
    ...(notificationsEnabled ? [notificationPlugin] : []),
    // Gate Clerk here: withoutIosPersonalTeamCapabilities runs too early to strip its entitlement.
    ["@clerk/expo", { theme: "./clerk-theme.json", appleSignIn: iosExtensionsEnabled }],
    "expo-web-browser",
    [
      "expo-quick-actions",
      {
        androidIcons: {
          shortcut_icon: adaptiveIcon,
        },
      },
    ],
    [
      "expo-audio",
      {
        microphonePermission,
        recordAudioAndroid: true,
        enableBackgroundPlayback: true,
        enableBackgroundRecording: false,
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission: permissionTexts.NSCameraUsageDescription,
        microphonePermission,
        barcodeScannerEnabled: true,
        recordAudioAndroid: true,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: false,
        // `false` makes this plugin add RECORD_AUDIO to blockedPermissions, breaking Android dictation.
        microphonePermission,
      },
    ],
    [
      "expo-splash-screen",
      {
        backgroundColor: "#ffffff",
        image: "./assets/splash/welcome-light.png",
        imageWidth: 132,
        dark: { backgroundColor: "#12151b", image: "./assets/splash/welcome-dark.png" },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          minSdkVersion: 24,
          // SDK 58 lacks Kotlin 2.3's runtime-inert annotation. R8 needs explicit InputMerger constructors for widgets.
          extraProguardRules: [
            "-dontwarn kotlin.MustUseReturnValues",
            "-keep class * extends androidx.work.InputMerger { <init>(); }",
          ].join("\n"),
        },
        ios: {
          deploymentTarget: "18.0",
          // AppCheckCore 11.3+ includes Swift and needs module maps for these Objective-C dependencies.
          extraPods: [
            { name: "GoogleUtilities", modular_headers: true },
            { name: "RecaptchaInterop", modular_headers: true },
          ],
        },
      },
    ],
    "./plugins/withIosCocoaPodsUuidCache.cjs",
    // Compile out the unused pedometer to avoid an iOS motion purpose string.
    ["expo-sensors", { motionPermission: false }],
    "./plugins/withAndroidNetworkSecurityConfig.cjs",
    "./plugins/withAndroidGradleHeap.cjs",
    "./plugins/withAndroidInputBackground.cjs",
    "./plugins/withAndroidModernPopupMenu.cjs",
    "./plugins/withAndroidModernAlertDialog.cjs",
    "./plugins/withAndroidPredictiveBackCompat.cjs",
    // MainActivity mods run in reverse order; extend the tablet-orientation override.
    "./plugins/withAndroidWindowDisplayMetrics.cjs",
    "./plugins/withAndroidTabletOrientation.cjs",
    "./plugins/withAndroidFreshLaunchIntent.cjs",
  ],
  extra: {
    appVariant: APP_VARIANT,
    iosPersonalTeamBuild: isIosPersonalTeamBuild,
    iosExtensionsEnabled,
    notificationEnvironment: notificationsEnabled ? apnsEnvironment : null,
    relay: {
      url: notificationsEnabled ? null : (repoEnv.T3CODE_RELAY_URL ?? null),
    },
    clerk: {
      publishableKey: repoEnv.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? null,
      jwtTemplate: repoEnv.EXPO_PUBLIC_CLERK_JWT_TEMPLATE ?? null,
    },
    // Clerk reads these exact names at prebuild. Omit unset values: manifest null becomes truthy {}.
    EXPO_PUBLIC_CLERK_GOOGLE_WEB_CLIENT_ID: repoEnv.EXPO_PUBLIC_CLERK_GOOGLE_WEB_CLIENT_ID,
    EXPO_PUBLIC_CLERK_GOOGLE_IOS_CLIENT_ID: repoEnv.EXPO_PUBLIC_CLERK_GOOGLE_IOS_CLIENT_ID,
    EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID: repoEnv.EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID,
    EXPO_PUBLIC_CLERK_GOOGLE_IOS_URL_SCHEME: repoEnv.EXPO_PUBLIC_CLERK_GOOGLE_IOS_URL_SCHEME,
    observability: {
      tracesUrl: repoEnv.EXPO_PUBLIC_OTLP_TRACES_URL ?? "https://api.axiom.co/v1/traces",
      tracesDataset: repoEnv.EXPO_PUBLIC_OTLP_TRACES_DATASET ?? null,
      tracesToken: repoEnv.EXPO_PUBLIC_OTLP_TRACES_TOKEN ?? null,
    },
    eas: {
      observe: { endpointUrl: observeEndpointUrl },
    },
  },
  experiments: {
    // Metro only runs babel-plugin-react-compiler when this is set; see src/reactCompilerCoverage.test.ts.
    reactCompiler: true,
  },
};

export default config;
