import type { Directory } from "expo-file-system";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { useEffect, useState } from "react";
import { embeddedPreview, PHOTO_HEAD_BYTES } from "./photoPreview";
import { base64ToBytes } from "./remoteClient";
import type { CollectionEntry } from "./spaceCollection";
import { openSpaceFiles, type SpaceEntry } from "./spaceFiles";
import { nostrekaTetClient as tet } from "./tetClient";

/** A photo from here on is first asked for the small picture that it carries. */
const PHOTO_FROM_BYTES = 300 * 1024;
/** On mobile data a larger file is not worth its picture. */
const WHOLE_BYTES = 2 * 1024 * 1024;
const AT_ONCE = 3;
const KEPT_PICTURES = 400;
const KEPT_BYTES = 48 * 1024 * 1024;

const isJpeg = (name: string) => /\.jpe?g$/i.test(name);

/** Reads from `offset`: at most `length` bytes, or a part of the home's own size. */
type ReadPart = (offset: number, length: number) => Promise<Uint8Array>;

/** The small picture of a photo, the whole of a small image, or null for one that costs too much. */
export async function readPicture(name: string, size: number, read: ReadPart) {
  const photo = isJpeg(name) && size > PHOTO_FROM_BYTES;
  if (!photo && size > WHOLE_BYTES) return null;
  const parts = [await read(0, photo ? PHOTO_HEAD_BYTES : size)];
  const small = photo ? embeddedPreview(parts[0]!) : undefined;
  if (small || size > WHOLE_BYTES) return small ?? null;
  const whole = new Uint8Array(size);
  let offset = 0;
  for (let part = parts[0]!; ; part = await read(offset, size - offset)) {
    if (!part.length || offset + part.length > size) throw new Error("File changed.");
    whole.set(part, offset);
    offset += part.length;
    if (offset === size) return whole;
  }
}

async function load(entry: CollectionEntry, signal: AbortSignal) {
  const { spaceId, name, revisionId } = entry;
  if (entry.source === "library") {
    if (tet.getSnapshot().catalog?.savedChunkVersion !== 1) return null;
    const read = (offset: number) =>
      tet.call<{ size: number; base64: string }>(
        "savedChunk",
        spaceId,
        { id: entry.itemId, versionId: revisionId, offset },
        signal,
      );
    // The first part also tells the size.
    const first = await read(0);
    return readPicture(name, first.size, async (offset) =>
      base64ToBytes((offset ? await read(offset) : first).base64),
    );
  }
  const files = await openSpaceFiles(spaceId, signal);
  const path = entry.source === "folder" ? entry.file.path : entry.path;
  const file =
    entry.source === "folder" ? entry.file : await files.call<SpaceEntry>("stat", { path }, signal);
  // Reading a file that is only in the cloud would download it to its computer.
  if (file.kind !== "file" || file.dataless) return null;
  return readPicture(name, file.size, async (offset, length) => {
    const { bytes, etag } = await files.downloadChunk({ path, offset, length }, signal);
    if (etag !== JSON.stringify(revisionId)) throw new Error("File changed.");
    return bytes;
  });
}

/** By file and version. Null stands for a file that has no picture to show. */
const pictures = new Map<string, { readonly uri: string; readonly bytes: number } | null>();
let folder: Directory | undefined;
let home: string | undefined;
let watching = false;
/** Rises when access changes, so a picture on its way then is not kept. */
let era = 0;
/** Names the files, because several pictures arrive at once. */
let saved = 0;

function forgetPictures() {
  era++;
  pictures.clear();
  try {
    if (folder?.exists) folder.delete();
  } catch (error) {
    console.warn("[file-thumbnails] could not remove the pictures", error);
  }
  folder = undefined;
}

/** What an ended grant or another home gave access to does not stay behind. */
function watchAccess() {
  if (watching) return;
  watching = true;
  const check = () => {
    const { grant, catalog } = tet.getSnapshot();
    const now = catalog?.homeEnvironmentId;
    if (pictures.size && (grant === "none" || (home && now && home !== now))) forgetPictures();
    home = now ?? home;
  };
  check();
  tet.subscribe(check);
}

const keyOf = (entry: CollectionEntry) =>
  JSON.stringify([entry.spaceId, entry.key, entry.revisionId]);

async function keep(key: string, name: string, bytes: Uint8Array | null) {
  let picture: { uri: string; bytes: number } | null = null;
  if (bytes) {
    const { Directory, File, Paths } = await import("expo-file-system");
    if (!folder) {
      folder = new Directory(Paths.cache, "nostreka-file-thumbnails");
      // An earlier run of the app leaves its pictures there.
      if (folder.exists) folder.delete();
      folder.create({ intermediates: true });
    }
    const type = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? "";
    const file = new File(folder, `${++saved}${type}`);
    await file.write(bytes);
    picture = { uri: file.uri, bytes: bytes.length };
  }
  pictures.set(key, picture);
  let total = 0;
  for (const kept of pictures.values()) total += kept?.bytes ?? 0;
  for (const [old, kept] of pictures) {
    if (old === key || (pictures.size <= KEPT_PICTURES && total <= KEPT_BYTES)) break;
    pictures.delete(old);
    total -= kept?.bytes ?? 0;
    if (kept) {
      const { File } = await import("expo-file-system");
      const file = new File(kept.uri);
      if (file.exists) file.delete();
    }
  }
  return picture?.uri ?? null;
}

interface Wanted {
  readonly entry: CollectionEntry;
  readonly signal: AbortSignal;
  readonly show: (uri: string | null) => void;
}
const queue: Wanted[] = [];
let running = 0;

async function serve({ entry, signal, show }: Wanted) {
  const key = keyOf(entry);
  const started = era;
  try {
    const known = pictures.get(key);
    if (known !== undefined) return show(known?.uri ?? null);
    const bytes = await load(entry, signal);
    if (signal.aborted || started !== era) return;
    const uri = await keep(key, entry.name, bytes);
    if (!signal.aborted) show(uri);
  } catch {
    // The icon stays. The tile asks again when it comes back into view.
  }
}

function next() {
  while (running < AT_ONCE) {
    const wanted = queue.shift();
    if (!wanted) return;
    // Scrolled away before its turn.
    if (wanted.signal.aborted) continue;
    running++;
    void serve(wanted).finally(() => {
      running--;
      next();
    });
  }
}

const mayHavePicture = (entry: CollectionEntry) =>
  filePreviewKind({
    name: entry.name,
    mimeType: entry.source === "folder" ? entry.file.mime : "",
  }) === "image" && !(entry.source === "folder" && entry.file.dataless);

/** The picture of a file while its tile is in view, or null for its icon. */
export function useFileThumbnail(entry: CollectionEntry) {
  const key = keyOf(entry);
  const [shown, setShown] = useState<{ key: string; uri: string | null }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A tile loads its picture while the list keeps it mounted.
  useEffect(() => {
    if (!mayHavePicture(entry)) return;
    watchAccess();
    const controller = new AbortController();
    queue.push({
      entry,
      signal: controller.signal,
      show: (uri) => setShown({ key, uri }),
    });
    next();
    return () => controller.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The key names the file and its version.
  }, [key]);
  return shown?.key === key ? shown.uri : (pictures.get(key)?.uri ?? null);
}
