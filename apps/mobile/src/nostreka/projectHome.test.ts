import { expect, it, vi } from "vite-plus/test";
import { makeThreadShellFixture } from "../test-fixtures";
import { timelineRow } from "./shell";
import { readProjectFiles } from "./projectFiles";
import { nostrekaTetClient as tet } from "./tetClient";
import {
  assignedConversations,
  lacksConversations,
  firstParagraph,
  projectGroups,
  projectConversations,
} from "./projectHome";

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
  expect(
    projectGroups(projects, "zolTa wiata farbe", [], compare).matches?.map((p) => p.id),
  ).toEqual(["a"]);
});

it("shows only the first written paragraph below a status heading", () => {
  expect(firstParagraph("# Wiata\r\n\r\nDrewno zamówione.\r\nCzekamy.\r\n\r\nHistoria")).toBe(
    "Drewno zamówione.\nCzekamy.",
  );
});

it("keeps a returning question open, and finds the latest conversation even if archived", () => {
  const row = (title: string, month: number, extra: Parameters<typeof makeThreadShellFixture>[0]) =>
    timelineRow(
      makeThreadShellFixture({
        title,
        latestUserMessageAt: new Date(Date.UTC(2026, month)).toISOString(),
        ...extra,
      }),
      () => "live",
    );
  const groups = projectConversations([
    row("done", 3, { settledOverride: "settled" }),
    row("active", 4, {}),
    row("filed", 6, { archivedAt: "2026-07-02T00:00:00Z" }),
    row("question", 1, { settledOverride: "settled", hasPendingApprovals: true }),
  ]);
  expect(groups.open.map((r) => r.thread.title)).toEqual(["question", "active"]);
  expect(groups.closed.map((r) => r.thread.title)).toEqual(["filed", "done"]);
  expect(groups.latest?.thread.title).toBe("filed");
});

it("finds old pinned files in pin order, including a delivery from the parent Space, and only the root status", async () => {
  const hit = (path: string, day: number) => ({
    kind: "file",
    collection: "folder",
    spaceId: "shed",
    spaceName: "Wiata",
    itemId: path,
    name: path,
    path,
    revisionId: "r",
    match: { kind: "recent", text: path },
    updatedAt: new Date(Date.UTC(2026, 1, day)).toISOString(),
  });
  const read = vi.spyOn(tet, "call");
  try {
    read
      .mockResolvedValueOnce({
        items: [hit("budget.md", 8), hit("old/status.md", 7), hit("plan.md", 6)],
        nextOffset: 3,
        incomplete: false,
      })
      .mockResolvedValueOnce({
        items: [
          hit("status.md", 5),
          { ...hit("bill.pdf", 3), spaceId: "garden", collection: "delivery" },
        ],
        nextOffset: null,
        incomplete: true,
      });
    const result = await readProjectFiles(
      "shed",
      ["bill.pdf", "plan.md"],
      new AbortController().signal,
    );
    expect(result.items.map((file) => file.name)).toEqual([
      "bill.pdf",
      "plan.md",
      "budget.md",
      "old/status.md",
      "status.md",
    ]);
    expect(result.items[0]?.spaceId).toBe("garden");
    expect(result.status?.name).toBe("status.md");
    expect(result.latest?.name).toBe("budget.md");
    expect(result.incomplete).toBe(true);

    const page = { items: [hit("plan.md", 6)], nextOffset: null };
    const pins = ["plan.md", "deleted.pdf", "proof.pdf"];
    // A file kept with a statement is in neither a folder nor a delivery.
    const saved = { ...hit("proof.pdf", 2), spaceId: "garden", collection: "saved" };
    read.mockResolvedValueOnce({ ...page, items: [...page.items, saved], incomplete: false });
    const whole = await readProjectFiles("shed", pins, new AbortController().signal);
    expect(whole).toMatchObject({ incomplete: false, gone: ["deleted.pdf"] });
    expect(whole.items.map((file) => file.name)).toEqual(["plan.md", "proof.pdf"]);
    read.mockResolvedValueOnce({ ...page, incomplete: true });
    expect(await readProjectFiles("shed", pins, new AbortController().signal)).toMatchObject({
      incomplete: true,
      gone: [],
    });
  } finally {
    read.mockRestore();
  }
});

it("counts the conversations Tet started for this project, apart from the caretaker and unplaced threads", () => {
  const ref = (threadId: string) => ({ environmentId: "pc", threadId });
  const placed = (threadId: string) => ({
    ref: ref(threadId),
    spaceId: "garden",
    projectId: "shed",
  });
  const selected = assignedConversations(
    [
      { ...placed("tet"), hiddenHelper: true, helper: { added: false } },
      { ...placed("care"), hiddenHelper: "caretaker" },
      placed("moved"),
      { ...placed("other"), projectId: "other" },
      { ref: ref("unassigned"), spaceId: "garden" },
    ],
    new Set(["shed"]),
    (_, id) => (id === "moved" ? undefined : { id: "shed", parentId: "garden" }),
  );
  expect(selected.filter((item) => !item.caretaker).map((item) => item.threadId)).toEqual(["tet"]);
});

it("takes a thread missing from a fully read computer for deleted, and warns only when it could not look", () => {
  const missing = [{ environmentId: "pc" }];
  const look = (live: boolean, failed: boolean, known = true) =>
    lacksConversations(missing, { known: () => known, live: () => live, failed });
  expect(look(true, false)).toBe(false);
  expect(look(true, true)).toBe(true);
  expect(look(false, false)).toBe(true);
  expect(look(false, false, false)).toBe(false);
});
