import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useAppForeground } from "../lib/appState";
import { useNowMinuteMs } from "../lib/clock";
import { useOpenPullRequest } from "../native/useOpenPullRequest";
import {
  isActive,
  isMerged,
  plannedReleases,
  pullName,
  pullsOf,
  releasesOf,
  scheduleOf,
  tasksOf,
  type PlannedRelease,
  type SpacePull,
  type SpaceRelease,
} from "./delivery";
import { useLandscapeColors } from "./Landscape";
import {
  Muted,
  noteItem,
  PageList,
  PageRow,
  placeholders,
  SectionHeading,
  TabPill,
  type PageItem,
} from "./SpaceLists";
import {
  boardTaskOf,
  taskKey,
  type BoardTask,
  type ReleaseSchedule,
  type TaskBoard,
  type TaskPull,
} from "./taskBoard";
import type { Tone } from "./TaskState";
import { TetTime } from "./TetMessage";
import { Heading, LoadFailed, TetPage, useTetRead } from "./TetPage";
import { useRowTime } from "./ThreadRow";
import { useThreadSpaces } from "./useReading";
import { readTask, useKnownTasks, useTaskBoard, useTaskCount } from "./useTaskBoard";

/** Where a pull request stands and what happens to it next. */
function usePullStatus() {
  const gt = useGT();
  function queuedNext(reason: string | undefined) {
    switch (reason) {
      case "task_paused":
        return gt`The task is paused.`;
      case "needs_decision":
        return gt`Waiting for your decision.`;
      case "awaiting_answer":
        return gt`Waiting for your answer.`;
      case "held_by_other_task":
        return gt`Another task is blocking this PR.`;
      case "tasks_unavailable":
        return gt`Tasks is unavailable.`;
      case "prerequisite_stopped":
        return gt`An earlier PR is on hold.`;
      case "prerequisite_not_live":
        return gt`Waiting for an earlier change to go live.`;
      case "waiting_for_prerequisite":
        return gt`Waiting for an earlier PR.`;
      case "review_requested_from_author":
        return gt`The author needs to request a review.`;
      case "ci_retrying":
        return gt`Retrying checks.`;
      case "ci_overdue":
        return gt`Checks are taking longer than usual.`;
      default:
        return gt`It merges by itself once the review and CI pass.`;
    }
  }
  return (
    pull: TaskPull,
  ): { label: string; icon: AppSymbolName; tone: Tone; next?: string | undefined } => {
    const { state, review, ci, releasedAt, reason } = pull;
    if (releasedAt)
      return {
        label:
          reason === "published"
            ? gt({ context: "pull request state" })`Published`
            : reason === "installed"
              ? gt({ context: "pull request state" })`Installed`
              : reason === "deployed"
                ? gt({ context: "pull request state" })`Deployed`
                : gt({ context: "pull request state" })`Released`,
        icon: "checkmark.circle.fill",
        tone: "success",
      };
    if (isMerged(pull)) {
      if (reason === "deployment_waiting")
        return {
          label: gt({ context: "pull request state" })`Published`,
          icon: "checkmark.circle",
          tone: "success",
          next: gt`It waits for deployment.`,
        };
      if (reason === "publication_failed")
        return {
          label: gt`Publication failed`,
          icon: "xmark.circle",
          tone: "danger",
          next: gt`Check the publishing step in GitHub Actions.`,
        };
      if (reason === "superseded")
        return {
          label: gt({ context: "pull request state" })`Reverted`,
          icon: "slash.circle",
          tone: "muted",
          next: gt`The change was reverted before release.`,
        };
      if (reason === "release_unknown" || reason === "dispatch_unknown")
        return {
          label: gt({ context: "pull request state" })`Merged`,
          icon: "exclamationmark.triangle",
          tone: "question",
          next:
            reason === "release_unknown"
              ? gt`Couldn’t confirm the release’s source and file.`
              : gt`Check GitHub Actions. Nostreka won’t start the workflow again.`,
        };
      if (
        reason === "publication_waiting" ||
        reason === "release_revoked" ||
        reason === "release_checks"
      )
        return {
          label: gt({ context: "pull request state" })`Merged`,
          icon: "checkmark.circle",
          tone: "success",
          next:
            reason === "publication_waiting"
              ? gt`It waits for the release file on GitHub.`
              : reason === "release_checks"
                ? gt`It waits for checks and holds on the release branch.`
                : gt`Release tracking was turned off.`,
        };
      if (reason === "dispatch_refused")
        return {
          label: gt`Publication failed`,
          icon: "xmark.circle",
          tone: "danger",
          next: gt`The release workflow did not start. Check its inputs and permissions.`,
        };
      if (reason === "main_ci_failed")
        return {
          label: gt`CI failed on main`,
          icon: "xmark.circle",
          tone: "danger",
          next: gt`The author needs to fix the failed checks on main.`,
        };
      if (reason === "deployment_slow")
        return {
          label: gt`Delayed`,
          icon: "clock",
          tone: "question",
          next: gt`Deployment is taking longer than usual.`,
        };
      if (reason === "main_ci_retrying")
        return {
          label: gt({ context: "pull request state" })`Waiting for CI`,
          icon: "clock",
          tone: "question",
          next: gt`Retrying checks on main.`,
        };
      if (reason === "unreviewed_commit_merged")
        return {
          label: gt({ context: "pull request state" })`Merged`,
          icon: "exclamationmark.triangle",
          tone: "question",
          next: gt`The merged commit has no review.`,
        };
      return {
        label: gt({ context: "pull request state" })`Merged`,
        icon: "checkmark.circle",
        tone: "success",
        next: state === "merged" ? gt`It waits for a release.` : undefined,
      };
    }
    if (state === "cancelled")
      return {
        label: gt({ context: "pull request state" })`Cancelled`,
        icon: "slash.circle",
        tone: "muted",
      };
    if (review === "faults")
      return {
        label: gt({ context: "pull request state" })`Needs changes`,
        icon: "exclamationmark.triangle",
        tone: "danger",
        next: gt`The author fixes what the review found.`,
      };
    if (ci === "failed" && reason !== "ci_retrying")
      return {
        label: gt`CI failed`,
        icon: "xmark.circle",
        tone: "danger",
        next: gt`The author fixes the failed checks.`,
      };
    if (state === "stopped")
      return {
        label: gt({ context: "pull request state" })`Stopped`,
        icon: "exclamationmark.triangle",
        tone: "danger",
        next:
          reason === "prerequisite_cancelled"
            ? gt`An earlier PR was cancelled.`
            : reason === "prerequisite_superseded"
              ? gt`An earlier PR was reverted before release.`
              : reason === "prerequisite_no_rollout"
                ? gt`An earlier PR will not reach the required destination.`
                : gt`It won’t merge by itself until the author takes it up again.`,
      };
    if (review === "started")
      return {
        label: gt({ context: "pull request state" })`In review`,
        icon: "eye",
        tone: "review",
        next: queuedNext(reason),
      };
    if (ci === "pending")
      return {
        label: gt({ context: "pull request state" })`Waiting for CI`,
        icon: "clock",
        tone: "question",
        next: queuedNext(reason),
      };
    return {
      label: gt({ context: "pull request state" })`In the queue`,
      icon: "clock",
      tone: "question",
      next: queuedNext(reason),
    };
  };
}

/** The names of what a release reaches. A newer home can name a place this version does not know. */
function usePlaceNames() {
  const gt = useGT();
  const names: Record<string, string> = {
    web: gt({ context: "where a release goes" })`Web app`,
    tet: "Tet",
    browser: gt({ context: "where a release goes" })`Browser`,
    phone: gt({ context: "where a release goes" })`Phone app`,
    computer: gt({ context: "where a release goes" })`Computers`,
    deployment: gt({ context: "where a release goes" })`Services`,
  };
  return (places: readonly string[]) => places.map((place) => names[place] ?? place).join(", ");
}

/** A pull request has no title of its own here, so its task names it. */
const titleOf = ({ tasks, url }: SpacePull) => tasks[0]?.title ?? pullName(url);

function StatusMark({ pull, size = 13 }: { pull: TaskPull; size?: number }) {
  const colors = useLandscapeColors();
  const { label, icon, tone } = usePullStatus()(pull);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      <SymbolView name={icon} size={size + 1} tintColor={colors[tone]} />
      <Text style={{ color: colors[tone], fontSize: size, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

export function PullRow({ pull, titled = true }: { pull: SpacePull; titled?: boolean }) {
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { label, next } = usePullStatus()(pull);
  const [task, ...others] = pull.tasks;
  if (!task) return null;
  const title = titled ? titleOf(pull) : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[pullName(pull.url), title, label, next].filter(Boolean).join(", ")}
      onPress={() =>
        navigation.navigate("SpacePullRequest", {
          spaceId: task.project,
          issue: task.ref,
          url: pull.url,
        })
      }
      style={({ pressed }) => ({
        gap: 5,
        marginHorizontal: titled ? 16 : 0,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        backgroundColor: pressed ? colors.surface : undefined,
      })}
    >
      <Text style={{ color: colors.accent, fontSize: 13 }}>{pullName(pull.url)}</Text>
      {title ? (
        <Text
          numberOfLines={3}
          style={{ color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: "500" }}
        >
          {title}
          {others.length ? (
            <Text style={{ color: colors.muted }}>{` +${others.length}`}</Text>
          ) : null}
        </Text>
      ) : null}
      <StatusMark pull={pull} />
      {next ? (
        <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
          {next}
        </Text>
      ) : null}
    </Pressable>
  );
}

interface BoardPart {
  readonly board: TaskBoard | undefined;
  /** What to say while there is no board, or about a read that failed. */
  readonly status: PageItem | null;
}

/** A home from before `delivery` looks the same as a Space without pull requests. */
function NoDelivery() {
  const gt = useGT();
  return (
    <Muted>
      {gt`Nothing to show yet. If your tasks have pull requests, update Nostreka AI on the computer where Tet runs.`}
    </Muted>
  );
}

type PullFilter = "all" | "active" | "merged";

export function PullList({ board, status }: BoardPart) {
  const gt = useGT();
  const [filter, setFilter] = useState<PullFilter>("all");
  const pulls = pullsOf(board?.tasks ?? []);
  const shown = {
    all: pulls,
    active: pulls.filter(isActive),
    merged: pulls.filter(isMerged),
  };
  const labels = {
    all: gt({ context: "pull requests in a list" })`All`,
    active: gt({ context: "pull requests in a list" })`Active`,
    merged: gt({ context: "pull requests in a list" })`Merged`,
  };
  return (
    <PageList
      items={[
        ...(status ? [status] : []),
        ...(!board && !status ? placeholders("pulls", 6, gt`Loading…`) : []),
        ...(board && !pulls.length ? [noteItem("empty", <NoDelivery />)] : []),
        ...(pulls.length && !shown[filter].length
          ? [noteItem("none", <Muted>{gt`No matching pull requests.`}</Muted>)]
          : []),
        ...shown[filter].map((pull) => ({
          key: pull.url,
          kind: "pull",
          render: () => <PullRow pull={pull} />,
        })),
      ]}
      {...(pulls.length
        ? {
            header: (
              <View style={{ flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 5 }}>
                {(["all", "active", "merged"] as const).map((key) => (
                  <TabPill
                    key={key}
                    label={`${labels[key]}  ${shown[key].length}`}
                    selected={key === filter}
                    onPress={() => setFilter(key)}
                  />
                ))}
              </View>
            ),
          }
        : {})}
    />
  );
}

function useScheduleTime() {
  const locale = useFormattingLocale();
  return (at: number, zone: string) =>
    new Date(at).toLocaleTimeString(locale, { timeStyle: "short", timeZone: zone });
}

/** A line of time: when, what, and where it leads. */
function TimeRow({
  time,
  title,
  subtitle,
  planned = false,
  onPress,
}: {
  time: string;
  title: string;
  subtitle?: string | undefined;
  planned?: boolean;
  onPress?: (() => void) | undefined;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={[time, title, subtitle].filter(Boolean).join(", ")}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: "row",
        gap: 11,
        marginHorizontal: 16,
        paddingVertical: 11,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        backgroundColor: pressed ? colors.surface : undefined,
      })}
    >
      <Text
        style={{
          minWidth: 54,
          color: planned ? colors.accent : colors.muted,
          fontSize: 14,
          lineHeight: 20,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
        }}
      >
        {time}
      </Text>
      <View
        style={{
          width: 9,
          height: 9,
          marginTop: 6,
          borderRadius: 5,
          borderWidth: 2,
          borderColor: planned ? colors.accent : colors.success,
          backgroundColor: planned ? undefined : colors.success,
        }}
      />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{subtitle}</Text>
        ) : null}
      </View>
      {onPress ? (
        <View style={{ paddingTop: 4 }}>
          <SymbolView name="chevron.right" size={12} tintColor={colors.muted} />
        </View>
      ) : null}
    </Pressable>
  );
}

function PlannedRow({
  planned: { at, nightly },
  zone,
  onPress,
}: {
  planned: PlannedRelease;
  zone: string;
  onPress?: () => void;
}) {
  const gt = useGT();
  const time = useScheduleTime();
  return (
    <TimeRow
      planned
      time={time(at, zone)}
      title={nightly ? gt`Public browser` : gt`Planned release`}
      subtitle={gt`Only if something changed`}
      onPress={onPress}
    />
  );
}

export function ReleaseRow({
  spaceId,
  release: { id, at, repository, version, places, pulls },
}: {
  spaceId: string;
  release: SpaceRelease;
}) {
  const gt = useGT();
  const rowTime = useRowTime(useNowMinuteMs(useAppForeground()));
  const navigation = useNavigation();
  const countTasks = useTaskCount();
  const placeNames = usePlaceNames();
  return (
    <TimeRow
      time={rowTime({ date: at, time: Date.parse(at) })}
      title={version ?? gt({ context: "a version that reached people" })`Release`}
      subtitle={[repository, placeNames(places), countTasks(tasksOf(pulls).length)]
        .filter(Boolean)
        .join(" · ")}
      onPress={() => navigation.navigate("SpaceRelease", { spaceId, id })}
    />
  );
}

/** The next planned release and the newest one that happened, for the start of a Space. */
export function useReleaseSummary(
  spaceId: string,
  board: TaskBoard | undefined,
  onAll: () => void,
) {
  const gt = useGT();
  const navigation = useNavigation();
  const now = useNowMinuteMs(useAppForeground());
  const tasks = board?.tasks ?? [];
  const schedule = scheduleOf(tasks);
  const [planned] = schedule ? plannedReleases(schedule, now) : [];
  const [latest] = releasesOf(pullsOf(tasks));
  if (!planned && !latest) return [];
  const items: PageItem[] = [
    {
      key: "releases",
      kind: "heading",
      render: () => (
        <SectionHeading
          title={gt`Releases`}
          action={{ label: gt({ context: "shows every release" })`All`, onPress: onAll }}
        />
      ),
    },
  ];
  if (planned && schedule)
    items.push({
      key: "releases/planned",
      kind: "release",
      render: () => (
        <PlannedRow
          planned={planned}
          zone={schedule.zone}
          onPress={() => navigation.navigate("SpaceSchedule", { spaceId })}
        />
      ),
    });
  if (latest)
    items.push({
      key: "releases/latest",
      kind: "release",
      render: () => <ReleaseRow spaceId={spaceId} release={latest} />,
    });
  return items;
}

const SHOWN_PLANS = 3;

export function ReleaseList({ spaceId, board, status }: BoardPart & { spaceId: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  const now = useNowMinuteMs(useAppForeground());
  const tasks = board?.tasks ?? [];
  const schedule = scheduleOf(tasks);
  const planned = schedule ? plannedReleases(schedule, now) : [];
  const releases = releasesOf(pullsOf(tasks));
  const openSchedule = () => navigation.navigate("SpaceSchedule", { spaceId });
  return (
    <PageList
      items={[
        ...(status ? [status] : []),
        ...(!board && !status ? placeholders("releases", 6, gt`Loading…`) : []),
        ...(board && !releases.length && !schedule ? [noteItem("empty", <NoDelivery />)] : []),
        ...(schedule
          ? [
              {
                key: "schedule",
                kind: "heading",
                render: () => (
                  <SectionHeading
                    title={gt({ context: "when releases are planned" })`Schedule`}
                    action={{ label: gt`Full schedule`, onPress: openSchedule }}
                  />
                ),
              },
              ...planned.slice(0, SHOWN_PLANS).map((entry) => ({
                key: `planned/${entry.at}/${entry.nightly}`,
                kind: "release",
                render: () => (
                  <PlannedRow planned={entry} zone={schedule.zone} onPress={openSchedule} />
                ),
              })),
              ...(planned.length
                ? []
                : [noteItem("schedule/notes", <ScheduleNotes schedule={schedule} />)]),
            ]
          : []),
        ...(releases.length || schedule
          ? [
              {
                key: "history",
                kind: "heading",
                render: () => <SectionHeading title={gt`Latest releases`} />,
              },
            ]
          : []),
        ...(schedule && !releases.length
          ? [noteItem("none", <Muted>{gt`No release with tasks from this Space yet.`}</Muted>)]
          : []),
        ...releases.map((release) => ({
          key: `release/${release.id}`,
          kind: "release",
          render: () => <ReleaseRow spaceId={spaceId} release={release} />,
        })),
      ]}
    />
  );
}

function ScheduleNotes({ schedule }: { schedule: ReleaseSchedule }) {
  const gt = useGT();
  return (
    <View style={{ gap: 8 }}>
      {schedule.everyHours || schedule.nightlyHour !== undefined ? (
        <Muted>
          {gt`Times are in the zone ${{ zone: schedule.zone }}. A release starts only when something changed.`}
        </Muted>
      ) : null}
      {schedule.phone ? (
        <Muted>{gt`The phone app has no fixed hour. It is released at most once a day.`}</Muted>
      ) : null}
    </View>
  );
}

/** Every planned release of the next day. */
export function SpaceScheduleScreen({ route }: StaticScreenProps<{ spaceId: string }>) {
  const gt = useGT();
  const now = useNowMinuteMs(useAppForeground());
  const { board, status } = useTaskBoard(route.params.spaceId);
  const schedule = scheduleOf(board?.tasks ?? []);
  return (
    <TetPage title={gt`Release schedule`}>
      {!board ? status : null}
      {schedule ? (
        <>
          <ScheduleNotes schedule={schedule} />
          <View style={{ marginHorizontal: -16 }}>
            {plannedReleases(schedule, now).map((planned) => (
              <PlannedRow
                key={`${planned.at}/${planned.nightly}`}
                planned={planned}
                zone={schedule.zone}
              />
            ))}
          </View>
        </>
      ) : board ? (
        <Muted>{gt`No releases are planned.`}</Muted>
      ) : null}
    </TetPage>
  );
}

function TaskLinks({ title, tasks }: { title: string; tasks: readonly BoardTask[] }) {
  const navigation = useNavigation();
  return (
    <View>
      <Heading>{title}</Heading>
      <View style={{ marginHorizontal: -16 }}>
        {tasks.map((task) => (
          <PageRow
            key={taskKey(task)}
            title={task.title}
            subtitle={`#${task.ref}`}
            onPress={() =>
              navigation.navigate("TetTask", { spaceId: task.project, issue: task.ref })
            }
          />
        ))}
      </View>
    </View>
  );
}

export function SpaceReleaseScreen({ route }: StaticScreenProps<{ spaceId: string; id: string }>) {
  const { spaceId, id } = route.params;
  const gt = useGT();
  const placeNames = usePlaceNames();
  const { board, status } = useTaskBoard(spaceId);
  const release = releasesOf(pullsOf(board?.tasks ?? [])).find((entry) => entry.id === id);
  return (
    <TetPage title={gt({ context: "a version that reached people" })`Release`}>
      {!board ? status : null}
      {release ? (
        <>
          {release.version ? (
            <Heading>{[release.repository, release.version].filter(Boolean).join(" · ")}</Heading>
          ) : null}
          <Facts
            facts={[
              [gt`Released`, <TetTime key="at" at={release.at} />],
              [gt({ context: "where a release goes" })`Reaches`, placeNames(release.places)],
            ]}
          />
          <TaskLinks title={gt`Tasks`} tasks={tasksOf(release.pulls)} />
          <View>
            <Heading>{gt`Pull requests`}</Heading>
            {release.pulls.map((pull) => (
              <PullRow key={pull.url} pull={pull} titled={false} />
            ))}
          </View>
        </>
      ) : board ? (
        <Muted>{gt`This release is no longer on the list.`}</Muted>
      ) : null}
    </TetPage>
  );
}

function Facts({
  facts,
}: {
  facts: ReadonlyArray<readonly [label: string, value: React.ReactNode]>;
}) {
  const colors = useLandscapeColors();
  return (
    <View>
      {facts.map(([label, value]) =>
        value ? (
          <View
            key={label}
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              columnGap: 16,
              minHeight: 42,
              paddingVertical: 8,
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
            }}
          >
            <Text style={{ color: colors.muted, fontSize: 14 }}>{label}</Text>
            {typeof value === "string" ? (
              <Text
                selectable
                style={{ color: colors.text, fontSize: 14, fontWeight: "500", flexShrink: 1 }}
              >
                {value}
              </Text>
            ) : (
              value
            )}
          </View>
        ) : null,
      )}
    </View>
  );
}

/** One pull request: its review and checks, what happens next, and its tasks. */
export function SpacePullRequestScreen({
  route,
}: StaticScreenProps<{ spaceId: string; issue: string; url: string }>) {
  const { spaceId, issue, url } = route.params;
  const gt = useGT();
  const colors = useLandscapeColors();
  const openPullRequest = useOpenPullRequest();
  const placeNames = usePlaceNames();
  const statusOf = usePullStatus();
  const { findSpace } = useThreadSpaces();
  // The board shows it at once and knows its other tasks. The task itself is newer.
  const known = useKnownTasks([findSpace(spaceId)?.parentId ?? spaceId, spaceId]);
  const read = useCallback(
    (signal: AbortSignal) => readTask(spaceId, issue, signal),
    [spaceId, issue],
  );
  const { last, lastError, status, reload } = useTetRead(read, true);
  const own = boardTaskOf(last, spaceId, issue);
  const pull = pullsOf([...known, ...(own ? [own] : [])]).find((entry) => entry.url === url);
  const reviews = {
    started: gt({ context: "result of a review" })`In progress`,
    ok: gt({ context: "result of a review" })`No faults found`,
    faults: gt({ context: "result of a review" })`Faults found`,
    skipped: gt({ context: "result of a review" })`Not needed`,
    unavailable: gt({ context: "result of a review" })`Unavailable`,
  };
  const checks = {
    passed: gt({ context: "result of checks" })`Passed`,
    pending: gt({ context: "result of checks" })`Running`,
    failed: gt({ context: "result of checks" })`Failed`,
  };
  const { next } = pull ? statusOf(pull) : {};
  return (
    <TetPage title={pullName(url)}>
      {pull ? (
        <>
          <Heading>{titleOf(pull)}</Heading>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <StatusMark pull={pull} size={15} />
            <TetTime at={pull.at} />
          </View>
          {next ? (
            <View
              style={{
                gap: 4,
                padding: 14,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: colors.rim,
                backgroundColor: colors.quiet,
              }}
            >
              <Text style={{ color: colors.muted, fontSize: 13, fontWeight: "600" }}>
                {gt`Next step`}
              </Text>
              <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
                {next}
              </Text>
            </View>
          ) : null}
          <Facts
            facts={[
              [gt({ context: "of a pull request" })`Review`, pull.review && reviews[pull.review]],
              ["CI", pull.ci && checks[pull.ci]],
              [gt`Commit`, pull.head?.slice(0, 8)],
              [
                gt({ context: "pull request state" })`Merged`,
                pull.mergedAt && <TetTime at={pull.mergedAt} />,
              ],
              [
                gt({ context: "pull request state" })`Released`,
                pull.releasedAt && <TetTime at={pull.releasedAt} />,
              ],
              [gt({ context: "of a release" })`Version`, pull.version],
              [
                gt({ context: "where a release goes" })`Reaches`,
                pull.places && placeNames(pull.places),
              ],
            ]}
          />
          {pull.reviewText ? (
            <View style={{ gap: 6 }}>
              <Heading>{gt`What the review says`}</Heading>
              {pull.reviewedAt ? <TetTime at={pull.reviewedAt} /> : null}
              <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
                {pull.reviewText}
              </Text>
            </View>
          ) : null}
          <Button
            tone="outline"
            icon="arrow.up.right"
            label={gt`Open pull request`}
            onPress={() => void openPullRequest(url)}
          />
          <TaskLinks title={gt`Tasks`} tasks={pull.tasks} />
        </>
      ) : lastError !== undefined ? (
        <LoadFailed onRetry={reload} />
      ) : (
        (status ?? <Muted>{gt`This pull request is no longer on the task.`}</Muted>)
      )}
    </TetPage>
  );
}

/** The pull requests of one task. */
export function TaskPulls({ task }: { task: BoardTask }) {
  const gt = useGT();
  const pulls = pullsOf([task]);
  if (!pulls.length) return null;
  return (
    <View>
      <Heading>{gt`Pull requests`}</Heading>
      {pulls.map((pull) => (
        <PullRow key={pull.url} pull={pull} titled={false} />
      ))}
    </View>
  );
}
