import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ThreadSelectionState } from "@t3tools/client-runtime/state/thread-selection";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import { findSearchTokenRanges, splitSearchText } from "@t3tools/shared/paletteSearch";
import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import type { useThreadListActions } from "../features/home/useThreadListActions";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useLandscapeColors } from "./Landscape";
import type { ReadingState, TimelineRow } from "./shell";
import { ThreadMenu } from "./ThreadMenu";
import { PullRequestMark } from "./ThreadPullRequests";
import type { useReading, useThreadSpaces } from "./useReading";

/** What every row of a list shares. */
export interface ThreadRowContext extends Pick<ReturnType<typeof useReading>, "hosts"> {
  /** Whether actions reach the computer now, unlike `shownState`, which waits before it says so. */
  readonly live: (environmentId: string) => boolean;
  readonly shownState: (environmentId: string) => ReadingState;
  /** Whether this device is online, so a missing computer is the one that is away. */
  readonly connected: boolean;
  readonly spaces: ReturnType<typeof useThreadSpaces>["spaces"];
  readonly spaceOf: ReturnType<typeof useThreadSpaces>["spaceOf"];
  readonly actions: ReturnType<typeof useThreadListActions>;
  readonly drafted: ReadonlySet<string>;
  readonly selectedKey: string | null;
  readonly now: number;
  readonly selection: ThreadSelectionState;
  readonly onSelect: (thread: EnvironmentThreadShell) => void;
  readonly onToggle: (thread: EnvironmentThreadShell) => void;
}

function Passage({ match, query }: { match: EnvironmentThreadSearchMatch; query: string }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
      {match.source === "user"
        ? gt({ context: "label before a search snippet the user wrote" })`You:`
        : gt({ context: "label before a search snippet the agent wrote" })`Agent:`}{" "}
      {splitSearchText(match.snippet, findSearchTokenRanges(match.snippet, query)).map((part) => (
        <Text
          key={part.start}
          style={part.highlighted ? { color: colors.text, fontWeight: "700" } : undefined}
        >
          {part.text}
        </Text>
      ))}
    </Text>
  );
}

/** A thread in the list and in search. `first` and `last` end the line that joins a day's rows. */
export function ThreadRow({
  row,
  time,
  first,
  last,
  match,
  onPress,
  hosts,
  live,
  connected,
  spaces,
  spaceOf,
  actions,
  drafted,
  selectedKey,
  now,
  selection,
  onSelect,
  onToggle,
}: ThreadRowContext & {
  row: TimelineRow;
  time: string;
  first: boolean;
  last: boolean;
  /** The passage a search found, with the query it was found for. */
  match?: { readonly passage: EnvironmentThreadSearchMatch; readonly query: string } | undefined;
  onPress: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { thread, value, masked } = row;
  const key = scopedThreadKey(thread.environmentId, thread.id);
  const picking = selection.active;
  const picked = selection.active && selection.selectedKeys.has(key);
  const selected = picking ? picked : key === selectedKey;
  const space = spaceOf(thread.environmentId, thread.id);
  const active = value === "questions" || value === "running";
  const color =
    value === "questions" || value === "limited"
      ? colors.question
      : value === "failed"
        ? colors.danger
        : colors.accent;
  const status =
    value === "questions"
      ? resolveThreadRequest(thread) === "approval"
        ? gt`Approval`
        : gt`Question`
      : value === "pending"
        ? gt({ context: "thread row state" })`Queued`
        : value === "running"
          ? gt({ context: "thread row state" })`Working`
          : value === "failed"
            ? gt`Failed`
            : value === "limited"
              ? gt`Limit reached`
              : value === "unread"
                ? gt`Unread`
                : null;
  const facts = [
    ...(drafted.has(key) ? [gt`Draft`] : []),
    ...(thread.pinnedAt ? [gt({ context: "thread state" })`Pinned`] : []),
    ...(effectiveSnoozed(thread, { now: new Date(now).toISOString() })
      ? [gt({ context: "thread state" })`Snoozed`]
      : thread.settledOverride === "settled"
        ? [gt({ context: "thread state" })`Settled`]
        : []),
    hosts.find((host) => host.environmentId === thread.environmentId)?.environmentLabel ??
      thread.environmentId,
    ...(space && space.id !== "personal" && !masked ? [space.name] : []),
  ];
  const content = (
    <Pressable
      accessibilityRole={picking ? "checkbox" : "button"}
      accessibilityState={picking ? { checked: picked } : { selected }}
      disabled={picking && value === "pending"}
      style={({ pressed }) => [
        styles.row,
        (pressed || selected) && { backgroundColor: colors.surface },
      ]}
      onPress={() => (picking ? onToggle(thread) : onPress(thread))}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.time, { color: colors.night ? "#c0cde8" : colors.muted }]}
      >
        {time}
      </Text>
      <View style={styles.rail}>
        {first && last ? null : (
          <View
            style={[
              styles.line,
              { backgroundColor: colors.night ? "#39496c" : "#c3d0ea" },
              first && { top: 18 },
              last ? { height: 18 } : { bottom: 0 },
            ]}
          />
        )}
        <View
          style={[
            styles.dot,
            {
              backgroundColor:
                value === "questions" && !colors.night
                  ? "#cd6417"
                  : value
                    ? color
                    : row.offline
                      ? colors.muted
                      : colors.night
                        ? "#697c9f"
                        : "#8da2c9",
              borderColor: !active
                ? selected
                  ? colors.surface
                  : colors.paper
                : value === "questions"
                  ? colors.night
                    ? "#533b42"
                    : "#ffe4c5"
                  : colors.night
                    ? "#283e68"
                    : "#dce8ff",
            },
            active && { width: 15, height: 15, marginTop: 11 },
          ]}
        />
      </View>
      <View style={styles.body}>
        <Text
          numberOfLines={2}
          style={{
            color: colors.text,
            fontSize: 15,
            lineHeight: 20,
            fontWeight: value === "questions" ? "600" : "500",
            letterSpacing: -0.3,
          }}
        >
          {masked ? gt`Private thread` : thread.title}
        </Text>
        {match ? <Passage match={match.passage} query={match.query} /> : null}
        <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 12, lineHeight: 16 }}>
          {facts.join(" · ")}
          {status ? (
            <>
              {" · "}
              <Text style={{ color, fontWeight: "500" }}>{status}</Text>
            </>
          ) : null}
          {masked ? null : <PullRequestMark thread={thread} />}
          {row.offline ? ` · ${connected ? gt`Computer asleep` : gt`Offline`}` : null}
        </Text>
      </View>
      {picking && value !== "pending" ? (
        <View style={styles.check}>
          <SymbolView
            name={picked ? "checkmark.circle.fill" : "circle"}
            size={22}
            tintColor={picked ? colors.accent : colors.muted}
          />
        </View>
      ) : null}
    </Pressable>
  );
  if (picking || value === "pending") return content;
  return (
    <ThreadMenu
      thread={thread}
      live={live(thread.environmentId)}
      actions={actions}
      spaces={spaces}
      spaceId={space?.id}
      masked={masked}
      onSelect={() => onSelect(thread)}
    >
      {content}
    </ThreadMenu>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", paddingLeft: 12, paddingRight: 14 },
  time: {
    width: 36,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
    fontSize: 11.5,
    lineHeight: 20,
    paddingTop: 8,
  },
  rail: { width: 24, alignItems: "center" },
  line: { position: "absolute", top: 0, width: 1 },
  dot: { width: 12, height: 12, borderRadius: 8, borderWidth: 3, marginTop: 12 },
  body: { flex: 1, paddingTop: 8, paddingBottom: 9, gap: 4 },
  check: { justifyContent: "center", paddingLeft: 12 },
});
