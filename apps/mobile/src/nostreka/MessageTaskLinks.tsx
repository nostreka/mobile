import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { useAppForeground } from "../lib/appState";
import { useLandscapeColors } from "./Landscape";
import {
  extractTaskLinks,
  messageTaskLinks,
  TASK_LINK_REFRESH_MS,
  taskStageOf,
  taskUid,
  type MessageTaskLink,
  type ResolvedTaskLink,
} from "./messageTaskLinks";
import { STAGES } from "./TaskState";
import { nostrekaTetClient as tet } from "./tetClient";
import { LeaveSheetContext } from "./useOpenTetLink";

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

/** Compact live state rows for task links in a markdown block (native text cannot host inline pills). */
export function MessageTaskLinks({ markdown }: { readonly markdown: string }) {
  const links = useMemo(() => extractTaskLinks(markdown), [markdown]);
  if (links.length === 0) return null;
  return <VisibleTaskLinks links={links} />;
}

function VisibleTaskLinks({ links }: { readonly links: ReadonlyArray<MessageTaskLink> }) {
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const active = focused && foreground && grant === "online";
  const uidsKey = links.map((link) => link.uid).join(",");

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

  return (
    <>
      {links.map((link) => (
        <TaskLinkStateRow key={link.uid} link={link} />
      ))}
    </>
  );
}

function TaskLinkStateRow({ link }: { readonly link: MessageTaskLink }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const leaveSheet = use(LeaveSheetContext);
  const task = useSyncExternalStore(messageTaskLinks.subscribe, () =>
    messageTaskLinks.get(link.uid),
  );
  const [busy, setBusy] = useState(false);

  if (!task?.stage) return null;

  return (
    <ResolvedTaskRow
      uid={link.uid}
      label={task.title || link.label || `#${task.issue}`}
      task={task}
      stage={task.stage}
      busy={busy}
      onOpen={() => {
        leaveSheet?.();
        navigation.navigate("TetTask", { spaceId: task.spaceId, issue: task.issue });
      }}
      onTogglePause={() => {
        if (busy) return;
        setBusy(true);
        void messageTaskLinks
          .setPaused(link.uid, !task.paused)
          .catch(() => {
            Dialog.alert(gt`Could not update task`, gt`Check your connection and try again.`);
          })
          .finally(() => setBusy(false));
      }}
      colors={colors}
    />
  );
}

function ResolvedTaskRow({
  label,
  task,
  stage,
  busy,
  onOpen,
  onTogglePause,
  colors,
}: {
  readonly uid: string;
  readonly label: string;
  readonly task: ResolvedTaskLink;
  readonly stage: string;
  readonly busy: boolean;
  readonly onOpen: () => void;
  readonly onTogglePause: () => void;
  readonly colors: ReturnType<typeof useLandscapeColors>;
}) {
  const gt = useGT();
  const m = useMessages();
  const meta = STAGES[taskStageOf(stage)];
  const tone = colors[meta.tone];
  const stageLabel = m(meta.label);
  const canToggle = stage !== "done" && (task.go === true || task.paused === true);
  const toggleLabel = task.paused
    ? gt({ context: "verb, continues a paused task" })`Resume`
    : gt({ context: "verb, holds work on a task" })`Pause`;

  return (
    <View
      style={{
        marginTop: 6,
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: 8,
        rowGap: 2,
        paddingStart: 10,
        paddingEnd: canToggle ? 4 : 10,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.rim,
        backgroundColor: colors.quiet,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${stageLabel}`}
        onPress={onOpen}
        style={{
          flexGrow: 1,
          flexShrink: 1,
          minHeight: 44,
          paddingVertical: 6,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: 8,
          rowGap: 4,
        }}
      >
        <Text
          numberOfLines={2}
          style={{
            color: colors.text,
            fontSize: 14,
            lineHeight: 19,
            fontWeight: "500",
            flexShrink: 1,
          }}
        >
          {label}
        </Text>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: colors.rim,
            backgroundColor: colors.paper,
            flexShrink: 1,
          }}
        >
          <SymbolView name={meta.icon} size={12} tintColor={tone} />
          <Text
            style={{
              color: tone,
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "600",
              flexShrink: 1,
            }}
          >
            {stageLabel}
          </Text>
        </View>
      </Pressable>
      {canToggle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={toggleLabel}
          accessibilityState={{ busy, disabled: busy }}
          disabled={busy}
          onPress={onTogglePause}
          style={{
            minWidth: 44,
            minHeight: 44,
            paddingHorizontal: 8,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {busy ? (
            <AppActivityIndicator size="small" color={colors.accent} />
          ) : (
            <Text
              style={{
                color: colors.accent,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
              }}
            >
              {toggleLabel}
            </Text>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}
