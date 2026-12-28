import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ThreadSelectionState } from "@t3tools/client-runtime/state/thread-selection";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import { findSearchTokenRanges, splitSearchText } from "@t3tools/shared/paletteSearch";
import { useGT } from "gt-react-native";
import { Fragment } from "react";
import { SymbolView } from "../components/ui/AppSymbol";
import { useMessageTimeFormatter } from "../features/threads/useMessageTimeFormatter";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { labeledSpaceName } from "../i18n/spaceName";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { useThreadListActions } from "../features/home/useThreadListActions";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useLandscapeColors } from "./Landscape";
import { rowLineOrder, type ReadingState, type TimelineRow } from "./shell";
import { ThreadMenu } from "./ThreadMenu";
import { PullRequestMark } from "./ThreadPullRequests";
import type { TetSpace } from "./tetClient";
import type { useReading, useThreadSpaces } from "./useReading";

/** What every row of a list shares. */
export interface ThreadRowContext extends Pick<ReturnType<typeof useReading>, "hosts"> {
  /** Whether actions reach the computer now, unlike `shownState`, which waits before it says so. */
  readonly live: (environmentId: string) => boolean;
  readonly shownState: (environmentId: string) => ReadingState;
  /** Whether this device is online, so a missing computer is the one that is away. */
  readonly connected: boolean;
  readonly spaces: ReturnType<typeof useThreadSpaces>["spaces"];
  readonly archivedSpaces: ReturnType<typeof useThreadSpaces>["archivedSpaces"];
  readonly spaceOf: ReturnType<typeof useThreadSpaces>["spaceOf"];
  readonly actions: ReturnType<typeof useThreadListActions>;
  readonly drafted: ReadonlySet<string>;
  readonly selectedKey: string | null;
  readonly now: number;
  readonly selection: ThreadSelectionState;
  /** Left out by a list that shows no archived threads. */
  readonly onUnarchive?: (thread: EnvironmentThreadShell) => void;
  /** Left out by a list that has no selection bar. */
  readonly onSelect?: (thread: EnvironmentThreadShell) => void;
  readonly onToggle?: (thread: EnvironmentThreadShell) => void;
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

export const computerName = ({ thread }: TimelineRow, { hosts }: Pick<ThreadRowContext, "hosts">) =>
  hosts.find((host) => host.environmentId === thread.environmentId)?.environmentLabel ??
  thread.environmentId;

/** For lists that are not in order of time, where an older thread needs its date. */
export function useRowTime(now: number) {
  const formatTime = useMessageTimeFormatter();
  const locale = useFormattingLocale();
  const today = new Date(now);
  return ({ date, time }: Pick<TimelineRow, "date" | "time">) => {
    const day = new Date(time);
    if (!Number.isFinite(time) || day.toDateString() === today.toDateString())
      return formatTime(date, time);
    return day.toLocaleDateString(
      locale,
      day.getFullYear() === today.getFullYear()
        ? { day: "numeric", month: "short" }
        : { month: "numeric", year: "numeric" },
    );
  };
}

/** A thread in the list and in search. `first` and `last` end the line that joins a day's rows. */
export function ThreadRow({
  row,
  time,
  first,
  last,
  match,
  title,
  detail,
  said,
  place,
  onSettle,
  onPress,
  hosts,
  live,
  connected,
  spaces,
  archivedSpaces,
  spaceOf,
  actions,
  drafted,
  selectedKey,
  now,
  selection,
  onUnarchive,
  onSelect,
  onToggle,
}: ThreadRowContext & {
  row: TimelineRow;
  time: string;
  first: boolean;
  last: boolean;
  /** The passage a search found, with the query it was found for. */
  match?: { readonly passage: EnvironmentThreadSearchMatch; readonly query: string } | undefined;
  /** Shown in place of the thread's own title, as the question it asks. */
  title?: string | undefined;
  /** What goes on in the thread, in place of its computer and Space. */
  detail?: string | undefined;
  /** What the agent said last. It takes the line, and the computer moves beside it. */
  said?: string | undefined;
  /** The Space to name, or null under a heading that names it. By default any but Personal. */
  place?: TetSpace | null | undefined;
  /** Adds a button that settles the thread. */
  onSettle?: (() => void) | undefined;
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
  const named = place === undefined ? (space?.id === "personal" ? null : space) : place;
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
    ...(thread.archivedAt ? [gt({ context: "thread state" })`Archived`] : []),
    ...(effectiveSnoozed(thread, { now: new Date(now).toISOString() })
      ? [gt({ context: "thread state" })`Snoozed`]
      : thread.settledOverride === "settled"
        ? [gt({ context: "thread state" })`Settled`]
        : []),
    ...(detail
      ? []
      : [
          ...(said ? [] : [computerName(row, { hosts })]),
          ...(named && !masked ? [labeledSpaceName(named, gt)] : []),
        ]),
  ];
  const line = [...facts, detail, said].filter(Boolean).join(" · ");
  const parts = {
    status: status ? <Text style={{ color, fontWeight: "500" }}>{status}</Text> : null,
    pullRequest: masked ? null : <PullRequestMark thread={thread} />,
    line,
  };
  const name = masked ? gt`Private thread` : thread.title;
  const settle = gt`Settle ${{ name }}`;
  const content = (
    <Pressable
      accessibilityRole={picking ? "checkbox" : "button"}
      accessibilityState={picking ? { checked: picked } : { selected }}
      // VoiceOver reads the row as one element, so the button in it is an action of the row.
      accessibilityActions={onSettle ? [{ name: "settle", label: settle }] : undefined}
      onAccessibilityAction={onSettle}
      disabled={picking && value === "pending"}
      style={({ pressed }) => [
        styles.row,
        (pressed || selected) && { backgroundColor: colors.surface },
      ]}
      onPress={() => (picking ? onToggle?.(thread) : onPress(thread))}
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
          numberOfLines={title ? undefined : 2}
          style={{
            color: colors.text,
            fontSize: 15,
            lineHeight: 20,
            fontWeight: value === "questions" ? "600" : "500",
            letterSpacing: -0.3,
          }}
        >
          {masked ? name : (title ?? name)}
        </Text>
        {match ? <Passage match={match.passage} query={match.query} /> : null}
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Text
            // With one line a row keeps its height when the words arrive.
            numberOfLines={said ? 1 : 2}
            style={{ flex: 1, color: colors.muted, fontSize: 12, lineHeight: 16 }}
          >
            {rowLineOrder(row.questions, Boolean(detail || said)).map((part, index) => (
              <Fragment key={part}>
                {parts[part]}
                {/* The pull request mark ends with its own separator, as it may show nothing. */}
                {part !== "pullRequest" && index < 2 && status && line ? " · " : null}
              </Fragment>
            ))}
            {row.offline ? ` · ${connected ? gt`Computer asleep` : gt`Offline`}` : null}
          </Text>
          {said ? (
            <Text
              numberOfLines={1}
              style={{ maxWidth: "35%", color: colors.muted, fontSize: 12, lineHeight: 16 }}
            >
              {computerName(row, { hosts })}
            </Text>
          ) : null}
        </View>
      </View>
      {onSettle ? (
        <Pressable
          // iOS would add its label to the row's own, where it already is an action.
          accessibilityElementsHidden
          accessible={Platform.OS !== "ios"}
          accessibilityRole="button"
          accessibilityLabel={Platform.OS === "ios" ? undefined : settle}
          onPress={onSettle}
          style={styles.settle}
        >
          <SymbolView name="checkmark" size={17} tintColor={colors.muted} />
        </Pressable>
      ) : null}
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
      archivedSpaces={archivedSpaces}
      spaceId={space?.id}
      masked={masked}
      onUnarchive={onUnarchive && (() => onUnarchive(thread))}
      onSelect={onSelect && (() => onSelect(thread))}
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
  settle: {
    width: 44,
    minHeight: 44,
    marginRight: -8,
    alignItems: "center",
    justifyContent: "center",
  },
  check: { justifyContent: "center", paddingLeft: 12 },
});
