import type { SelectedFile } from "./selectedFiles";
import { readFileRef } from "@t3tools/contracts";
import { filePreviewKind, hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import type { LibraryItem } from "./fileRef";
import { parentPath, type SpaceFile } from "./spaceFiles";

/** What the home's `library` sends: saved versions of files, newest first. */
export interface SavedItem extends LibraryItem {
  readonly title: string;
  readonly revisionId: string;
  readonly createdAt: string;
  /** The projects of the conversations that delivered it. The file itself stays in its Space. */
  readonly projectIds?: readonly string[];
}

export interface RecentDocument {
  readonly spaceId: string;
  readonly name: string;
  readonly revisionId: string;
  readonly updatedAt: string;
}

export interface FileMatch {
  readonly kind: "recent" | "name" | "path" | "previousName" | "statement" | "message" | "content";
  readonly text: string;
  readonly ref?: { source: string; environmentId: string; threadId: string; messageId: string };
  readonly page?: number;
  readonly section?: string;
  /** Set when the words were read from a scan or photo. An older home never sends it. */
  readonly ocr?: "recognized" | "uncertain";
}

/** One file in the Files of a Space, whichever source told about it. */
export type CollectionEntry = {
  readonly key: string;
  readonly match?: FileMatch;
  readonly spaceName?: string;
  readonly currentRevisionId?: string;
  readonly versionCount?: number;
  readonly spaceId: string;
  readonly name: string;
  /** The folder that holds it, empty at the top of its Space and for a file from a conversation. */
  readonly folder: string;
  readonly at: number;
  readonly revisionId: string;
  /** Its path and every name it had, folded for `matches`. */
  readonly words: string;
} & (
  | { readonly source: "folder"; readonly file: SpaceFile }
  /** In the folder of a project, which the project's own computer reads. */
  | { readonly source: "document"; readonly path: string; readonly itemId?: string }
  | {
      readonly source: "library";
      readonly itemId: string;
      readonly fromConversation: boolean;
      /** The home keeps this file itself, so its versions can be corrected and it has a trash. */
      readonly delivered: boolean;
      readonly versions: SavedItem["versions"];
      readonly projectIds?: readonly string[] | undefined;
    }
);

export type LibraryEntry = Extract<CollectionEntry, { source: "library" }>;

/**
 * The project a thread about these files belongs to: one that all of them share. `home` is their Space
 * and `preferred` the project on screen, which wins when a file is in several.
 */
export function sharedProject(
  entries: readonly CollectionEntry[],
  home: string,
  preferred: string,
): string | undefined {
  const [first = [], ...rest] = entries.map((entry) => [
    ...(entry.spaceId === home ? [] : [entry.spaceId]),
    ...((entry.source === "library" && entry.projectIds) || []),
  ]);
  const shared = first.filter((id) => rest.every((ids) => ids.includes(id)));
  if (shared.includes(preferred)) return preferred;
  return shared.length === 1 ? shared[0] : undefined;
}

/** The name of one version. Files that were combined can differ in name and type. */
export const nameOf = (entry: CollectionEntry, revisionId: string) =>
  (entry.source === "library" && entry.versions?.find(({ id }) => id === revisionId)?.name) ||
  entry.name;

/** What to save one version of a library file as, before its bytes tell the type. */
export function savedFileOf(entry: LibraryEntry, revisionId: string) {
  const name = nameOf(entry, revisionId);
  const mimeType =
    hostPreviewMimeTypeFromExtension(name.slice(name.lastIndexOf("."))) ??
    "application/octet-stream";
  return { name, mimeType };
}

/** Folds like the home's own search, so "zolty" finds "Żółty". */
const fold = (text: string) =>
  text.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "").replaceAll("ł", "l");

/** Whether `words`, folded before, hold every word of the query. */
const holds = (words: string, query: string) =>
  fold(query)
    .split(/\s+/)
    .every((word) => words.includes(word));
export const matches = (text: string, query: string) => holds(fold(text), query);
export const searchEntries = (entries: readonly CollectionEntry[], query: string) =>
  entries.filter((entry) => holds(entry.words, query));

export function folderEntry(
  spaceId: string,
  file: SpaceFile,
  earlierNames: readonly string[] = [],
): CollectionEntry {
  return {
    source: "folder",
    key: `folder:${file.path}`,
    spaceId,
    name: file.name,
    folder: parentPath(file.path),
    at: file.mtimeMs,
    revisionId: file.revisionId,
    words: fold([file.path, ...earlierNames].join("\n")),
    file,
  };
}

/** The library also lists what lies in folders. A confirmed version was delivered in a conversation. */
function isFolderItem(item: SavedItem) {
  const ref = readFileRef(item.fileRef);
  return ref?.origin === "file" && ref.delivery !== "confirmed";
}

/** Every file of a Space and its projects once, newest first. */
export function collectEntries({
  spaceId,
  projects,
  files,
  complete,
  library,
  documents,
}: {
  spaceId: string;
  /** The names of the Space's projects by ID. */
  projects: ReadonlyMap<string, string>;
  files: readonly SpaceFile[];
  /** Whether `files` is all that lies in the Space's folder. */
  complete: boolean;
  library: readonly SavedItem[];
  documents: readonly RecentDocument[];
}): readonly CollectionEntry[] {
  const place = (space: string, path: string) => JSON.stringify([space, path]);
  const saved = new Map(library.map((item) => [item.id, item]));
  const known = new Set<string>();
  const entries: CollectionEntry[] = [];
  for (const file of files) {
    if (known.has(place(spaceId, file.path))) continue;
    known.add(place(spaceId, file.path));
    const id = file.itemId ?? file.fileRef?.itemId;
    const names = (id === undefined ? undefined : saved.get(id))?.versions.map(({ name }) => name);
    if (id !== undefined) known.add(id);
    entries.push(folderEntry(spaceId, file, names));
  }
  for (const { spaceId: project, name: path, revisionId, updatedAt } of documents) {
    const projectName = projects.get(project);
    if (projectName === undefined) continue;
    known.add(place(project, path));
    entries.push({
      source: "document",
      key: `document:${place(project, path)}`,
      spaceId: project,
      name: path.split("/").at(-1) ?? path,
      folder: parentPath(path),
      at: Date.parse(updatedAt) || 0,
      revisionId,
      words: fold(`${projectName}\n${path}`),
      path,
    });
  }
  for (const item of library) {
    const inFolder = isFolderItem(item);
    const own = item.spaceId === spaceId || item.projectIds?.includes(spaceId) === true;
    const projectName = projects.get(item.spaceId);
    if (
      (!own && projectName === undefined) ||
      (item.kind !== "file" && !inFolder) ||
      known.has(item.id) ||
      // The library can still list a file for a moment after it left its folder.
      (inFolder && (known.has(place(item.spaceId, item.title)) || (own && complete)))
    )
      continue;
    entries.push({
      source: "library",
      key: `library:${item.id}`,
      spaceId: item.spaceId,
      name: inFolder ? (item.title.split("/").at(-1) ?? item.title) : item.title,
      folder: inFolder ? parentPath(item.title) : "",
      at: Date.parse(item.createdAt) || 0,
      revisionId: item.revisionId,
      words: fold(
        [projectName ?? "", item.title, ...item.versions.map(({ name }) => name)].join("\n"),
      ),
      itemId: item.id,
      fromConversation: !inFolder,
      delivered: readFileRef(item.fileRef)?.delivery === "confirmed",
      versions: item.versions,
      projectIds: item.projectIds,
    });
  }
  return entries.sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

export type CollectionRow =
  | { readonly kind: "file"; readonly key: string; readonly entry: CollectionEntry }
  | {
      readonly kind: "series";
      readonly key: string;
      readonly entries: readonly [CollectionEntry, ...CollectionEntry[]];
    };

const SERIES_FROM = 3;

/** Where and when an image was added, or null for any other file. */
function seriesPlace(entry: CollectionEntry) {
  const mimeType = entry.source === "folder" ? entry.file.mime : "";
  if (filePreviewKind({ name: entry.name, mimeType }) !== "image") return null;
  const from = entry.source === "library" && entry.fromConversation;
  return JSON.stringify([entry.spaceId, from, entry.folder, new Date(entry.at).toDateString()]);
}

export interface FileSort {
  readonly by: "date" | "name" | "size";
  readonly descending: boolean;
}

/** The current order turns around. Another one starts the way it is usually read. */
export const nextSort = (current: FileSort | null, by: FileSort["by"]): FileSort =>
  current?.by === by ? { by, descending: !current.descending } : { by, descending: by !== "name" };

/** Only the listing of a folder tells sizes. Files without one come last in either direction. */
export function sortEntries(
  entries: readonly CollectionEntry[],
  { by, descending }: FileSort,
  byName: (a: CollectionEntry, b: CollectionEntry) => number,
): readonly CollectionEntry[] {
  const turn = descending ? -1 : 1;
  if (by === "name") return [...entries].sort((a, b) => turn * byName(a, b));
  const value = (entry: CollectionEntry) =>
    by === "date" ? entry.at : entry.source === "folder" ? entry.file.size : undefined;
  return [...entries].sort((a, b) => {
    const [first, second] = [value(a), value(b)];
    if (first === second) return byName(a, b);
    if (first === undefined) return 1;
    if (second === undefined) return -1;
    return turn * (first - second);
  });
}

/** Folds each run of images from one place and day into a single row. */
export function collectionRows(entries: readonly CollectionEntry[]): readonly CollectionRow[] {
  const rows: CollectionRow[] = [];
  for (let start = 0; start < entries.length;) {
    const first = entries[start]!;
    const place = seriesPlace(first);
    let end = start + 1;
    while (place !== null && end < entries.length && seriesPlace(entries[end]!) === place) end++;
    const run = entries.slice(start, end);
    if (run.length >= SERIES_FROM)
      // The oldest image names the series, so that a new one does not close it.
      rows.push({
        kind: "series",
        key: `series:${(run.at(-1)!.at > first.at ? first : run.at(-1)!).key}`,
        entries: [first, ...run.slice(1)],
      });
    else rows.push(...run.map((entry) => ({ kind: "file" as const, key: entry.key, entry })));
    start = end;
  }
  return rows;
}

export function entryPath(entry: CollectionEntry) {
  if (entry.source === "folder") return entry.file.path;
  if (entry.source === "document") return entry.path;
  if (!entry.fromConversation) return entry.folder ? entry.folder + "/" + entry.name : entry.name;
  return undefined;
}

export function entryItemId(entry: CollectionEntry) {
  return entry.source === "folder"
    ? (entry.file.itemId ?? entry.file.fileRef?.itemId)
    : entry.itemId;
}

export function selectionKey(entry: CollectionEntry) {
  const path = entryPath(entry);
  return JSON.stringify([
    entry.spaceId,
    path ?? null,
    path ? null : entryItemId(entry),
    path ? null : entry.revisionId,
  ]);
}

/** The picked files by key. Each stays the exact revision that the person picked. */
export type FileSelection = ReadonlyMap<string, CollectionEntry>;

export function toggleSelected(selection: FileSelection | null, entry: CollectionEntry) {
  const next = new Map(selection);
  const key = selectionKey(entry);
  if (!next.delete(key)) next.set(key, entry);
  return next;
}

/** Adds all of the files, or takes all of them out. */
export function setSelected(
  selection: FileSelection | null,
  entries: readonly CollectionEntry[],
  picked: boolean,
) {
  const next = new Map(selection);
  for (const entry of entries) {
    const key = selectionKey(entry);
    if (!picked) next.delete(key);
    // A file that is picked already stays the revision that the person picked.
    else if (!next.has(key)) next.set(key, entry);
  }
  return next;
}

/** Those of the selected files that lie in this Space's own folder. No others can move. */
export const movableFiles = (selection: FileSelection, spaceId: string): readonly SpaceFile[] =>
  [...selection.values()].flatMap((entry) =>
    entry.source === "folder" && entry.spaceId === spaceId ? [entry.file] : [],
  );

export function chosenFile(entry: CollectionEntry, space: string, canReuse = true): SelectedFile {
  const path = entryPath(entry);
  const itemId = entryItemId(entry);
  const delivered = entry.source === "library" && entry.delivered;
  const version =
    entry.source === "library" &&
    (entry.versions.length > 1 ||
      (entry.versionCount ?? 0) > 1 ||
      (entry.currentRevisionId && entry.currentRevisionId !== entry.revisionId))
      ? entry.versions.find((v) => v.id === entry.revisionId)?.version
      : undefined;
  return {
    name: path ?? entry.name,
    space: entry.spaceId,
    collection: path ? "folder" : delivered ? "delivery" : "saved",
    ...(itemId ? { itemId } : {}),
    revisionId: entry.revisionId,
    ...(version === undefined ? {} : { version }),
    attached: delivered && entry.spaceId === space && canReuse,
  };
}
