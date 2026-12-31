// SPDX-License-Identifier: MPL-2.0
// Adapted from nostreka/nostreka@9646a59aa43d17c470cfd05be5d6f20287d9ad31 (client/file-batch.mjs).
// Mobile adaptations: types, and no work ends early because a page closed.

/** How one file of a batch ended. */
export type FileState =
  | "done"
  /** The folder has a file with this name. */
  | "taken"
  /** The file is another one than on the list. */
  | "changed"
  | "gone"
  /** It is no longer there, and nothing confirms that the file with its name in the folder is it. */
  | "other"
  /** Undoing found another file or version where it moved this one, and left it alone. */
  | "newer"
  /** No permission, or a name that cannot be used. */
  | "refused"
  /** It did not happen, and trying again can help. */
  | "failed"
  /** The connection broke and nobody knows. */
  | "unsure"
  /** Its turn never came. */
  | "waiting";

export interface FileOutcome {
  readonly state: FileState;
  readonly error?: unknown;
}

const AGAIN: readonly FileState[] = ["changed", "refused", "failed", "unsure", "waiting"];
export const againHelps = (state: FileState) => AGAIN.includes(state);

interface Failure {
  readonly name?: string;
  readonly message?: string;
  readonly status?: number | null;
}
const failureOf = (error: unknown): Failure =>
  typeof error === "object" && error !== null ? (error as Failure) : {};
const isAbort = (error: unknown) => failureOf(error).name === "AbortError";

const isLost = (error: unknown) => {
  const { status } = failureOf(error);
  return !status || [502, 503, 504].includes(status);
};

export function stateOf(error: unknown): FileState {
  const status = failureOf(error).status ?? 0;
  if (status === 404) return "gone";
  if (status === 409 || status === 416) return "changed";
  return [400, 401, 403, 413].includes(status) ? "refused" : "failed";
}

export interface BatchOptions {
  /** Stops before the next file. */
  readonly signal?: AbortSignal | undefined;
  readonly progress?: ((done: number) => void) | undefined;
}

/** `work` does one row. It throws, or answers with a state when it knows better than the error. */
export async function eachFile<Row extends object>(
  rows: readonly Row[],
  work: (row: Row) => Promise<(FileOutcome & Partial<Row>) | void>,
  { signal, progress = () => {} }: BatchOptions = {},
): Promise<(Row & FileOutcome)[]> {
  const results: (Row & FileOutcome)[] = [];
  let broken = false;
  for (const row of rows) {
    if (broken || signal?.aborted) {
      results.push({ ...row, state: "waiting", error: undefined });
      continue;
    }
    progress(results.length);
    let result: FileOutcome & Partial<Row>;
    try {
      result = { ...({ state: "done" } as FileOutcome & Partial<Row>), ...(await work(row)) };
    } catch (error) {
      const outcome: FileOutcome = isAbort(error)
        ? { state: "waiting" }
        : { state: stateOf(error), error };
      result = outcome as FileOutcome & Partial<Row>;
    }
    // Without a connection every other file would only wait for its own timeout.
    broken = result.state === "unsure";
    results.push({ ...row, error: undefined, ...result });
  }
  progress(results.length);
  return results;
}

/** `a.pdf` as `a (2).pdf`. */
export function numbered(path: string, number: number) {
  const slash = path.lastIndexOf("/") + 1;
  const dot = path.lastIndexOf(".");
  const end = dot > slash ? dot : path.length;
  return `${path.slice(0, end)} (${number})${path.slice(end)}`;
}

export interface MoveRow {
  readonly from: string;
  readonly to: string;
  readonly revisionId?: string | undefined;
  /** How an earlier attempt ended. */
  readonly state?: FileState;
}

type Found = Pick<MoveRow, "revisionId">;

/** Only the revision tells one file from another. Somebody else's can have the same name and time. */
const arrived = (row: Found, there: Found | null): FileState => {
  if (!there) return "gone";
  return there.revisionId === row.revisionId ? "done" : "other";
};

interface Settled extends FileOutcome {
  readonly to: string;
  /** What the file that moved has now. */
  readonly revisionId?: string | undefined;
}

/** Brings moved files back. Each still names its revision, so what took its place since stays. */
export const reversed = <Row extends MoveRow>(moved: readonly Row[]) =>
  moved.map((row) => ({ ...row, from: row.to, to: row.from }));

/**
 * `move` moves one file and never replaces another, and `stat` tells what is at a path. `rename`
 * finds a free name instead of stopping at a taken one.
 */
export function moveFiles<Row extends MoveRow>(
  rows: readonly Row[],
  {
    move,
    stat,
    rename = false,
    ...options
  }: BatchOptions & {
    readonly move: (
      from: string,
      to: string,
      revisionId: string | undefined,
    ) => Promise<Found | null | undefined | void>;
    readonly stat: (path: string) => Promise<Found>;
    readonly rename?: boolean;
  },
) {
  const at = async (path: string) => {
    try {
      return await stat(path);
    } catch (error) {
      if (failureOf(error).status === 404) return null;
      throw error;
    }
  };
  async function once(row: Row, to: string): Promise<Settled> {
    try {
      const answer = await move(row.from, to, row.revisionId);
      // Reading a file can give it a new revision. An older home does not tell which one.
      return { state: "done", to, revisionId: answer?.revisionId ?? row.revisionId };
    } catch (error) {
      const { status, message = "" } = failureOf(error);
      try {
        if (status === 409)
          return {
            state: (await at(to)) || /exist/i.test(message) ? "taken" : "changed",
            to,
            error,
          };
        // An earlier attempt whose answer was lost can have moved it.
        if (status === 404)
          return { state: row.state === "unsure" ? arrived(row, await at(to)) : "gone", to, error };
        if (!isLost(error)) return { state: stateOf(error), to, error };
        if (await at(row.from)) return { state: "failed", to, error };
        return { state: arrived(row, await at(to)), to, error };
      } catch {
        return { state: isLost(error) ? "unsure" : stateOf(error), to, error };
      }
    }
  }
  return eachFile<Row>(
    rows,
    async (row) => {
      let result = await once(row, row.to);
      for (let number = 2; rename && result.state === "taken" && number < 100; number++)
        result = await once(row, numbered(row.to, number));
      const { state, to, revisionId = row.revisionId, error } = result;
      const outcome =
        state === "done"
          ? { state, to, revisionId }
          : state === "unsure"
            ? { state, to, error }
            : { state, error };
      return outcome as FileOutcome & Partial<Row>;
    },
    options,
  );
}
