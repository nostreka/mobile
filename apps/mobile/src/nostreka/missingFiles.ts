import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "../state/atom-registry";

const missingFilesAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("missing-files"),
);

/** The status a failed read answered with, however deep its cause is. */
function readStatus(error: unknown): number | undefined {
  for (let cause = error; typeof cause === "object" && cause !== null;) {
    if ("_tag" in cause && cause._tag === "AssetAttachmentNotFoundError") return 404;
    if ("status" in cause && typeof cause.status === "number") return cause.status;
    cause = "cause" in cause ? cause.cause : undefined;
  }
  return undefined;
}

/** Trying again cannot help: the file is gone or its access ended. */
export const isFileGone = (error: unknown) => [403, 404, 410].includes(readStatus(error) ?? 0);

/** Lets the card of a file that turned out to be deleted say so. Access can return, so 403 stays out. */
export function noteReadFailure(fileId: string, error: unknown) {
  if (![404, 410].includes(readStatus(error) ?? 0)) return;
  appAtomRegistry.update(missingFilesAtom, (ids) => new Set([...ids, fileId]));
}

export const isFileMissing = (fileId: string) => appAtomRegistry.get(missingFilesAtom).has(fileId);

export const useMissingFiles = () => useAtomValue(missingFilesAtom);

export const useIsFileMissing = (fileId: string) =>
  useAtomValue(missingFilesAtom, (ids) => ids.has(fileId));
