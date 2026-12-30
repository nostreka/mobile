import { documentRef } from "./fileRef";
import { readFileRef, type FileRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  isStorageError,
  SPACE_CHUNK_BYTES,
  StorageError,
  type SpaceChunk,
  type StorageSpaceRef,
} from "./connect/storage";
import { bytesToBase64 } from "./remoteClient";
import { nostrekaStorageRoutes, type StorageRoutes } from "./storageRoutes";
import {
  isSpace,
  isTetCallError,
  nostrekaTetClient,
  owningSpaceId,
  type NostrekaTetClient,
  type TetCatalog,
  type TetThreadRef,
} from "./tetClient";

export interface SpaceFile {
  readonly kind: "file";
  readonly name: string;
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly mime: string;
  readonly revisionId: string;
  readonly itemId?: string;
  readonly fileRef?: FileRef;
  /** The bytes are only in the cloud; reading the file downloads it to its computer first. */
  readonly dataless?: boolean;
  readonly canUndoDelete?: boolean;
}
export interface SpaceFolder {
  readonly kind: "directory";
  readonly name: string;
  readonly path: string;
  readonly mtimeMs: number;
  readonly revisionId: string;
}
export type SpaceEntry = SpaceFile | SpaceFolder;

/** A copy a cloud sync client left beside the original. */
export type SpaceConflict = Omit<SpaceFile, "kind" | "mime" | "canUndoDelete">;

export interface StorageComputer {
  readonly id: string | null;
  readonly name: string;
}

export interface DeleteSummary {
  readonly files: number;
  readonly folders: number;
  readonly bytes: number;
  readonly textsKept: number;
}

export interface ChangedPathGroup {
  readonly count: number;
  readonly paths: ReadonlyArray<string>;
}

export type TrashResult =
  | {
      readonly outcome: "trashed";
      readonly path: string;
      readonly computer: StorageComputer;
      readonly location: string;
      readonly undoRevisionId?: string;
    }
  | {
      readonly outcome: "not-trashed";
      readonly path: string;
      readonly reason: string;
      readonly detail?: string;
      readonly computer: StorageComputer;
      readonly summary: DeleteSummary;
      readonly confirmToken: string;
    };

export interface DeletePreviewResult {
  readonly path: string;
  readonly computer: StorageComputer;
  readonly summary: DeleteSummary;
  readonly confirmToken: string;
}

export type DeletePermanentlyResult =
  | { readonly outcome: "deleted"; readonly path: string; readonly undoRevisionId?: string }
  | {
      readonly outcome: "changed";
      readonly path: string;
      readonly added: ChangedPathGroup;
      readonly modified: ChangedPathGroup;
      readonly removed: ChangedPathGroup;
      readonly summary: DeleteSummary;
      readonly confirmToken: string;
    }
  | { readonly outcome: "partial"; readonly path: string; readonly remaining: number };

export interface DeletionStatusResult {
  readonly state: "running" | "done" | "not-done" | "unknown";
  readonly exists: boolean;
  readonly result?: TrashResult | DeletePermanentlyResult;
}

export interface DeletedTextRow {
  readonly path: string;
  readonly revisionId: string;
  readonly deletedAt: string;
  readonly size: number;
  readonly mime: string;
}

export interface DeletedTextsResult {
  readonly rows: ReadonlyArray<DeletedTextRow>;
  readonly next: number | null;
  readonly computer?: StorageComputer;
}

export type UndoRestoreResult =
  | { readonly outcome: "restored"; readonly path: string; readonly revisionId: string }
  | { readonly outcome: "exists"; readonly path: string; readonly suggestedName: string };

export interface SpaceDeletePreviewResult {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
  readonly personal: boolean;
  readonly isProject: boolean;
  readonly blockers: {
    readonly projects: number;
    readonly threads: number;
    readonly files: number;
    readonly saved: number;
  };
  readonly versions: number;
  readonly computer: StorageComputer | null;
  readonly folder: string | null;
  readonly available: boolean;
}

export type DeleteSpaceResult =
  | {
      readonly outcome: "deleted";
      readonly computer: StorageComputer | null;
      readonly folder: string | null;
    }
  | { readonly outcome: "changed"; readonly preview: SpaceDeletePreviewResult };

export interface SpaceListing {
  readonly entries: ReadonlyArray<SpaceEntry>;
  readonly conflicts: ReadonlyArray<SpaceConflict>;
  readonly trash?: boolean;
  readonly links?: boolean;
  readonly fileRefVersion?: number;
  readonly computer?: StorageComputer;
  /** The files of every subfolder. An older computer does not send them. */
  readonly nested?: ReadonlyArray<SpaceFile>;
  readonly nestedTruncated?: boolean;
}

type SpaceAction =
  | "list"
  | "links"
  | "createLink"
  | "withdrawLink"
  | "stat"
  | "read"
  | "write"
  | "mkdir"
  | "move"
  | "remove"
  | "trash"
  | "deletePreview"
  | "deletePermanently"
  | "deletionStatus"
  | "deletedTexts"
  | "undoRead"
  | "undoRestore"
  | "uploadStart"
  | "uploadCommit"
  | "uploadAbort";

/** One Space's folder on the computer that keeps it, whichever route leads there. */
export interface SpaceFiles {
  call<T>(action: SpaceAction, params: Record<string, unknown>, signal?: AbortSignal): Promise<T>;
  downloadChunk(
    params: { readonly path: string; readonly offset: number; readonly length: number },
    signal?: AbortSignal,
  ): Promise<SpaceChunk>;
  uploadChunk(
    params: { readonly uploadId: string; readonly offset: number; readonly bytes: Uint8Array },
    signal?: AbortSignal,
  ): Promise<{ readonly offset: number }>;
}

/** Null when the computer could not be reached at all. */
export const fileErrorStatus = (error: unknown) =>
  isStorageError(error) || isTetCallError(error) ? error.status : undefined;

/** The home says where a Space's folder is. Its own folders come through Tet, others directly. */
export async function openSpaceFiles(
  spaceId: string,
  signal?: AbortSignal,
  tet: Pick<NostrekaTetClient, "call" | "getSnapshot"> = nostrekaTetClient,
  storage: Pick<StorageRoutes, "use"> = nostrekaStorageRoutes,
): Promise<SpaceFiles> {
  const { space } = await tet.call<{
    readonly space?: StorageSpaceRef & { readonly storageHostId?: string | null };
  }>("spaceStorageBindings", spaceId, {}, signal);
  const { catalog } = tet.getSnapshot();
  const home = catalog?.homeEnvironmentId;
  if (space?.id !== spaceId || !home)
    throw new StorageError({ status: 404, message: "Space not found." });
  const { storageHostId, folderName, storageRootId } = space;
  if (!storageHostId || storageHostId === home) {
    return {
      call: (action, params, abort) =>
        tet.call(`spaceFiles${action[0]!.toUpperCase()}${action.slice(1)}`, spaceId, params, abort),
      downloadChunk: (params, abort) => tet.call("spaceFilesDownloadChunk", spaceId, params, abort),
      uploadChunk: (params, abort) => tet.call("spaceFilesUploadChunk", spaceId, params, abort),
    };
  }
  const name = catalog.spaces.find((row) => row.id === spaceId)?.name ?? folderName;
  const ref = { id: spaceId, name, folderName, storageRootId };
  return {
    call: (action, params, abort) =>
      storage.use(
        storageHostId,
        (client) => client.call(action, { ...params, space: ref }, abort),
        abort,
      ),
    downloadChunk: (params, abort) =>
      storage.use(storageHostId, (client) => client.downloadChunk(ref, params, abort), abort),
    uploadChunk: (params, abort) =>
      storage.use(storageHostId, (client) => client.uploadChunk(ref, params, abort), abort),
  };
}

export interface SpaceFileLink {
  readonly id: string;
  readonly path: string;
  readonly receive: boolean;
  readonly expires: number;
  readonly files: number;
  readonly bytes: number;
  readonly url: string | null;
}

/** Drops a reference this app cannot read, and keeps the file. */
function withReadableRef<T extends SpaceEntry>(entry: T): T {
  if (entry.kind !== "file" || entry.fileRef === undefined) return entry;
  const { fileRef: raw, ...rest } = entry;
  const fileRef = readFileRef(raw);
  return (fileRef === undefined ? rest : { ...rest, fileRef }) as T;
}

/** The top of a Space comes with the files of all its subfolders. */
export async function listSpaceFolder(files: SpaceFiles, path: string, signal: AbortSignal) {
  const { nested, ...raw } = await files.call<SpaceListing>(
    "list",
    path ? { path } : { path, recursive: true },
    signal,
  );
  const listing: SpaceListing = {
    ...raw,
    ...(Array.isArray(raw.entries) ? { entries: raw.entries.map(withReadableRef) } : {}),
    ...(Array.isArray(nested) ? { nested: nested.map(withReadableRef) } : {}),
  };
  // Keep the capability and the route together if the storage computer changes.
  const linkActions =
    listing.links === true
      ? {
          list: (abort: AbortSignal) =>
            files.call<{ links: readonly SpaceFileLink[]; online: boolean }>("links", {}, abort),
          create: (target: LinkTarget, expires: number) =>
            files.call<SpaceFileLink>("createLink", {
              path: target.path,
              receive: target.receive,
              expires,
            }),
          withdraw: (link: string) => files.call("withdrawLink", { link }),
        }
      : null;
  return { ...listing, linkActions };
}

export type LinkTarget = { path: string; name: string; receive: boolean };
export type LinkActions = NonNullable<Awaited<ReturnType<typeof listSpaceFolder>>["linkActions"]>;

export type TransferProgress = (done: number, total: number) => void;

export async function downloadSpaceFile(
  files: SpaceFiles,
  path: string,
  write: (bytes: Uint8Array) => Promise<void>,
  signal: AbortSignal,
  progress: TransferProgress,
  expectedRevision?: string,
) {
  const file = await files.call<SpaceEntry>("stat", { path }, signal);
  // A folder can take the file's place after it was listed.
  if (file.kind !== "file" || !Number.isSafeInteger(file.size) || file.size < 0)
    throw new StorageError({ status: 409, message: "File changed." });
  const { size, revisionId, dataless } = file;
  // Fetching a cloud-only file may change its revision on the first read.
  if (expectedRevision && expectedRevision !== revisionId)
    throw new StorageError({ status: 409, message: "File changed." });
  let etag = dataless && !expectedRevision ? undefined : JSON.stringify(revisionId);
  for (let offset = 0; offset < size;) {
    const length = Math.min(SPACE_CHUNK_BYTES, size - offset);
    const chunk = await files.downloadChunk({ path, offset, length }, signal);
    if (chunk.bytes.length !== length || !chunk.etag || (etag && chunk.etag !== etag))
      throw new StorageError({ status: 409, message: "File changed." });
    etag = chunk.etag;
    await write(chunk.bytes);
    offset += length;
    progress(offset, size);
  }
}

/** A document at the top of a Space: Markdown with its text, anything else to open on demand. */
export async function readSpaceDocument(
  spaceId: string,
  name: string,
  signal: AbortSignal,
  revisionId = "",
) {
  const files = await openSpaceFiles(spaceId, signal);
  const entry = await files.call<SpaceEntry>("stat", { path: name }, signal);
  if (entry.kind !== "file") throw new StorageError({ status: 404, message: "File not found." });
  const entryFileRef = documentRef(spaceId, entry, revisionId || entry.revisionId);
  if (name.toLowerCase().endsWith(".md")) {
    const params = { path: name, allowHydrate: true, ...(revisionId ? { revisionId } : {}) };
    const reply = await files.call<{ text?: string; revisionId?: string; fileRef?: unknown }>(
      "read",
      params,
      signal,
    );
    const returned = readFileRef(reply.fileRef);
    if (
      (revisionId && reply.revisionId !== revisionId) ||
      (returned &&
        (returned.spaceId !== spaceId || (revisionId && returned.revisionId !== revisionId)))
    )
      throw new StorageError({ status: 409, message: "File changed." });
    const fileRef = returned ?? entryFileRef;
    if (reply.text !== undefined) {
      return { text: reply.text, ...(fileRef !== undefined ? { fileRef } : {}) };
    }
  }
  const load = async (abort: AbortSignal) => {
    if (revisionId && revisionId !== entry.revisionId) {
      const result = await files.call<{ base64?: string; revisionId?: string }>(
        "read",
        { path: name, allowHydrate: true, asBase64: true, revisionId },
        abort,
      );
      if (result.revisionId !== revisionId || typeof result.base64 !== "string")
        throw new StorageError({ status: 409, message: "File changed." });
      return { base64: result.base64 };
    }
    const chunks: Uint8Array[] = [];
    const write = async (bytes: Uint8Array) => void chunks.push(bytes);
    await downloadSpaceFile(files, name, write, abort, () => {}, revisionId);
    const whole = new Uint8Array(chunks.reduce((size, bytes) => size + bytes.length, 0));
    let offset = 0;
    for (const bytes of chunks) {
      whole.set(bytes, offset);
      offset += bytes.length;
    }
    return { base64: bytesToBase64(whole) };
  };
  return {
    mime: entry.mime,
    load,
    ...(entryFileRef !== undefined ? { fileRef: entryFileRef } : {}),
  };
}

export interface UploadSource {
  readonly size: number;
  readonly sha256: string;
  readonly read: (length: number) => Promise<Uint8Array>;
}

/** The file may or may not be in place: the computer never answered. */
export class UploadUnconfirmed extends Schema.TaggedError<UploadUnconfirmed>()(
  "UploadUnconfirmed",
  {},
) {}
export const isUploadUnconfirmed = Schema.is(UploadUnconfirmed);

const COMMIT_ATTEMPTS = 3;
type CommittedUpload = { readonly path: string; readonly revisionId: string };

/** Cannot be cancelled: once it is sent, the file may already be in place. */
async function commitUpload(files: SpaceFiles, params: { uploadId: string; sha256: string }) {
  for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt++) {
    try {
      // Repeating a commit waits for the first one and returns its result.
      return await files.call<CommittedUpload>("uploadCommit", params);
    } catch (error) {
      const status = fileErrorStatus(error);
      if (status !== null && status !== 503) throw error;
    }
  }
  throw new UploadUnconfirmed();
}

/** Only replace a version explicitly selected in this batch. */
export async function uploadSpaceFile(
  files: SpaceFiles,
  path: string,
  { size, sha256, read }: UploadSource,
  signal: AbortSignal,
  progress: TransferProgress,
  baseRevisionId: string | null = null,
): Promise<CommittedUpload> {
  // Without the signal: a cancel during the start must still learn the ID it has to clean up.
  const { uploadId } = await files.call<{ uploadId: string }>("uploadStart", {
    path,
    size,
    baseRevisionId,
  });
  try {
    for (let offset = 0; offset < size;) {
      if (signal.aborted) throw new Error("Aborted.");
      const bytes = await read(Math.min(SPACE_CHUNK_BYTES, size - offset));
      const ack = await files.uploadChunk({ uploadId, offset, bytes }, signal);
      if (!bytes.length || ack.offset !== offset + bytes.length)
        throw new Error("Incomplete upload.");
      offset = ack.offset;
      progress(offset, size);
    }
    if (signal.aborted) throw new Error("Aborted.");
    return await commitUpload(files, { uploadId, sha256 });
  } catch (error) {
    if (isUploadUnconfirmed(error)) throw error;
    await files.call("uploadAbort", { uploadId }).catch(() => undefined);
    throw error;
  }
}

async function uploadLocalFile(
  files: SpaceFiles,
  path: string,
  uri: string,
  signal: AbortSignal,
  progress: TransferProgress,
  baseRevisionId?: string,
) {
  const { File, FileMode } = await import("expo-file-system");
  const file = new File(uri);
  const sha256 = await file.digest("SHA-256");
  const handle = file.open(FileMode.ReadOnly);
  try {
    const read = (length: number) => handle.readBytes(length);
    return await uploadSpaceFile(
      files,
      path,
      { size: handle.size ?? file.size, sha256, read },
      signal,
      progress,
      baseRevisionId,
    );
  } finally {
    handle.close();
  }
}

export interface PickedFile {
  readonly name: string;
  readonly uri: string;
}
export interface UploadCollision {
  readonly picked: PickedFile;
  readonly entry: SpaceFile;
}
export interface UploadResult {
  readonly uploaded: number;
  /** Names the folder already had; those files stay as they were. */
  readonly skipped: number;
  readonly changed: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<string>;
  /** The computer stopped answering at the end, so these may be there. */
  readonly unconfirmed: ReadonlyArray<string>;
  /** Not sent, because the person cancelled. */
  readonly remaining: number;
}

export async function uploadPickedFiles(
  files: SpaceFiles,
  folder: string,
  picked: ReadonlyArray<PickedFile>,
  signal: AbortSignal,
  progress: (name: string, ...amount: Parameters<TransferProgress>) => void,
  choose: (entries: readonly UploadCollision[]) => Promise<ReadonlySet<UploadCollision>>,
  upload = uploadLocalFile,
): Promise<UploadResult> {
  let uploaded = 0;
  let skipped = 0;
  const failed: string[] = [];
  const changed: string[] = [];
  const unconfirmed: string[] = [];
  const collisions: UploadCollision[] = [];

  async function transfer(item: PickedFile, entry?: SpaceFile) {
    const { name, uri } = item;
    const path = childPath(folder, name);
    try {
      progress(name, 0, 0);
      await upload(
        files,
        path,
        uri,
        signal,
        (done, total) => progress(name, done, total),
        entry?.revisionId,
      );
      uploaded++;
    } catch (error) {
      if (isUploadUnconfirmed(error)) {
        unconfirmed.push(name);
        return;
      }
      if (signal.aborted) return;
      // An offset conflict is a failed transfer, not evidence that the file changed.
      if (fileErrorStatus(error) === 409) {
        const current = await files
          .call<SpaceEntry>("stat", { path }, signal)
          .catch((cause: unknown) => (fileErrorStatus(cause) === 404 ? null : undefined));
        if (entry && current !== undefined && current?.revisionId !== entry.revisionId) {
          changed.push(path);
          return;
        }
        if (!entry && current?.kind === "file") {
          if (current.dataless) skipped++;
          else collisions.push({ picked: item, entry: current });
          return;
        }
      }
      failed.push(name);
    }
  }

  for (const item of picked) {
    if (signal.aborted) break;
    await transfer(item);
  }
  if (collisions.length && !signal.aborted) {
    const selected = await choose(collisions);
    for (const item of collisions) {
      if (signal.aborted) break;
      if (selected.has(item)) await transfer(item.picked, item.entry);
      else skipped++;
    }
  }
  const remaining =
    picked.length - uploaded - skipped - failed.length - changed.length - unconfirmed.length;
  return { uploaded, skipped, changed, failed, unconfirmed, remaining };
}

export const childPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const parentPath = (path: string) => path.split("/").slice(0, -1).join("/");

/** Files a sync copy may have come from, the likeliest first. */
export function conflictOriginals(
  conflict: SpaceConflict,
  entries: ReadonlyArray<SpaceEntry>,
): ReadonlyArray<SpaceFile> {
  // Sync clients may insert the computer's name before "-safeBackup-".
  const prefix = conflict.name.split(/-safeBackup-/i)[0]!;
  const matches = (name: string) => {
    const stem = name.replace(/\.[^.]+$/, "");
    return prefix === name || prefix === stem || prefix.startsWith(`${stem}-`);
  };
  return entries
    .filter((entry) => entry.kind === "file")
    .sort(
      (a, b) =>
        Number(matches(b.name)) - Number(matches(a.name)) ||
        (matches(a.name) ? b.name.length - a.name.length : a.name.localeCompare(b.name)),
    );
}

/** A name every synced folder accepts, cut from the text it stands for. */
export function noteName(text: string, fallback: string) {
  const line = text.split("\n").find((row) => /[\p{L}\p{N}]/u.test(row)) ?? "";
  const name = line
    .replace(/[<>:"/\\|?*#_`~[\]\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .replace(/^[.\s-]+|[.\s-]+$/g, "");
  return `${name || fallback}.md`;
}

function freeName(name: string, entries: SpaceListing["entries"]) {
  const taken = new Set(entries.map((entry) => entry.name.normalize("NFC").toLowerCase()));
  const dot = name.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let candidate = name;
  for (let n = 2; taken.has(candidate.normalize("NFC").toLowerCase()); n++)
    candidate = `${stem}-${n}${extension}`;
  return candidate;
}

/** Where something to save comes from: a Space, or a thread the home places in one. */
export type SaveSource = string | TetThreadRef;

/**
 * Offers the source's own Space first, and other archived ones apart. `automatic` needs no question,
 * so it is only ever that Space: with its private Space gone, a thread must not end up in Personal
 * unasked. `archived` comes with it, for a person who asks to choose.
 */
export function saveTargets(
  catalog: Pick<TetCatalog, "spaces" | "assignments"> | null,
  source: SaveSource,
) {
  const rawOwn =
    typeof source === "string"
      ? source
      : catalog?.assignments?.find(
          ({ ref }) =>
            ref.environmentId === source.environmentId && ref.threadId === source.threadId,
        )?.spaceId;
  const ownEntry = rawOwn ? catalog?.spaces.find((space) => space.id === rawOwn) : undefined;
  const own = ownEntry ? owningSpaceId(ownEntry) : rawOwn;
  const all = (catalog?.spaces ?? []).filter(isSpace);
  const spaces = all
    .filter((space) => !space.archived || space.id === own)
    .sort((a, b) => Number(b.id === own) - Number(a.id === own));
  const archived = all.filter((space) => space.archived && space.id !== own);
  const [only] = spaces;
  return {
    spaces,
    archived,
    automatic: spaces.length === 1 && only?.id === own ? only : undefined,
  };
}

export type SpaceSave = { readonly name: string } & (
  | { readonly text: string }
  | {
      readonly load: (
        signal: AbortSignal,
      ) => Promise<{ readonly uri: string; readonly dispose: () => void } | null>;
    }
);
export interface SavedSpaceFile {
  readonly spaceId: string;
  readonly path: string;
  readonly revisionId: string;
  readonly itemId?: string;
  readonly fileRef?: FileRef;
}

/** Adds a new file at the top of the Space, next to any with the same name. */
export async function saveToSpace(
  spaceId: string,
  item: SpaceSave,
  signal: AbortSignal,
): Promise<SavedSpaceFile> {
  const files = await openSpaceFiles(spaceId, signal);
  const { entries } = await files.call<SpaceListing>("list", { path: "" }, signal);
  const path = freeName(item.name, entries);
  if ("text" in item) {
    const saved = await files.call<{ revisionId: string }>(
      "write",
      { path, text: item.text, baseRevisionId: null },
      signal,
    );
    return { spaceId, path, revisionId: saved.revisionId };
  }
  const file = await item.load(signal);
  if (!file) throw new Error("The file is unavailable.");
  try {
    const saved = await uploadLocalFile(files, path, file.uri, signal, () => {});
    return { spaceId, path, revisionId: saved.revisionId };
  } finally {
    file.dispose();
  }
}

/** Removes exactly what was saved; a file edited since then stays. */
export async function undoSpaceSave({ spaceId, path, revisionId }: SavedSpaceFile) {
  const files = await openSpaceFiles(spaceId);
  await files.call("remove", { path, baseRevisionId: revisionId, expectedKind: "file" });
}
