import type { LegendListRef } from "@legendapp/list/react-native";
import { expect, it } from "vite-plus/test";

import {
  leavePlaceAtSentMessage,
  rememberThreadPlace,
  scrollFromSentMessage,
  threadLeftPlace,
} from "./threadLeftPlaces";

const listAt = (scroll: number) =>
  ({
    getState: () => ({ isAtEnd: false, isFollowingEnd: false, scroll, positionByKey: () => 100 }),
    anchorVisibleContent: () => ({ key: "row" }),
  }) as unknown as LegendListRef;

it("forgets the place from before a sent message until the person scrolls away from it", () => {
  rememberThreadPlace("thread", listAt(140));
  expect(threadLeftPlace("thread")).toEqual({ rowId: "row", offset: 40 });

  // Left before the list could move to the message.
  leavePlaceAtSentMessage("thread");
  rememberThreadPlace("thread", listAt(140));
  expect(threadLeftPlace("thread")).toBeNull();

  leavePlaceAtSentMessage("thread");
  scrollFromSentMessage("thread");
  rememberThreadPlace("thread", listAt(160));
  expect(threadLeftPlace("thread")).toEqual({ rowId: "row", offset: 60 });
});
