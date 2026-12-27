import { useSyncExternalStore } from "react";
import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import { useNowMinuteMs } from "../lib/clock";
import { steadyNavigationThreadShellsAtom } from "../state/threads";
import { useLaunchingThreads } from "../state/use-pending-new-tasks";
import { useQueueAnswers } from "./queueAnswers";
import { timeline, visibleHostThreads, type TimelineRow } from "./shell";
import { waitingBySpace } from "./spaceActivity";
import { otherItem, requestOf } from "./spaceQueue";
import { isTetContactThreadIn, nostrekaTetClient as tet, tetWaiting } from "./tetClient";
import { useHiddenTetThreads, useReading, useThreadSpaces } from "./useReading";

/**
 * The threads and what waits for the person in every Space. The number beside a Space is the length
 * of its queue, so all places that show it read it here.
 */
export function useWaiting(visible: boolean) {
  const { catalog, contact, grant, caretakerThreads } = useSyncExternalStore(
    tet.subscribe,
    tet.getSnapshot,
  );
  const now = useNowMinuteMs(visible);
  const { state, shownState } = useReading();
  const { spaceOf, owningSpaceOf, isPrivate } = useThreadSpaces();
  const { answered } = useQueueAnswers();
  const isCaretaker = (environmentId: string, threadId: string) =>
    isTetContactThreadIn(caretakerThreads, environmentId, threadId);
  const hidden = useHiddenTetThreads();
  const threads = visibleHostThreads(
    useLaunchingThreads(useAtomValueWhileVisible(steadyNavigationThreadShellsAtom, visible)),
    hidden && hidden.filter((ref) => !isCaretaker(ref.environmentId, ref.threadId)),
    state,
  )
    // Without a Space, the thread has left for one the home has yet to name.
    .filter((thread) => spaceOf(thread.environmentId, thread.id));
  const list = timeline(
    threads,
    "all",
    shownState,
    isPrivate,
    tetWaiting({ catalog, contact, grant }, now),
  );
  /** The Space of a thread, not its project. */
  const spaceOfRow = ({ thread }: TimelineRow) =>
    owningSpaceOf(spaceOf(thread.environmentId, thread.id)?.id ?? "personal");
  const asking = list.rows.filter((row) => row.questions && !answered.has(requestOf(row)));
  // Tet asks in its own conversation, which has a button and a number of its own.
  const others = list.waiting.filter(
    (item) => item.kind !== "question" && !answered.has(otherItem(item).key),
  );
  return {
    rows: list.rows,
    asking,
    others,
    isCaretaker,
    spaceOfRow,
    counts: waitingBySpace(catalog?.spaces ?? [], [
      ...asking.map((row) => ({ spaceId: spaceOfRow(row) })),
      ...others,
    ]),
  };
}
