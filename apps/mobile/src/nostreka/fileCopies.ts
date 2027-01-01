import { entryOf, type FileHistory } from "./fileHistory";
import type { CollectionEntry, LibraryEntry } from "./spaceCollection";

/** A file in a folder that was saved there from a delivered version and lives on its own since. */
export interface FileCopy {
  readonly itemId: string;
  /** The content it had while it equalled the original. */
  readonly revisionId: string;
  /** Left out when the original is deleted or not visible here. */
  readonly source?: {
    readonly id: string;
    readonly revisionId: string;
    readonly version: number;
    readonly name: string;
    readonly currentRevisionId: string;
  };
}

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

export interface SavedCopy {
  readonly path: string;
}

export function copyOf(copies: readonly FileCopy[], entry: CollectionEntry) {
  if (entry.source !== "folder") return null;
  const id = entry.file.itemId;
  const copy = id === undefined ? undefined : copies.find(({ itemId }) => itemId === id);
  return copy ? { ...copy, changed: copy.revisionId !== entry.revisionId } : null;
}

/** The original as an entry to open, also from a folder that does not list it. */
export const originalEntry = (spaceId: string, history: FileHistory): LibraryEntry =>
  entryOf(
    {
      source: "library",
      key: `library:${history.itemId}`,
      spaceId,
      name: "",
      folder: "",
      at: 0,
      revisionId: history.currentRevisionId,
      words: "",
      itemId: history.itemId,
      fromConversation: true,
      delivered: true,
      versions: [],
    },
    history,
  );
