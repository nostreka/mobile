import { expect, it } from "vite-plus/test";
import { firstParagraph, projectGroups } from "./projectHome";

const compare = new Intl.Collator("pl", { numeric: true }).compare;
const projects = [
  ...Array.from({ length: 40 }, (_, i) => ({
    id: String(i),
    name: "Projekt " + i,
    activityAt: new Date(2026, 0, i + 1).toISOString(),
  })),
  { id: "p", name: "Łąka", pinned: true },
  { id: "a", name: "Wiata", description: "Zamówić żółtą farbę", archived: true, pinned: true },
];

it("keeps projects without tasks and ranks conversations together with file and creation dates", () => {
  const groups = projectGroups(
    projects,
    "",
    [
      { projectId: "2", time: Date.UTC(2026, 5) },
      { projectId: "2", time: Date.UTC(2025, 5) },
      { projectId: "39", time: Date.UTC(2025, 5) },
      { projectId: "p", time: Date.UTC(2026, 6) },
      { projectId: "a", time: Date.UTC(2026, 7) },
    ],
    compare,
  );
  expect(groups.pinned.map((p) => p.id)).toEqual(["p"]);
  expect(groups.recent.map((p) => p.id)).toEqual(["2", "39", "38", "37", "36"]);
  expect(groups.all).toHaveLength(41);
  expect(groups.all.indexOf(projects[2]!)).toBeLessThan(groups.all.indexOf(projects[10]!));
  expect(groups.archive.map((p) => p.id)).toEqual(["a"]);
});

it("searches all names and archived descriptions without Polish marks", () => {
  expect(projectGroups(projects, " LAKA ", [], compare).matches?.map((p) => p.id)).toEqual(["p"]);
  expect(projectGroups(projects, "zolTa farbe", [], compare).matches?.map((p) => p.id)).toEqual([
    "a",
  ]);
});

it("shows only the first written paragraph below a status heading", () => {
  expect(firstParagraph("# Wiata\r\n\r\nDrewno zamówione.\r\nCzekamy.\r\n\r\nHistoria")).toBe(
    "Drewno zamówione.\nCzekamy.",
  );
});
