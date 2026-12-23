import type { LegendListRef } from "@legendapp/list/react-native";

export interface ThreadLeftPlace {
  /** The first visible row, and how far the list had scrolled past its top. */
  readonly rowId: string;
  readonly offset: number;
}

const places = new Map<string, ThreadLeftPlace>();
const MAX_PLACES = 100;
/** Threads whose reader sent something and has not scrolled since. */
const atSentMessage = new Set<string>();

export const threadLeftPlace = (threadKey: string) => places.get(threadKey) ?? null;

/** The person's own message is where they stopped now, though the list may not be there yet. */
export function leavePlaceAtSentMessage(threadKey: string): void {
  places.delete(threadKey);
  atSentMessage.add(threadKey);
}

export function scrollFromSentMessage(threadKey: string): void {
  atSentMessage.delete(threadKey);
}

/** Remembers where the person stopped reading; a thread read to its end has no place to keep. */
export function rememberThreadPlace(threadKey: string, list: LegendListRef): void {
  places.delete(threadKey);
  if (atSentMessage.delete(threadKey)) return;
  const state = list.getState();
  if (state.isAtEnd || state.isFollowingEnd) return;
  const first = list.anchorVisibleContent({ hold: false });
  const position = first && state.positionByKey(first.key);
  if (!first || position === undefined) return;
  if (places.size >= MAX_PLACES) places.delete(places.keys().next().value!);
  places.set(threadKey, { rowId: first.key, offset: state.scroll - position });
}
