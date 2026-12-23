import {
  createMobileThemeVariables,
  DEFAULT_MOBILE_THEME_ID,
  getMobileThemeColors as sharedColors,
  getMobileThemeVariables as sharedVariables,
} from "@t3tools/shared/mobileTheme";
import { landscapePalette } from "../nostreka/landscapePalette.ts";

export * from "@t3tools/shared/mobileTheme";

export function getMobileThemeColors(...args: Parameters<typeof sharedColors>) {
  const [id, appearance] = args;
  const colors = sharedColors(...args);
  if (id !== DEFAULT_MOBILE_THEME_ID) return colors;
  const { paper, text, muted, accent, surface, quiet, rim, night, danger } = landscapePalette(
    appearance === "dark",
  );
  return {
    ...colors,
    canvas: paper,
    chrome: paper,
    toolbar: paper,
    toolbarForeground: text,
    toolbarBorder: rim,
    toolbarControlHover: surface,
    surface: quiet,
    surfaceRaised: quiet,
    surfaceOverlay: quiet,
    text,
    textMuted: muted,
    border: rim,
    input: rim,
    focus: accent,
    accent,
    secondary: surface,
    secondaryForeground: text,
    muted: surface,
    mutedForeground: muted,
    placeholder: muted,
    secondaryLabel: muted,
    iconMuted: muted,
    errorForeground: danger,
    accentSurface: surface,
    accentSurfaceForeground: text,
    messageAction: accent,
    messageActionForeground: night ? paper : "#ffffff",
    messageSurface: surface,
    messageForeground: text,
    codeBackground: surface,
    codeForeground: text,
    sidebar: paper,
    sidebarForeground: text,
    sidebarMutedForeground: muted,
    sidebarRowHover: quiet,
    sidebarRowActive: surface,
    sidebarBorder: rim,
  };
}

export function getMobileThemeVariables(...args: Parameters<typeof sharedVariables>) {
  const [id, appearance, overrides] = args;
  if (id !== DEFAULT_MOBILE_THEME_ID) return sharedVariables(...args);
  const c = getMobileThemeColors(id, appearance);
  return {
    ...createMobileThemeVariables(c, appearance, c.secondary, [
      c.messageAction,
      c.messageActionForeground,
    ]),
    "--color-md-blockquote-border": c.accent,
    "--color-md-hr": c.textMuted,
    ...overrides,
  };
}
