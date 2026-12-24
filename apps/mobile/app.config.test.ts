import { afterEach, expect, it, vi } from "vite-plus/test";

import gtConfig from "./gt.config.json";
import { permissionTexts } from "./permissionTexts.ts";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({
    APP_VARIANT: process.env.APP_VARIANT,
    NOSTREKA_IOS_APPLE_TEAM_ID: process.env.NOSTREKA_IOS_APPLE_TEAM_ID,
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined, teamId?: string) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  vi.stubEnv("NOSTREKA_IOS_APPLE_TEAM_ID", teamId);
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.nostreka.ai"],
  ["production", "com.nostreka.ai"],
  ["preview", "com.nostreka.ai.preview"],
  ["development", "com.nostreka.ai.dev"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    `$(AppIdentifierPrefix)${identifier}`,
  ]);
  expect(config.android?.package).toBe(identifier);
  expect(config.ios?.appleTeamId).toBeUndefined();
  expect(config.extra?.iosPersonalTeamBuild).toBe(true);
  expect(config.ios?.associatedDomains).toBeUndefined();
  expect(config.android?.intentFilters).toEqual([]);
  expect(config.updates).toEqual({ enabled: false });
  expect(config.extra?.eas?.projectId).toBeUndefined();
});

it("keeps the signed App Store build on the existing single-target profile by default", async () => {
  const config = await loadConfig("production", "2EWK24Z876");
  expect(config.version).toBe("0.2.0");
  expect(config.ios?.appleTeamId).toBe("2EWK24Z876");
  expect(config.ios?.bundleIdentifier).toBe("com.nostreka.ai");
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    "$(AppIdentifierPrefix)com.nostreka.ai",
  ]);
  expect(config.extra?.iosPersonalTeamBuild).toBe(false);
  const plugins = config.plugins?.map((plugin) =>
    typeof plugin === "string" ? plugin : plugin[0],
  );
  expect(plugins).not.toContain("expo-widgets");
  expect(plugins).not.toContain("expo-sharing");
  expect(config.plugins).toContainEqual([
    "@clerk/expo",
    expect.objectContaining({ appleSignIn: false }),
  ]);
  expect(config.plugins).toContainEqual([
    "expo-notifications",
    expect.objectContaining({ mode: "production" }),
  ]);
});

it("explains every permission in every language of the app", async () => {
  const locales = (await loadConfig("production")).locales as Record<
    string,
    { readonly ios: Record<string, string> }
  >;
  const folders = gtConfig.locales.map((locale) => (locale === "zh" ? "zh-Hans" : locale));
  expect(Object.keys(locales).sort()).toEqual(["en", ...folders].sort());
  for (const folder of folders) {
    const texts = locales[folder]!.ios;
    expect(Object.keys(texts).sort()).toEqual(Object.keys(permissionTexts).sort());
    for (const [key, english] of Object.entries(permissionTexts))
      expect(texts[key]).not.toBe(english);
  }
});
