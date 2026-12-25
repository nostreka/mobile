import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useMemo, useSyncExternalStore } from "react";
import * as Dialog from "../components/ui/Dialog";
import { useAppForeground } from "../lib/appState";
import {
  annotateTaskLinks,
  extractTaskLinkUids,
  messageTaskLinks,
  TASK_LINK_REFRESH_MS,
  taskStageOf,
  taskUid,
} from "./messageTaskLinks";
import { STAGES } from "./TaskState";
import { nostrekaTetClient as tet } from "./tetClient";
import { LeaveSheetContext } from "./useOpenTetLink";

const noopSubscribe = () => () => {};

/** Opens a Nostreka task link inside the app; returns false for any other href. */
export function useOpenTaskLink() {
  const gt = useGT();
  const navigation = useNavigation();
  const leaveSheet = use(LeaveSheetContext);

  return (href: string): boolean => {
    const uid = taskUid(href);
    if (!uid) return false;
    void messageTaskLinks.open(uid).then(
      (task) => {
        if (!task.spaceId || !task.issue) {
          Dialog.alert(gt`Task unavailable`, gt`Check your connection and try again.`);
          return;
        }
        leaveSheet?.();
        navigation.navigate("TetTask", { spaceId: task.spaceId, issue: task.issue });
      },
      () => {
        Dialog.alert(gt`Task unavailable`, gt`Check your connection and try again.`);
      },
    );
    return true;
  };
}

/** Resolves task links in a visible message and appends their current stage inline. */
export function useTaskLinkStages(markdown: string, streaming = false): string {
  const m = useMessages();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const uids = useMemo(
    () => (streaming ? [] : extractTaskLinkUids(markdown)),
    [markdown, streaming],
  );
  const uidsKey = uids.join(",");
  const active = !streaming && uids.length > 0 && focused && foreground && grant === "online";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls Tet home for visible task link states on mount and every minute
  useEffect(() => {
    if (!active) return;
    const readAll = () => {
      for (const uid of uidsKey.split(",")) {
        if (uid) void messageTaskLinks.read(uid);
      }
    };
    readAll();
    const timer = setInterval(readAll, TASK_LINK_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, uidsKey]);

  const stagesKey = useSyncExternalStore(
    uids.length > 0 ? messageTaskLinks.subscribe : noopSubscribe,
    () =>
      uids.length > 0 ? uids.map((uid) => messageTaskLinks.get(uid)?.stage ?? "").join(",") : "",
  );

  if (streaming || uids.length === 0 || !stagesKey.replace(/,/g, "")) return markdown;

  return annotateTaskLinks(markdown, (uid) => {
    const stage = taskStageOf(messageTaskLinks.get(uid)?.stage);
    return stage ? m(STAGES[stage].label) : undefined;
  });
}
