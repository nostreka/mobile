import {
  isTetConflict,
  isTetOutage,
  type NostrekaTetClient,
  type TetMovePlan,
  type TetMoveResult,
  type TetThreadRef,
} from "./tetClient";

export type MoveReach = Pick<TetMovePlan, "readers" | "unavailable" | "matter">;

const RETRY_MS = 3_000;
const NOTHING_SHOWN: MoveReach = { readers: [], unavailable: [] };

const countNames = (names: readonly string[]) => {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
};

const withinNames = (next: readonly string[], shown: readonly string[]) => {
  const allowed = countNames(shown);
  for (const [name, count] of countNames(next)) {
    if ((allowed.get(name) ?? 0) < count) return false;
  }
  return true;
};

const withinMatter = (next: MoveReach["matter"], shown: MoveReach["matter"]) => {
  if (!next) return true;
  if (!shown || next.space !== shown.space) return false;
  return next.continues || !shown.continues;
};

export const withinReach = (next: MoveReach, shown: MoveReach) =>
  withinNames(next.readers, shown.readers) &&
  withinNames(next.unavailable, shown.unavailable) &&
  withinMatter(next.matter, shown.matter);

const pause = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, RETRY_MS);
    signal.addEventListener("abort", done);
  });

/** What a move would change, or null while an older home refuses to say because the thread works. */
export async function planMove(
  client: Pick<NostrekaTetClient, "previewMove">,
  ref: TetThreadRef,
  from: string,
  to: string,
): Promise<TetMovePlan | null> {
  try {
    return await client.previewMove(ref, from, to);
  } catch (error) {
    if (isTetConflict(error)) return null;
    throw error;
  }
}

/**
 * Moves a thread once it is idle, but only with the reach the person saw in `shown`. Returns the
 * new plan as `changed` when that differs, and null when `signal` ended the wait.
 */
export async function moveAsShown({
  client,
  ref,
  from,
  to,
  shown,
  signal,
  onPhase,
}: {
  readonly client: Pick<NostrekaTetClient, "previewMove" | "moveThread">;
  readonly ref: TetThreadRef;
  readonly from: string;
  readonly to: string;
  readonly shown: TetMovePlan | null;
  readonly signal: AbortSignal;
  readonly onPhase: (phase: "waiting" | "moving") => void;
}): Promise<
  | { readonly changed: TetMovePlan }
  | { readonly moved: TetMoveResult; readonly plan: TetMovePlan }
  | null
> {
  let plan = shown;
  let retried = false;
  for (;;) {
    while (!plan || plan.busy) {
      onPhase("waiting");
      try {
        plan = await planMove(client, ref, from, to);
      } catch (error) {
        if (!isTetOutage(error)) throw error;
        plan = null;
      }
      if (!plan || plan.busy) await pause(signal);
      if (signal.aborted) return null;
      retried = false;
    }
    if (!withinReach(plan, shown ?? NOTHING_SHOWN)) return { changed: plan };
    if (signal.aborted) return null;
    onPhase("moving");
    try {
      return { moved: await client.moveThread(ref, from, to, plan.preview), plan };
    } catch (error) {
      if (!isTetConflict(error)) throw error;
      const next = await planMove(client, ref, from, to);
      const repeats = retried || next?.preview === plan.preview;
      if (next && !next.busy && repeats && withinReach(next, shown ?? NOTHING_SHOWN)) throw error;
      retried = true;
      plan = next;
    }
  }
}
