import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { createContext, use, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Keyboard, Platform, useWindowDimensions, View } from "react-native";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import {
  SwipeableScrollGateProvider,
  ThreadSwipeable,
  useSwipeableScrollGate,
} from "../features/home/thread-swipe-actions";
import { ThreadUndoNotice } from "../features/home/ThreadUndoNotice";
import { useListsThreadUndoNotice, useThreadUndoNotice } from "../features/home/thread-undo-notice";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { useLandscapeColors } from "./Landscape";

const SwipeListContext = createContext<{
  readonly width: number;
  readonly gesture: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
  readonly onWillOpen: (row: SwipeableMethods) => void;
  readonly onClose: (row: SwipeableMethods) => void;
} | null>(null);

/** Holds a list of `ThreadSwipe` rows. The list must take the scroll handlers it is given. */
export function ThreadSwipeList({
  visible,
  bottom = 8,
  children,
}: {
  visible: boolean;
  /** Where Undo shows, above the bottom of the list. */
  bottom?: number;
  children: (
    scrollHandlers: ReturnType<typeof useSwipeableScrollGate>["scrollGateHandlers"],
  ) => ReactNode;
}) {
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width);
  const gesture = useNativeGesture();
  const open = useRef<SwipeableMethods | null>(null);
  const select = useSelectWorkspaceDetail();
  const notice = useThreadUndoNotice();
  useListsThreadUndoNotice(visible);
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScrollBeginDrag: () => open.current?.close(),
  });
  const onWillOpen = (row: SwipeableMethods) => {
    // The Undo that follows would sit under the keyboard.
    Keyboard.dismiss();
    if (open.current !== row) open.current?.close();
    open.current = row;
  };
  const onClose = (row: SwipeableMethods) => {
    if (open.current === row) open.current = null;
  };
  return (
    <View style={{ flex: 1 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <SwipeableScrollGateProvider enabled={swipeEnabled}>
        <SwipeListContext value={{ width, gesture, onWillOpen, onClose }}>
          {/* Only iOS uses simultaneous swipes. On Android this would capture drags on the
              keyboard controller's wrapper before they reach the scroll view inside. */}
          {Platform.OS === "ios" ? (
            <GestureDetector gesture={gesture}>{children(scrollGateHandlers)}</GestureDetector>
          ) : (
            children(scrollGateHandlers)
          )}
        </SwipeListContext>
      </SwipeableScrollGateProvider>
      {/* Without an undo the notice shows T3's machine load, which Nostreka leaves to Fleet. */}
      {notice ? (
        <ThreadUndoNotice
          visible={visible}
          bottom={bottom}
          onOpenThread={(params) => select({ name: "Thread", params })}
        />
      ) : null}
    </View>
  );
}

/** Settle and Snooze on a swipe, taken from the thread's own menu items. */
export function ThreadSwipe({
  thread,
  items,
  children,
}: {
  thread: EnvironmentThreadShell;
  items: readonly AppBarMenuItem[];
  children: ReactNode;
}) {
  const gt = useGT();
  const { paper } = useLandscapeColors();
  const list = use(SwipeListContext);
  const settle = findAppBarMenuItem(items, "settleThread");
  const wake = findAppBarMenuItem(items, "unsnoozeThread");
  const primary = settle ?? wake ?? findAppBarMenuItem(items, "unsettleThread");
  const later = items.find((item) => "items" in item);
  const snooze = later && "items" in later ? later.items : null;
  if (!list || !primary) return children;
  const snoozeLabel = gt({ context: "verb, thread action" })`Snooze`;
  return (
    <ThreadSwipeable
      // Settled and snoozed rows stay in search, so the key must not match the one that
      // `withThreadDismissal` slides away.
      threadKey={`timeline:${thread.environmentId}:${thread.id}`}
      backgroundColor={paper}
      fullSwipeAction="primary"
      fullSwipeWidth={list.width}
      simultaneousWith={list.gesture}
      onSwipeableWillOpen={list.onWillOpen}
      onSwipeableClose={list.onClose}
      onDelete={() => {}}
      threadTitle=""
      primaryAction={{
        accessibilityLabel: primary.title,
        icon: settle ? "checkmark" : wake ? "clock" : "arrow.uturn.backward",
        label: wake ? gt({ context: "verb, thread action" })`Wake` : primary.title,
        onPress: primary.onPress,
      }}
      secondaryAction={
        snooze
          ? {
              accessibilityLabel: snoozeLabel,
              icon: "clock",
              label: snoozeLabel,
              menu: {
                title: gt`Snooze until`,
                actions: menuActionsFromAppBarItems(snooze),
                onPressAction: ({ nativeEvent }) =>
                  findAppBarMenuItem(snooze, nativeEvent.event)?.onPress(),
              },
              // The menu takes the press.
              onPress: () => {},
            }
          : null
      }
    >
      {() => children}
    </ThreadSwipeable>
  );
}
