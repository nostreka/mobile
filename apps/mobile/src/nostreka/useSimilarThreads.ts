import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useDebouncedValue } from "../state/queries";
import { nostrekaTetClient as tet, type TetThreadRef } from "./tetClient";

export type SimilarThreads = ReadonlyMap<string, MessageId | undefined>;
type SimilarRef = TetThreadRef & { readonly source: string; readonly messageId?: string };

const NONE: SimilarThreads = new Map();
const tetOnline = () => tet.getSnapshot().grant === "online";

/**
 * Threads closest in meaning to a search, best first, keyed like `threadSearchMatchKey`, with the
 * message to open each at. Empty whenever Tet cannot answer, such as from a home without the index.
 */
export function useSimilarThreads(search: string): SimilarThreads {
  const query = search.trim();
  const sent = useDebouncedValue(query, 700);
  const online = useSyncExternalStore(tet.subscribe, tetOnline);
  const [answer, setAnswer] = useState({ query: "", threads: NONE });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks Tet once typing pauses and cancels when the query changes or the search closes
  useEffect(() => {
    if (!online || sent !== query || query.length < 3) return;
    const controller = new AbortController();
    void tet
      .call<{ refs: readonly SimilarRef[] }>(
        "similarThreads",
        "personal",
        { query, everywhere: true },
        controller.signal,
      )
      .then(({ refs }) => {
        if (controller.signal.aborted) return;
        const threads = new Map(
          refs
            .filter((ref) => ref.source === "seszat")
            .map((ref) => [
              threadSearchMatchKey({
                environmentId: EnvironmentId.make(ref.environmentId),
                threadId: ThreadId.make(ref.threadId),
              }),
              ref.messageId ? MessageId.make(ref.messageId) : undefined,
            ]),
        );
        setAnswer({ query, threads });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [online, sent, query]);
  return online && answer.query === query ? answer.threads : NONE;
}
