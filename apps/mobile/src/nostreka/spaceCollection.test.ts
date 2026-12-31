import type { FileRef } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  collectEntries,
  collectionRows,
  folderEntry,
  movableFiles,
  searchEntries,
  toggleSelected,
  type SavedItem,
} from "./spaceCollection";
import type { SpaceFile } from "./spaceFiles";

const DAY = new Date(2026, 4, 12, 12).getTime();
const file = (path: string, more: Partial<SpaceFile> = {}): SpaceFile => ({
  kind: "file",
  name: path.split("/").at(-1)!,
  path,
  size: 1,
  mtimeMs: DAY,
  mime: "",
  revisionId: `r-${path}`,
  ...more,
});
const item = (
  id: string,
  title: string,
  origin: FileRef["origin"],
  more: Partial<SavedItem> & { delivery?: FileRef["delivery"] } = {},
): SavedItem => {
  const { delivery = "unknown", ...rest } = more;
  const spaceId = rest.spaceId ?? "home";
  return {
    id,
    title,
    spaceId,
    kind: "file",
    revisionId: `${id}-2`,
    createdAt: new Date(DAY).toISOString(),
    fileRef: {
      version: 1,
      spaceId,
      itemId: id,
      revisionId: `${id}-2`,
      currentRevisionId: `${id}-2`,
      origin,
      delivery,
    },
    versions: [{ id: `${id}-2`, name: title, createdAt: new Date(DAY).toISOString() }],
    ...rest,
  };
};
const collect = (more: Partial<Parameters<typeof collectEntries>[0]>) =>
  collectEntries({
    spaceId: "home",
    projects: new Map([["shed", "Budowa wiaty"]]),
    files: [],
    complete: true,
    library: [],
    documents: [],
    ...more,
  });

it("shows a file once and keeps every delivered one", () => {
  const library = [
    item("a", "docs/plan.pdf", "file"),
    item("gone", "docs/gone.pdf", "file"),
    // A delivery can say that it is a file, and no folder listing speaks for it.
    item("sent", "oferta.pdf", "file", { delivery: "confirmed" }),
    item("note", "Notatka", "saved", { kind: "note" }),
    item("shed-md", "plan.md", "file", { kind: "note", spaceId: "shed" }),
    item("shed-old", "rysunki/dach.md", "file", { kind: "note", spaceId: "shed" }),
    item("other", "obcy.pdf", "saved", { spaceId: "elsewhere" }),
  ];
  const documents = [
    { spaceId: "shed", name: "plan.md", revisionId: "newer", updatedAt: "2026-05-13T10:00:00Z" },
    { spaceId: "home", name: "docs/plan.pdf", revisionId: "x", updatedAt: "2026-05-13T10:00:00Z" },
  ];
  const files = [file("docs/plan.pdf", { itemId: "a" })];
  const listed = (complete: boolean) =>
    collect({ files, library, documents, complete }).map(({ source, name, folder }) =>
      [source, folder, name].join(":"),
    );
  expect(listed(true)).toEqual([
    "document::plan.md",
    "library:rysunki:dach.md",
    "library::oferta.pdf",
    "folder:docs:plan.pdf",
  ]);
  // Without the whole folder, the library is the only one to know the file.
  expect(listed(false)).toContain("library:docs:gone.pdf");
});

it("finds every word in names, paths, earlier names and projects", () => {
  const earlier = [
    { id: "a-2", name: "Regały.xlsx", createdAt: "" },
    { id: "a-1", name: "Półki Vallejo.xlsx", createdAt: "" },
  ];
  const entries = collect({
    files: [
      file("Oferty/Żółty tartak.pdf".normalize("NFD")),
      file("Regały.xlsx", { itemId: "a" }),
      file("inne.txt"),
    ],
    library: [item("a", "Regały.xlsx", "file", { versions: earlier })],
    documents: [{ spaceId: "shed", name: "koszty.md", revisionId: "k", updatedAt: "" }],
  });
  const find = (query: string) =>
    searchEntries(entries, query).map(({ name }) => name.normalize("NFC"));
  expect(find("TARTAK oferty")).toEqual(["Żółty tartak.pdf"]);
  expect(find("zolty")).toEqual(["Żółty tartak.pdf"]);
  expect(find("vallejo polki")).toEqual(["Regały.xlsx"]);
  expect(find("wiaty koszty")).toEqual(["koszty.md"]);
  expect(find("tartak regały")).toEqual([]);
});

it("folds three images of one place and day, and keeps the series when a new one arrives", () => {
  const photo = (n: number, folder = "Zdjęcia", at = DAY) =>
    folderEntry("home", file(`${folder}/${n}.jpg`, { mtimeMs: at + n }));
  const shots = [photo(3), photo(2), photo(1)];
  const [series, ...rest] = collectionRows([...shots, photo(9, "Inne"), photo(8, "Inne")]);
  expect(series).toMatchObject({ kind: "series", entries: shots });
  expect(rest.map((row) => row.kind)).toEqual(["file", "file"]);
  expect(collectionRows([photo(4), ...shots])[0]?.key).toBe(series?.key);
  const yesterday = photo(1, "Zdjęcia", DAY - 86_400_000);
  expect(collectionRows([photo(3), photo(2), yesterday]).map((row) => row.kind)).toEqual([
    "file",
    "file",
    "file",
  ]);
});

it("keeps the picked revision and moves only files of the Space's own folder", () => {
  const picked = folderEntry("home", file("a.pdf", { revisionId: "old" }));
  const selection = toggleSelected(null, picked);
  expect(movableFiles(selection, "home").map(({ revisionId }) => revisionId)).toEqual(["old"]);
  const [sent] = collect({ library: [item("sent", "b.pdf", "saved")] });
  // A search of all Spaces can pick a file with the same path elsewhere.
  const mixed = [sent!, folderEntry("other", file("a.pdf"))].reduce(toggleSelected, selection);
  expect(mixed?.size).toBe(3);
  expect(movableFiles(mixed!, "home").map(({ revisionId }) => revisionId)).toEqual(["old"]);
  // The same file read again still counts as picked.
  expect(toggleSelected(selection, folderEntry("home", file("a.pdf"))).size).toBe(0);
});
