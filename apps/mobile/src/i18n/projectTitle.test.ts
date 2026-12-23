import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { getGT, getMessages, initializeGT } from "gt-react-native/testing";
import { expect, it } from "vite-plus/test";

import folderNames from "./folderNames.en.json";
import { displayProjectTitle, resolveProjectTitle } from "./projectTitle";
import pl from "./translations/pl.json";

it.each([
  { locale: "en", project: { title: "No project", isScratch: true }, shown: "No folder" },
  { locale: "pl", project: { title: "No project", isScratch: true }, shown: "Bez folderu" },
  // A folder's own name stays, also when it looks like the server's.
  { locale: "pl", project: { title: "No project" }, shown: "No project" },
  { locale: "pl", project: { title: "nostreka", isScratch: true }, shown: "nostreka" },
] as const)("shows $project as $shown in $locale", async ({ locale, project, shown }) => {
  initializeGT({ defaultLocale: "en-US", locale, translations: { en: folderNames, pl } });
  expect(displayProjectTitle(project, await getGT())).toBe(shown);
  expect(resolveProjectTitle(project, await getMessages())).toBe(shown);
});

it.each([
  "features/files/ThreadFilesRouteScreen.tsx",
  "features/projects/AddProjectScreen.tsx",
  "features/prompt-links/newTaskPromptLink.ts",
  "features/review/useReviewSections.ts",
  "features/settings/SettingsProjectOverviewRouteScreen.tsx",
  "features/settings/components/IssueTrackerSection.tsx",
  "features/terminal/ThreadTerminalRouteScreen.tsx",
  "features/threads/DraftThreadHeader.tsx",
  "features/threads/NewTaskRouteScreen.tsx",
  "features/threads/ThreadRouteScreen.tsx",
  "features/threads/git/GitOverviewSheet.tsx",
  "features/threads/thread-list-items.tsx",
])("%s shows no title straight from the server", (file) => {
  const source = NodeFS.readFileSync(NodePath.resolve(import.meta.dirname, "..", file), "utf8");
  const raw = source
    .split("\n")
    // `projectTitle` is the name an icon is drawn from.
    .filter((line) => !line.includes("projectTitle={"))
    .filter((line) => /(?:[pP]roject|existing|member)\??\.title\b/.test(line));
  expect(raw).toEqual([]);
});
