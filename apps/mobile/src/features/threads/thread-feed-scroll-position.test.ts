import { describe, expect, it } from "vite-plus/test";
import {
  hasThreadFeedLanded,
  resolveNewsPosition,
  resolveThreadFeedReflowAnchor,
  resolveThreadFeedSubmissionAnchor,
} from "./thread-feed-scroll-position";

describe("resolveThreadFeedSubmissionAnchor", () => {
  it("anchors the first user message in a thread", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "first-message",
        hasStartedTurn: false,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBe("first-message");
  });

  // regression: #7897 stop pushing follow-up messages to the top
  it("does not anchor a thread that has already started a turn", () => {
    expect(
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: null,
        submittedMessageId: "second-message",
        hasStartedTurn: true,
        hasUserMessage: false,
        deliveryDeferred: false,
        queuedMessageCount: 0,
      }),
    ).toBeNull();
  });
});

describe("resolveThreadFeedReflowAnchor", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const positions = [0, 100, 2100];
  const sizes = [100, 2000, 50];
  const state = {
    start: 0,
    end: 2,
    positionAtIndex: (index: number) => positions[index]!,
    sizeAtIndex: (index: number) => sizes[index]!,
  };

  // regression: #45206 width changes anchor the passage under the reading line, not a row's top
  it("anchors the reading line's place inside a long row whose top is off screen", () => {
    expect(resolveThreadFeedReflowAnchor(rows, state, 1600)).toEqual({
      key: "b",
      ratio: 0.75,
      size: 2000,
    });
  });

  it("finds no anchor when the reading line is past the visible rows", () => {
    expect(resolveThreadFeedReflowAnchor(rows, state, 2150)).toBeUndefined();
  });
});

describe("the line above new messages", () => {
  // The question is at 1000, a long answer at 1100 and the line's own row at 4100.
  const keys = ["old", "question", "answer", "news"];
  const positions = [0, 1000, 1100, 4100];
  const list = (scroll: number, start: number, sizes: ReadonlyArray<number | undefined>) => ({
    scroll,
    scrollLength: 800,
    start,
    indexByKey: (key: string) => (keys.includes(key) ? keys.indexOf(key) : undefined),
    positionByKey: (key: string) => positions[keys.indexOf(key)],
    positionAtIndex: (index: number) => positions[index]!,
    sizeAtIndex: (index: number) => sizes[index],
  });
  const measured = [1000, 100, 3000, 500];
  const news = { rowId: "news", headerSize: 0, bottomInset: 100 };

  it("waits for the offset the list was sent to", () => {
    const landing = { rowId: "question", offset: 20 };
    // The jump is over, but the list still reports the end it opened at.
    expect(hasThreadFeedLanded(list(3800, 2, measured), landing)).toBe(false);
    expect(hasThreadFeedLanded(list(1020, 1, measured), landing)).toBe(true);
    expect(hasThreadFeedLanded(list(3800, 2, measured), { rowId: "gone", offset: 0 })).toBe(true);
  });

  it("is reached on screen or above, and only between measured rows", () => {
    expect(resolveNewsPosition(list(1020, 1, measured), news)).toBe("below");
    expect(resolveNewsPosition(list(3800, 2, measured), news)).toBe("reached");
    expect(resolveNewsPosition(list(4700, 3, measured), news)).toBe("reached");
    expect(resolveNewsPosition(list(3800, 2, [1000, 100, undefined, 500]), news)).toBeNull();
    expect(resolveNewsPosition(list(0, 0, measured), { ...news, rowId: "unloaded" })).toBeNull();
  });
});
