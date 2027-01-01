import type { CollectionEntry, LibraryEntry } from "./spaceCollection";
import { isTetConflict, isTetRejection, type NostrekaTetClient } from "./tetClient";

type Tet = Pick<NostrekaTetClient, "call">;

export interface FileVersion {
  readonly revisionId: string;
  readonly version: number;
  readonly name: string;
  readonly size: number;
  readonly createdAt: string;
  readonly current: boolean;
}

/** One document as the home has it now, its versions with the newest number first. */
export interface FileHistory {
  readonly itemId: string;
  readonly currentRevisionId: string;
  readonly versions: readonly FileVersion[];
  /** Newest first. */
  readonly corrections: readonly { readonly id: string; readonly canUndo: boolean }[];
}

export interface DeletedFile {
  readonly id: string;
  readonly spaceId: string;
  readonly name: string;
  readonly deletedAt: string;
}

export type FileDecision =
  | {
      readonly method: "chooseFileVersion" | "restoreFileVersion";
      readonly id: string;
      readonly revisionId: string;
      readonly baseRevisionId: string;
    }
  | { readonly method: "separateFile"; readonly id: string; readonly revisionId: string }
  | {
      readonly method: "mergeFiles";
      readonly id: string;
      readonly revisionId: string;
      readonly intoId: string;
      readonly intoRevisionId: string;
      readonly currentRevisionId: string;
    };

/** Saves a version as a separate file, or adds such a file as a version. */
export type CopyRequest =
  | {
      readonly method: "copyFile";
      readonly id: string;
      readonly revisionId: string;
      readonly folder: string;
    }
  | {
      readonly method: "useFileCopy";
      readonly itemId: string;
      readonly revisionId: string;
      readonly baseRevisionId: string;
    };

/** Without a `correction` there was nothing to change. */
export interface FileCorrection {
  readonly correction?: { readonly id: string };
  /** Starts with the document that now holds the version. */
  readonly files: readonly { readonly itemId: string }[];
}

/** The entry as its history has it now, to open one of its versions. */
export const entryOf = (entry: LibraryEntry, history: FileHistory): LibraryEntry => ({
  ...entry,
  itemId: history.itemId,
  name: history.versions.find(({ current }) => current)?.name ?? entry.name,
  revisionId: history.currentRevisionId,
  versions: history.versions.map(({ revisionId: id, name, createdAt, version }) => ({
    id,
    name,
    createdAt,
    version,
  })),
});

/** What can be decided about one version. */
export function versionDecisions(
  { itemId: id, currentRevisionId: baseRevisionId, versions }: FileHistory,
  { revisionId, current }: FileVersion,
): readonly FileDecision[] {
  return [
    ...(current
      ? []
      : (["chooseFileVersion", "restoreFileVersion"] as const).map((method) => ({
          method,
          id,
          revisionId,
          baseRevisionId,
        }))),
    ...(versions.length > 1 ? [{ method: "separateFile" as const, id, revisionId }] : []),
  ];
}

/** The newest correction that can still be taken back. */
export const undoableCorrection = ({ corrections }: FileHistory) =>
  corrections.find(({ canUndo }) => canUndo)?.id;

export const isDelivered = (entry: CollectionEntry): entry is LibraryEntry =>
  entry.source === "library" && entry.delivered;

/** The files that this one can be a version of. Versions never cross into another Space or project. */
export const mergeTargets = (
  entries: readonly CollectionEntry[],
  { spaceId, itemId }: { readonly spaceId: string; readonly itemId: string },
) =>
  entries
    .filter(isDelivered)
    .filter((entry) => entry.spaceId === spaceId && entry.itemId !== itemId);

/** Combines a file into `target`. `own` keeps the current version of the file that joins. */
export const mergeDecision = (
  { itemId: id, currentRevisionId: revisionId }: FileHistory,
  target: Pick<LibraryEntry, "itemId" | "revisionId">,
  own: boolean,
): FileDecision => ({
  method: "mergeFiles",
  id,
  revisionId,
  intoId: target.itemId,
  intoRevisionId: target.revisionId,
  currentRevisionId: own ? revisionId : target.revisionId,
});

export const sameDecision = (a: FileDecision, b: FileDecision) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Sends decisions about versions. One whose answer was lost keeps its operation ID when it is sent
 * again, so the home makes it once. Any other decision gets a new ID.
 */
export function createDecisionSender(tet: Tet, makeId: () => string) {
  let open: { readonly key: string; readonly operationId: string } | null = null;
  return async <Answer = FileCorrection>(
    spaceId: string,
    { method, ...params }: FileDecision | CopyRequest,
  ): Promise<Answer> => {
    const key = JSON.stringify([spaceId, method, params]);
    if (open?.key !== key) open = { key, operationId: makeId() };
    const { operationId } = open;
    try {
      const answer = await tet.call<Answer>(method, spaceId, { ...params, operationId });
      open = null;
      return answer;
    } catch (error) {
      if (isTetRejection(error)) open = null;
      throw error;
    }
  };
}

/** Moves a file to the trash unless it has a newer version than the one the person saw. */
export async function deleteDelivered(
  tet: Tet,
  { spaceId, itemId: id, revisionId }: LibraryEntry,
): Promise<"deleted" | "newer"> {
  try {
    await tet.call("deleteFile", spaceId, { id, revisionId });
    return "deleted";
  } catch (error) {
    if (isTetConflict(error)) return "newer";
    throw error;
  }
}
