import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "../state/atom-registry";

const missingFilesAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("missing-files"),
);

/** Files whose access was refused. Their cards stay open, because access can return. */
const refusedFilesAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("refused-files"),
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

/** Remembers a deleted file, whose card then says so, and a refused one, which can be asked for again. */
export function noteReadFailure(fileId: string, error: unknown) {
  if (!isFileGone(error)) return;
  const atom = readStatus(error) === 403 ? refusedFilesAtom : missingFilesAtom;
  appAtomRegistry.update(atom, (ids) => new Set([...ids, fileId]));
}

export function forgetReadFailure(fileId: string) {
  for (const atom of [refusedFilesAtom, missingFilesAtom])
    if (appAtomRegistry.get(atom).has(fileId))
      appAtomRegistry.update(atom, (ids) => new Set([...ids].filter((id) => id !== fileId)));
}

/** The status of the last refusal, until a read succeeds. */
export function knownReadFailure(fileId: string) {
  if (appAtomRegistry.get(missingFilesAtom).has(fileId)) return 404;
  return appAtomRegistry.get(refusedFilesAtom).has(fileId) ? 403 : null;
}

export const useMissingFiles = () => useAtomValue(missingFilesAtom);

export const useIsFileRefused = (fileId: string | undefined) =>
  useAtomValue(refusedFilesAtom, (ids) => fileId !== undefined && ids.has(fileId));

export const useIsFileMissing = (fileId: string) =>
  useAtomValue(missingFilesAtom, (ids) => ids.has(fileId));
