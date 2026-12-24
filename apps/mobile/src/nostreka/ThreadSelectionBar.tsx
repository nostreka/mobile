import {
  beginThreadSelectionDelete,
  finishThreadSelectionDelete,
  IDLE_THREAD_SELECTION,
  pruneThreadSelection,
  threadSelectionKey,
  type ThreadSelectionState,
} from "@t3tools/client-runtime/state/thread-selection";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { part, plural, useGT } from "gt-react-native";
import { useEffect, type Dispatch, type SetStateAction } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { useHardwareBack } from "../lib/backHandler";
import { Dock } from "./Dock";
import { useLandscapeColors } from "./Landscape";
import type { TimelineRow } from "./shell";
import type { ThreadRowContext } from "./ThreadRow";

/** Takes the dock's place while threads are selected. `rows` is the whole list on screen. */
export function ThreadSelectionBar({
  rows,
  rowContext: { selection: saved, actions, live, hosts },
  onChange,
}: {
  rows: readonly Pick<TimelineRow, "thread" | "value">[];
  rowContext: ThreadRowContext;
  onChange: Dispatch<SetStateAction<ThreadSelectionState>>;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const threads = rows.filter((row) => row.value !== "pending").map((row) => row.thread);
  const selection = pruneThreadSelection(saved, new Set(threads.map(threadSelectionKey)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a thread that left the list must not be selected when it returns
  useEffect(() => {
    if (selection !== saved) onChange((current) => (current === saved ? selection : current));
  }, [selection, saved, onChange]);
  const leave = () => onChange(IDLE_THREAD_SELECTION);
  useHardwareBack(selection.active, () => {
    leave();
    return true;
  });
  if (!selection.active) return null;

  const selected = threads.filter((thread) =>
    selection.selectedKeys.has(threadSelectionKey(thread)),
  );
  const count = selected.length;
  const unread = selected.filter(hasUnseenCompletion);
  const disabled = count === 0 || selection.phase === "deleting";
  const run = async (action: "archive" | "read" | "unread") => {
    const targets = action === "read" ? unread : selected;
    const reachable = targets.filter((thread) => live(thread.environmentId));
    const failures = targets
      .filter((thread) => !live(thread.environmentId))
      .map((thread) => {
        const host =
          hosts.find((entry) => entry.environmentId === thread.environmentId)?.environmentLabel ??
          thread.environmentId;
        return gt`${{ host }} is not connected.`;
      });
    const done = new Set(
      selected.filter((thread) => !targets.includes(thread)).map(threadSelectionKey),
    );
    onChange(beginThreadSelectionDelete);
    const handler =
      action === "archive"
        ? actions.archiveThreads
        : action === "read"
          ? actions.markThreadsRead
          : actions.markThreadsUnread;
    await handler(reachable, (changed, problems) => {
      for (const key of changed) done.add(key);
      failures.push(...problems);
    });
    onChange((current) => finishThreadSelectionDelete(current, done));
    if (failures.length === 0) return;
    const failed = failures.length;
    Dialog.alert(
      action === "archive"
        ? failed === 1
          ? gt`Could not archive thread`
          : gt`${plural(
              { count: failed },
              {
                one: part`Could not archive ${{ count: failed }} thread`,
                other: part`Could not archive ${{ count: failed }} threads`,
              },
            )}`
        : failed === 1
          ? gt`Could not update thread`
          : gt`${plural(
              { count: failed },
              {
                one: part`Could not update ${{ count: failed }} thread`,
                other: part`Could not update ${{ count: failed }} threads`,
              },
            )}`,
      [...new Set(failures)].join("\n"),
    );
  };
  const onAccent = colors.night ? "#13284e" : "#fff";
  return (
    <Dock>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Cancel selection`}
        onPress={leave}
        style={styles.icon}
      >
        <SymbolView name="xmark" size={18} tintColor={colors.text} />
      </Pressable>
      <Text
        accessibilityLiveRegion="polite"
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ flex: 1, color: colors.text, fontWeight: "600" }}
      >
        {count === 0
          ? gt`Select threads`
          : gt`${plural(
              { count },
              {
                one: part`${{ count }} selected`,
                other: part`${{ count }} selected`,
              },
            )}`}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={unread.length ? gt`Mark read` : gt`Mark unread`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => void run(unread.length ? "read" : "unread")}
        style={[styles.icon, disabled && styles.disabled]}
      >
        <SymbolView
          name={unread.length ? "checkmark.circle" : "envelope.badge"}
          size={20}
          tintColor={colors.text}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => void run("archive")}
        style={[
          styles.archive,
          { backgroundColor: colors.night ? "#c9dcff" : colors.accent },
          disabled && styles.disabled,
        ]}
      >
        <SymbolView name="archivebox" size={18} tintColor={onAccent} />
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{ color: onAccent, fontWeight: "600", flexShrink: 1 }}
        >
          {gt({ context: "verb, thread action" })`Archive`}
        </Text>
      </Pressable>
    </Dock>
  );
}

const styles = StyleSheet.create({
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  archive: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    height: 44,
    maxWidth: "50%",
    marginLeft: 6,
    paddingHorizontal: 16,
    gap: 6,
    borderRadius: 23,
  },
  disabled: { opacity: 0.45 },
});
