import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { ThreadSnapshotLoader } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentThreadShells } from "../state/threads";
import { peekThread, type ThreadPeek } from "./spaceActivity";

const WORKING_REFRESH_MS = 15_000;
const reads = Semaphore.makeUnsafe(3);
const NOTHING: ThreadPeek = { line: "", request: null };

/**
 * What a thread does or asks, read once from the computer that runs it. The list of threads carries
 * no text, and following each thread would stream all of its work. A read repeats when the thread
 * changes its state, and every 15 seconds while it works.
 */
export const threadPeekAtom = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "nostreka:thread-peek",
  staleTimeMs: 60_000,
  refreshTrigger: ({
    environmentId,
    input: { threadId },
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly threadId: ThreadId };
  }) =>
    Atom.make((get) => {
      const thread = get(environmentThreadShells.threadShellAtom({ environmentId, threadId }));
      if (!thread) return null;
      const { runtime, latestRun, source } = thread;
      let round = 0;
      if (threadRuntimeIsActive(runtime)) {
        const now = Date.now();
        round = Math.floor(now / WORKING_REFRESH_MS);
        const next = (round + 1) * WORKING_REFRESH_MS - now;
        const timer = setTimeout(() => get.refreshSelf(), next);
        get.addFinalizer(() => clearTimeout(timer));
      }
      return [
        runtime?.status,
        latestRun?.runId,
        latestRun?.completedAt,
        source.pendingRuntimeRequest?.id,
        round,
      ].join();
    }),
  execute: Effect.fn("nostreka.peekThread")(function* (
    { threadId }: { readonly threadId: ThreadId },
    _emit,
    previous: Option.Option<ThreadPeek>,
  ) {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    const loader = yield* ThreadSnapshotLoader;
    const prepared = yield* SubscriptionRef.get(supervisor.prepared);
    const result = Option.isSome(prepared)
      ? yield* reads
          .withPermits(1)(loader.load(prepared.value, threadId))
          .pipe(
            Effect.repeat({
              while: (answer) => answer._tag === "unavailable",
              times: 3,
              schedule: Schedule.spaced("5 seconds"),
            }),
          )
      : null;
    return result?._tag === "present"
      ? peekThread(result.snapshot.projection, threadId)
      : Option.getOrElse(previous, () => NOTHING);
  }),
});
