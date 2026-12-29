import { describe, expect, it } from "vite-plus/test";
import {
  filterTopicSections,
  foldTopicText,
  reorderIds,
  SPACE_ONLY_FILTER,
  type SpaceTopicsResponse,
} from "./spaceTopics";

const sampleData: Pick<SpaceTopicsResponse, "spaceId" | "areas" | "topics"> = {
  spaceId: "space-ops",
  areas: [
    {
      id: "area-backups",
      category: "current",
      title: "Kopie zapasowe",
      description: "Gdzie trafiają kopie i jak odzyskać dane.",
      sortOrder: 0,
      origin: "caretaker",
      manualTitle: false,
      manualDescription: false,
      manualOrder: false,
      updatedAt: "2026-12-28T10:00:00Z",
    },
    {
      id: "area-history",
      category: "history",
      title: "Zakończone migracje",
      description: "Starsze wdrożenia i archiwum.",
      sortOrder: 0,
      origin: "caretaker",
      manualTitle: false,
      manualDescription: false,
      manualOrder: false,
      updatedAt: "2026-12-28T10:00:00Z",
    },
  ],
  topics: [
    {
      id: "t-space",
      areaId: "area-backups",
      category: "current",
      title: "Do decyzji",
      description: "Otwarte pytania o źródła kopii.",
      targetSpaceId: "space-ops",
      targetProjectName: null,
      targetItemId: "item-1",
      targetPath: "to-decide.md",
      available: true,
      revisionId: "rev-1",
      sortOrder: 0,
      origin: "user",
      manualTitle: true,
      manualDescription: true,
      manualPlacement: true,
      manualOrder: false,
      updatedAt: "2026-12-28T10:00:00Z",
    },
    {
      id: "t-mail",
      areaId: "area-backups",
      category: "current",
      title: "Odtwarzanie poczty",
      description: "Jak przywrócić skrzynkę z kopii.",
      targetSpaceId: "proj-mail",
      targetProjectName: "mail-app",
      targetItemId: "item-2",
      targetPath: "mail-backup.md",
      available: true,
      revisionId: "rev-2",
      sortOrder: 1,
      origin: "caretaker",
      manualTitle: false,
      manualDescription: false,
      manualPlacement: false,
      manualOrder: false,
      updatedAt: "2026-12-28T10:00:00Z",
    },
    {
      id: "t-old",
      areaId: "area-history",
      category: "history",
      title: "Łączenie skrzynek",
      description: "Stara migracja poczty.",
      targetSpaceId: "proj-mail",
      targetProjectName: "mail-app",
      targetItemId: "item-3",
      targetPath: "old-mail.md",
      available: true,
      revisionId: "rev-3",
      sortOrder: 0,
      origin: "caretaker",
      manualTitle: false,
      manualDescription: false,
      manualPlacement: false,
      manualOrder: false,
      updatedAt: "2026-12-28T10:00:00Z",
    },
  ],
};

describe("spaceTopics helpers", () => {
  it("folds Polish diacritics including ł -> l", () => {
    expect(foldTopicText("Łączenie źródeł i żółć")).toBe("laczenie zrodel i zolc");
  });

  it("filters by Space only and by specific project", () => {
    const spaceOnly = filterTopicSections(sampleData, "current", SPACE_ONLY_FILTER, "");
    expect(spaceOnly).toHaveLength(1);
    expect(spaceOnly[0]?.topics.map((t) => t.id)).toEqual(["t-space"]);

    const mailOnly = filterTopicSections(sampleData, "current", "proj-mail", "");
    expect(mailOnly).toHaveLength(1);
    expect(mailOnly[0]?.topics.map((t) => t.id)).toEqual(["t-mail"]);
  });

  it("matches diacritics-insensitively in current and history categories", () => {
    const currentHit = filterTopicSections(sampleData, "current", "", "zrodla");
    expect(currentHit[0]?.topics.map((t) => t.id)).toEqual(["t-space"]);

    const historyHit = filterTopicSections(sampleData, "history", "", "laczenie");
    expect(historyHit[0]?.topics.map((t) => t.id)).toEqual(["t-old"]);
  });

  it("reorders IDs up and down and ignores out-of-bounds moves", () => {
    expect(reorderIds(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(reorderIds(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(reorderIds(["a", "b"], "a", -1)).toBeNull();
    expect(reorderIds(["a", "b"], "b", 1)).toBeNull();
  });
});
