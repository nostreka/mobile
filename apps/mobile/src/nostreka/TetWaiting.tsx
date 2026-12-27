import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { WorkspaceDetail } from "../features/layout/workspace/workspace-detail-selection";
import { appAtomRegistry } from "../state/atom-registry";
import { tetHelperRequestAtom } from "../state/threads";
import { useLandscapeColors } from "./Landscape";
import { pageNeedLabel } from "./pageNeed";
import { TetDecision } from "./TetDecision";
import { TetIntegrationCard } from "./TetIntegrationCard";
import { nostrekaTetClient as tet, waitingThread, type TetWaitingItem } from "./tetClient";
import { useConnectSession } from "./useConnectSession";

/**
 * Opens what waits where the person can answer it. Render `sheet` beside the list. `show` opens
 * a conversation: in place of a list's current page, or on top of a page.
 */
export function useOpenWaiting(show: (detail: WorkspaceDetail) => void) {
  const navigation = useNavigation();
  const [decision, setDecision] = useState<{ spaceId: string; issue: string } | null>(null);
  const open = (item: TetWaitingItem) => {
    if (item.kind === "decision") {
      setDecision(item);
      return;
    }
    if (item.kind === "signIn") {
      navigation.navigate("TetIntegration", { id: item.integration });
      return;
    }
    const thread = waitingThread(item, tet.getSnapshot());
    if (thread) {
      show({ name: "Thread", params: thread });
      return;
    }
    if (item.kind === "helper") appAtomRegistry.set(tetHelperRequestAtom, { thread: item.thread });
    show({ name: "Tet", params: undefined });
  };
  const sheet = decision ? <TetDecision {...decision} onClose={() => setDecision(null)} /> : null;
  return { open, sheet };
}

/** Says what waits, for a list. */
export function useWaitingTitle() {
  const gt = useGT();
  const m = useMessages();
  return (item: TetWaitingItem) =>
    item.masked
      ? item.kind === "signIn"
        ? gt`Something is waiting for you`
        : gt`Waiting for your answer`
      : item.kind === "signIn"
        ? gt`${{ name: item.title }} needs you to sign in`
        : item.kind === "question" && item.page
          ? pageNeedLabel(item.page, m)
          : item.kind === "action"
            ? item.action.summary
            : (item.title ?? (item.kind === "question" ? gt`Tet has a question for you` : ""));
}

/** Something in Tet's care that waits for the person, among the threads that ask a question. */
export function TetWaitingRow({
  item,
  space,
  detail,
  onOpen,
}: {
  item: TetWaitingItem;
  /** The Space's name, when it is worth telling apart. */
  space: string | undefined;
  /** Says in full what waits, in place of its source and kind. */
  detail?: string | undefined;
  onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const connected = useConnectSession().phase === "connected";
  const titleOf = useWaitingTitle();
  if (item.kind === "action" && !item.masked) {
    return (
      <View style={{ paddingHorizontal: 14 }}>
        <TetIntegrationCard
          action={item.action}
          disabled={!connected}
          space={space}
          source={{
            label: waitingThread(item, tet.getSnapshot()) ? gt`Open thread` : gt`Open Tet`,
            onOpen,
          }}
        />
      </View>
    );
  }
  // This request came without its content, so there is nothing to answer here.
  const elsewhere = item.kind === "action";
  const title = titleOf(item);
  const source = item.masked
    ? elsewhere
      ? gt`Private · Open this Space on a computer to answer.`
      : gt({ context: "an item from a hidden Space" })`Private`
    : [
        item.kind === "question"
          ? "Tet"
          : item.kind === "helper"
            ? gt`Tet’s helper`
            : item.kind === "decision"
              ? `#${item.issue}`
              : item.kind === "signIn"
                ? gt`Integration`
                : null,
        // An integration can serve several Spaces, and the home names only one.
        item.kind === "signIn" ? null : space,
      ]
        .filter(Boolean)
        .join(" · ");
  return (
    <Pressable
      accessibilityRole={elsewhere ? "text" : "button"}
      disabled={elsewhere}
      onPress={onOpen}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}
    >
      <View
        style={[
          styles.dot,
          {
            backgroundColor: colors.night ? colors.question : "#cd6417",
            borderColor: colors.night ? "#533b42" : "#ffe4c5",
          },
        ]}
      />
      <View style={{ flex: 1, gap: 4 }}>
        <Text numberOfLines={2} style={[styles.title, { color: colors.text }]}>
          {title}
        </Text>
        {item.page && item.kind === "helper" ? (
          <Text style={{ color: colors.question, fontSize: 13, lineHeight: 17, fontWeight: "500" }}>
            {pageNeedLabel(item.page, m)}
          </Text>
        ) : null}
        <Text
          numberOfLines={elsewhere || detail ? 2 : 1}
          style={{ color: colors.muted, fontSize: 12, lineHeight: 15 }}
        >
          {detail ?? source}
          {item.masked || detail ? null : (
            <Text style={{ color: colors.question, fontWeight: "500" }}>
              {" · "}
              {item.kind === "decision"
                ? item.accept
                  ? gt({ context: "task stage" })`Ready for you to try`
                  : gt({ context: "a task that needs the person's decision" })`Decision`
                : item.kind === "signIn"
                  ? gt({ context: "an integration that waits for the person to sign in" })`Sign-in`
                  : gt`Question`}
            </Text>
          )}
        </Text>
      </View>
    </Pressable>
  );
}

// The dot and text line up with the thread rows below.
const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    minHeight: 44,
    paddingLeft: 52.5,
    paddingRight: 14,
    paddingTop: 8,
    paddingBottom: 9,
    gap: 4.5,
  },
  dot: { width: 15, height: 15, borderRadius: 8, borderWidth: 3, marginTop: 3 },
  title: { fontSize: 15, lineHeight: 20, fontWeight: "600", letterSpacing: -0.3 },
});
