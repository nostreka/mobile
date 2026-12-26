import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { ThreadSnapshotLoader } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentThreadShells } from "../state/threads";
import { hasRequest, peekThread, type ThreadPeek } from "./spaceActivity";

const REPEAT_MS = 15_000;
const reads = Semaphore.makeUnsafe(3);
const UNREAD: ThreadPeek = { line: "", requests: [], failed: true };

/**
 * What a thread does or asks, read once from the computer that runs it. The list of threads carries
 * no text, and following each thread would stream all of its work. A read repeats when the thread
 * changes its state, and 15 seconds after the last one while the thread works, that read did not
 * bring what it asks now, or it asks several things, of which its shell follows only the newest.
 */
export const threadPeekAtom = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "nostreka:thread-peek",
  staleTimeMs: 60_000,
  refreshTrigger: (
    {
      environmentId,
      input: { threadId },
    }: {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly threadId: ThreadId };
    },
    query: Atom.Atom<AsyncResult.AsyncResult<ThreadPeek, unknown>>,
  ) => {
    let round = 0;
    let reading = true;
    let due = 0;
    return Atom.make((get) => {
      const thread = get(environmentThreadShells.threadShellAtom({ environmentId, threadId }));
      const result = get(query);
      if (!thread) return null;
      // Counted from the answer, so a slow read is never restarted by the next one.
      if (reading && !result.waiting) due = Date.now() + REPEAT_MS;
      reading = result.waiting;
      const { runtime, latestRun, source } = thread;
      const pending = source.pendingRuntimeRequest?.id;
      const peek = Option.getOrNull(AsyncResult.value(result));
      const repeats =
        threadRuntimeIsActive(runtime) ||
        peek?.failed === true ||
        (pending !== undefined && (!hasRequest(peek, pending) || peek!.requests.length > 1));
      if (repeats && !reading) {
        const timer = setTimeout(() => {
          round += 1;
          get.refreshSelf();
        }, due - Date.now());
        get.addFinalizer(() => clearTimeout(timer));
      }
      return [runtime?.status, latestRun?.runId, latestRun?.completedAt, pending, round].join();
    });
  },
  execute: Effect.fn("nostreka.peekThread")(function* (
    { threadId }: { readonly threadId: ThreadId },
    _emit,
    previous: Option.Option<ThreadPeek>,
  ) {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    const loader = yield* ThreadSnapshotLoader;
    const prepared = yield* SubscriptionRef.get(supervisor.prepared);
    const result = Option.isSome(prepared)
      ? yield* reads.withPermits(1)(loader.load(prepared.value, threadId))
      : null;
    return result?._tag === "present"
      ? peekThread(result.snapshot.projection, threadId)
      : { ...Option.getOrElse(previous, () => UNREAD), failed: true };
  }),
});
