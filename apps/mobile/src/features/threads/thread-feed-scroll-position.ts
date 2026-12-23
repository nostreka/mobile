import type { LegendListRef } from "@legendapp/list/react-native";

export interface ThreadWorkGroupScrollPosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
}

export function resolveThreadWorkGroupInitialScroll(
  rows: ReadonlyArray<{ readonly id: string }>,
  position: ThreadWorkGroupScrollPosition | undefined,
) {
  const index = position ? rows.findIndex((row) => row.id === position.rowId) : -1;
  return index >= 0 && position ? { index, viewOffset: -position.offsetWithinRow } : undefined;
}

export function resolveThreadFeedSubmissionAnchor<AnchorId>(input: {
  readonly currentAnchorMessageId: AnchorId | null;
  readonly submittedMessageId: AnchorId;
  readonly hasStartedTurn: boolean;
  readonly hasUserMessage: boolean;
  readonly queuedMessageCount: number;
  readonly deliveryDeferred: boolean;
}): AnchorId | null {
  // Keeping the first message's anchor holds a short thread in place; a follow-up never anchors.
  if (input.currentAnchorMessageId !== null) {
    return input.currentAnchorMessageId;
  }

  if (input.deliveryDeferred || input.hasStartedTurn || input.hasUserMessage) {
    return null;
  }

  return input.queuedMessageCount > 0 ? null : input.submittedMessageId;
}

export interface ThreadFeedLanding {
  readonly rowId: string;
  /** From the row's position to the point the list was sent to. */
  readonly offset: number;
}

type FeedListState = Pick<
  ReturnType<LegendListRef["getState"]>,
  "indexByKey" | "positionAtIndex" | "positionByKey" | "scroll" | "scrollLength" | "start"
> & {
  /** Undefined for a row that was never measured, though the list types it as a number. */
  readonly sizeAtIndex: (index: number) => number | undefined;
};

/** A jump can resolve before the native list reports its new offset; until then it is the old one. */
export function hasThreadFeedLanded(state: FeedListState, landing: ThreadFeedLanding): boolean {
  const position = state.positionByKey(landing.rowId);
  if (position === undefined) return true;
  const point = position + landing.offset;
  return point >= state.scroll - 2 && point < state.scroll + state.scrollLength;
}

/** Where the line stands from the reader, or null while row heights are still guessed. */
export function resolveNewsPosition(
  state: FeedListState,
  news: { readonly rowId: string; readonly headerSize: number; readonly bottomInset: number },
): "reached" | "below" | null {
  const index = state.indexByKey(news.rowId);
  const position = index === undefined ? undefined : state.positionAtIndex(index);
  if (index === undefined || position === undefined || !Number.isFinite(position)) return null;
  const bottom = state.scroll + state.scrollLength - news.bottomInset;
  if (news.headerSize + position > bottom) return "below";
  for (let row = Math.max(0, state.start); row <= index; row++) {
    if (state.sizeAtIndex(row) === undefined) return null;
  }
  return "reached";
}

export interface ThreadFeedReflowAnchor {
  readonly key: string;
  /** How far into the row the reading line falls, as a fraction of its height. */
  readonly ratio: number;
  readonly size: number;
}

/** The visible row under the reading line (in item positions) and the line's place in it. */
export function resolveThreadFeedReflowAnchor(
  rows: ReadonlyArray<{ readonly id: string }>,
  state: Pick<
    ReturnType<LegendListRef["getState"]>,
    "start" | "end" | "positionAtIndex" | "sizeAtIndex"
  >,
  readingLine: number,
): ThreadFeedReflowAnchor | undefined {
  for (let index = state.start; index <= state.end; index++) {
    const row = rows[index];
    const position = state.positionAtIndex(index);
    const size = state.sizeAtIndex(index);
    if (!row || position === undefined || !size) continue;
    if (readingLine >= position && readingLine < position + size) {
      return { key: row.id, ratio: (readingLine - position) / size, size };
    }
  }
  return undefined;
}
