# Nostreka Mobile (`apps/mobile`)

Expo / React Native mobile client for [Nostreka AI](https://github.com/nostreka/nostreka) and [Seszat](https://github.com/nostreka/seszat) hosts.

> [!NOTE]
> Nostreka Mobile is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code), developed independently by Nostreka under the [MIT License](../../LICENSE). This guide covers building the app from source.

## Quickstart

> [!NOTE]
> This app uses custom native modules, so Expo Go is not supported. Use an Expo Dev Client or a local native build.

The app defines three variants in [`app.config.ts`](./app.config.ts):

- `development`: Expo dev client (`Nostreka Dev`, bundle ID `com.nostreka.ai.dev`, scheme `nostreka-dev`)
- `preview`: internal preview build (`Nostreka Preview`, bundle ID `com.nostreka.ai.preview`, scheme `nostreka-preview`)
- `production`: release build (`Nostreka`, bundle ID `com.nostreka.ai`, scheme `nostreka`)

Run the commands below from `apps/mobile`.

Public build configuration belongs in the repository-root `.env` or `.env.local` (never commit secrets). See [`../../.env.example`](../../.env.example).

## Local development

Install dependencies from the repository root (`pnpm install`), then build and run on iOS or Android:

```bash
# Local iOS dev client (Expo prebuild + run)
vp run ios:dev

# Local Android dev client (Expo prebuild + run)
vp run android:dev
```

Once a compatible dev client is installed on your simulator, emulator or device, start Metro:

```bash
vp run dev:client
```

If Metro's transform cache becomes stale (for example after changing a native or Uniwind dependency patch), clear it once:

```bash
vp run dev:client:reset
```

After changing a native dependency patch on iOS, rerun CocoaPods before rebuilding an existing `ios/` project.

## Personal Team and Release builds (iOS)

Without `NOSTREKA_IOS_APPLE_TEAM_ID` (or with `T3CODE_IOS_PERSONAL_TEAM=1`), `app.config.ts` creates a reduced-capability Personal Team build that omits widget/share extensions, push entitlements and Sign in with Apple.

### Encrypted iPhone notifications

Set `NOSTREKA_IOS_NOTIFICATIONS=1` and `NOSTREKA_IOS_APPLE_TEAM_ID` before prebuild. Leave `NOSTREKA_IOS_EXTENSIONS` unset for a build without widgets or sharing. Sign and export both targets with the same team, version and build number.

- `Nostreka` (`com.nostreka.ai`) needs Push Notifications (`aps-environment` set to `production` for distribution), `com.apple.developer.usernotifications.communication` and Keychain groups `$(AppIdentifierPrefix)com.nostreka.ai` and `$(AppIdentifierPrefix)com.nostreka.ai.notifications`. The app declares `INSendMessageIntent` in `NSUserActivityTypes`.
- `NostrekaNotifications` (`com.nostreka.ai.notifications`) needs its own provisioning profile and only the shared Keychain group `$(AppIdentifierPrefix)com.nostreka.ai.notifications`. Include the embedded extension in the export profile map. Keep the Connect profile in the app-only group. Only the notification key uses `AfterFirstUnlockThisDeviceOnly` in the shared group.

For other variants the extension ID defaults to the app ID plus `.notifications`. Override it with `NOSTREKA_IOS_NOTIFICATION_BUNDLE_ID` and the shared group suffix with `NOSTREKA_IOS_NOTIFICATION_KEYCHAIN_GROUP` (without the App ID prefix). The `development` variant uses sandbox APNs.

### Local builds

Build a standalone Release app that runs without Metro:

```bash
vp run ios:release
```

Build the local preview variant:

```bash
vp run ios:preview
```

Inspect the resolved Expo config for a variant:

```bash
vp run config:dev
vp run config:preview
vp run config:prod
```

## Testing and static checks

Run the mobile unit and React tests:

```bash
vp run test
```

Run static checks for native Swift / Kotlin code (requires SwiftLint / ktlint / detekt from `Brewfile` when running locally):

```bash
node ../../scripts/mobile-native-static-check.ts
```

## EAS builds

Preview and production variants use Expo fingerprinting so OTA updates target matching native builds; `development` uses `appVersion` unless `MOBILE_VERSION_POLICY` overrides it.

```bash
vp run eas:ios:dev
vp run eas:ios:preview
vp run eas:ios:prod

vp run eas:android:dev
vp run eas:android:preview
vp run eas:android:prod
```
