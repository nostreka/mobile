import type { Preferences } from "../persistence/mobile-preferences";

/**
 * T3 Code screens and commands Nostreka does not offer (t3-features.md in the nostreka Space says
 * why). T3's code stays, so upstream still merges. Tabs, Settings, the command palette and links
 * ask here. A page that works for some computers only is not listed: its entry checks permissions.
 */
const LEFT_OUT: ReadonlySet<string> = new Set([
  // Tabs
  "pullRequests",
  "issues",
  // Pages. Links to pull requests and issues open in the browser.
  "PullRequest",
  "Issue",
  "WorkflowRun",
  "SettingsLabs",
  "PullRequestRoutingSettings",
  // Two tabs are left beside Settings, so there is nothing to arrange.
  "SettingsNavigation",
  // Project grouping. Language has its own row.
  "SettingsOrganization",
  "SettingsProjectGrouping",
  // It arranges T3's thread rows, which no list shows.
  "SettingsThreadRows",
  // T3 account and T3 Connect
  "SettingsAuth",
  "SettingsWaitlist",
  // Commands
  "threadRows",
  "toggleBoringSidebar",
  "triage",
]);

/** Saved on the pages above, where nobody could change them back. They stay stored. */
const LEFT_OUT_PREFERENCES = [
  "navigationTabOrder",
  "hiddenNavigationTabs",
  "sharedSlotTab",
  "projectGroupingEnabled",
  "projectGroupingMode",
  "workingShelfEnabled",
  "useLastProjectForNewThreads",
  "boringSidebarEnabled",
  "labsWarningAccepted",
  // Not `threadRowLayoutSetAt`: without it a layout set by an agent is adopted again and again.
  "threadRowLayout",
  "threadSwipes",
] as const satisfies ReadonlyArray<keyof Preferences>;

export function isLeftOut(name: string): boolean {
  return LEFT_OUT.has(name);
}

/** Link paths of the screens on offer. A link to any other opens "Route not found". */
export function offeredScreens<Screens extends object>(screens: Screens): Screens {
  return Object.fromEntries(
    Object.entries(screens).filter(([name]) => !isLeftOut(name)),
  ) as Screens;
}

export function offeredPreferences(preferences: Preferences): Preferences {
  const offered: { -readonly [Key in keyof Preferences]: Preferences[Key] } = { ...preferences };
  for (const key of LEFT_OUT_PREFERENCES) delete offered[key];
  return offered;
}
