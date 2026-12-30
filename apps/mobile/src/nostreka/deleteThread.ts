import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { Atom } from "effect/reactivity";
import { msg, part, plural } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../state/atom-registry";
import { isTetCallError, type NostrekaTetClient, type TetThreadRef } from "./tetClient";

type Tet = Pick<NostrekaTetClient, "call" | "getSnapshot">;

/** What the home says about the files of a thread. `kept` counts those used elsewhere. */
export interface ThreadFiles {
  readonly files: readonly {
    readonly id: string;
    readonly revisionId: string;
    readonly spaceId: string;
    readonly name: string;
  }[];
  /** Still on their way to the home. */
  readonly pending: readonly { readonly delivery: string; readonly name: string }[];
  readonly kept: number;
}
/** Null when there is nothing to say about files, as before a home keeps them. */
export type FileCheck = ThreadFiles | "failed" | null;

export interface DeleteRequest {
  readonly thread: EnvironmentThreadShell;
  /** Deletes the thread on its computer and reports a failure itself. */
  readonly remove: (deleteFiles: boolean) => Promise<boolean>;
}

export const deleteRequestAtom = Atom.make<DeleteRequest | null>(null).pipe(Atom.keepAlive);
export const openDeleteThread = (request: DeleteRequest) =>
  appAtomRegistry.set(deleteRequestAtom, request);

/**
 * The thread this phone deletes or has just deleted. Its host can announce the deletion before it
 * answers, and until then the open thread must not turn into a draft or an error.
 */
export const threadDeletionAtom = Atom.make<{
  readonly key: string;
  readonly done: boolean;
} | null>(null).pipe(Atom.keepAlive);

const seszatRef = ({ environmentId, threadId }: TetThreadRef) => ({
  source: "seszat",
  environmentId,
  threadId,
});

export async function checkThreadFiles(
  tet: Tet,
  ref: TetThreadRef,
  signal?: AbortSignal,
): Promise<FileCheck> {
  if (tet.getSnapshot().catalog?.fileDeliveryVersion !== 1) return null;
  try {
    return await tet.call<ThreadFiles>("threadFiles", "personal", { ref: seszatRef(ref) }, signal);
  } catch (error) {
    // A side thread or a subagent has no files of its own.
    return isTetCallError(error) && error.status === 404 ? null : "failed";
  }
}

/** How many files only this thread uses, and how many it shows in all. */
export function countFiles(check: FileCheck) {
  if (check === null || check === "failed") return { own: 0, all: 0 };
  const own = check.files.length + check.pending.length;
  return { own, all: own + check.kept };
}

export function deleteThreadLabel(check: FileCheck, withFiles: boolean, resolve: MessageResolver) {
  const { own, all } = countFiles(check);
  if (withFiles && own)
    return resolve(
      msg`${plural(
        { count: own },
        {
          one: part`Delete thread and ${{ count: own }} file`,
          other: part`Delete thread and ${{ count: own }} files`,
        },
      )}`,
    );
  if (all)
    return resolve(
      msg`${plural(
        { count: all },
        {
          one: part`Delete thread and keep ${{ count: all }} file`,
          other: part`Delete thread and keep ${{ count: all }} files`,
        },
      )}`,
    );
  return resolve(msg({ context: "verb, thread action" })`Delete thread`);
}

/** `kept` counts the reviewed files that stayed after all. */
export type DeleteOutcome =
  | "not-deleted"
  /** The answer was lost or refused, so all, some or none of them can be in the trash. */
  | "files-unconfirmed"
  | { readonly deleted: number; readonly kept: number };

/**
 * Deletes the thread, and only then exactly the files the person reviewed. It needs no screen: the
 * one that asked can close as soon as `remove` is done.
 */
export async function deleteThreadWithFiles(
  tet: Tet,
  ref: TetThreadRef,
  reviewed: ThreadFiles | null,
  remove: (deleteFiles: boolean) => Promise<boolean>,
): Promise<DeleteOutcome> {
  if (!(await remove(reviewed !== null))) return "not-deleted";
  if (!reviewed) return { deleted: 0, kept: 0 };
  const { files, pending } = reviewed;
  try {
    return await tet.call("deleteThreadFiles", "personal", { ref: seszatRef(ref), files, pending });
  } catch {
    return "files-unconfirmed";
  }
}
