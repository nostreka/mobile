import type { FileRef } from "@t3tools/contracts";
import { isTetOutage } from "./tetClient";

export const isSaved = (fileRef: FileRef | undefined): fileRef is FileRef =>
  fileRef?.delivery === "confirmed";

/**
 * A confirmed version comes from the library, which answers while the computer that made it is off.
 * The message's own copy stands in only for a library out of reach: what the library deleted or
 * refuses must not come back that way.
 */
export async function readSentFile<T>(input: {
  readonly fileRef: FileRef | undefined;
  readonly libraryOnline: boolean;
  readonly signal: AbortSignal;
  readonly fromLibrary: (fileRef: FileRef) => Promise<T>;
  readonly fromMessage: () => Promise<T>;
}): Promise<T> {
  const { fileRef, signal } = input;
  if (!isSaved(fileRef) || !input.libraryOnline) return input.fromMessage();
  try {
    return await input.fromLibrary(fileRef);
  } catch (error) {
    if (signal.aborted || !isTetOutage(error)) throw error;
    // The library may still hold what the message lost, so its outage is the failure to report.
    return input.fromMessage().catch(() => {
      throw error;
    });
  }
}

/** Names a saved version among the missing files, apart from the message's own copy of it. */
export const savedFileKey = (fileRef: FileRef | undefined) =>
  isSaved(fileRef)
    ? `saved:${JSON.stringify([fileRef.spaceId, fileRef.itemId, fileRef.revisionId])}`
    : undefined;
