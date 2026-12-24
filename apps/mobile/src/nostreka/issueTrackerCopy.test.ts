import { getMessages, initializeGT } from "gt-react-native/testing";
import { expect, it } from "vite-plus/test";

import folderNames from "../i18n/folderNames.en.json";
import pl from "../i18n/translations/pl.json";
import { trackerScopeMenuTitle, trackerScopesFooter } from "./issueTrackerCopy";

it.each([
  ["pl", "Linear", "team", "Wybierz jeden lub więcej zespołów Linear dla", "Zespół Linear dla app"],
  ["pl", "Jira", "project", "Wybierz jeden lub więcej projektów Jira dla", "Projekt Jira dla app"],
  ["en", "Linear", "team", "Pick one or more Linear teams for each folder.", "Linear team for app"],
  [
    "en",
    "Jira",
    "project",
    "Pick one or more Jira projects for each folder.",
    "Jira project for app",
  ],
  ["en", "Other", "board", "Pick one or more Other boards for each folder.", "Other board for app"],
])("names the scopes in %s for %s", async (locale, displayName, scopeNoun, footer, title) => {
  initializeGT({ defaultLocale: "en-US", locale, translations: { en: folderNames, pl } });
  const m = await getMessages();
  const tracker = { displayName, scopeNoun };
  expect(trackerScopesFooter(tracker, m)).toContain(footer);
  expect(trackerScopeMenuTitle(tracker, "app", m)).toBe(title);
});
