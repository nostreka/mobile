import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { part, plural, useGT, useMessages } from "gt-react-native";
import {
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { Keyboard, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { Sheet } from "../components/ui/Sheet";
import { pageSpaceName } from "../i18n/spaceName";
import { useAppForeground } from "../lib/appState";
import { useHardwareBack } from "../lib/backHandler";
import { useNowMinuteMs } from "../lib/clock";
import { Dock } from "./Dock";
import { useLandscapeColors } from "./Landscape";
import { NewTask } from "./NewTask";
import { Muted, noteItem, PageList, placeholders, TabPill, type PageItem } from "./SpaceLists";
import {
  inTab,
  involvementOf,
  isClosed,
  matchesFilters,
  searchIndex,
  stageOf,
  TASK_STAGES,
  taskKey,
  viewTasks,
  type BoardTask,
  type TaskBoard,
  type TaskFilters,
  type TaskView,
} from "./taskBoard";
import { TaskBulkEditor, useInvolvement, usePriorityLabel } from "./TaskSettings";
import { stageLook, StageMark, STAGES } from "./TaskState";
import { Action, styles } from "./TetControls";
import { nostrekaTetClient as tet } from "./tetClient";
import { LoadFailed, TetFrame } from "./TetPage";
import { useRowTime } from "./ThreadRow";
import { useTaskBoard, useTaskChanges, useTaskCount } from "./useTaskBoard";

export const START_VIEW: TaskView = { tab: "open", query: "", filters: {}, sort: "recent" };
const NO_INDEX: ReadonlyMap<string, string> = new Map();
/** Keeps the notice above the bar that stands at the bottom while tasks are selected. */
const DOCK_HEIGHT = 68;

/** Every task of a Space or a project. */
export function TaskBoardScreen({ route }: StaticScreenProps<{ spaceId: string }>) {
  const { spaceId } = route.params;
  const gt = useGT();
  const catalog = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().catalog);
  const space = catalog?.spaces.find((entry) => entry.id === spaceId);
  const [view, setView] = useState(START_VIEW);
  return (
    <TetFrame
      title={[gt`Tasks`, pageSpaceName(space, catalog?.spaces, gt)].filter(Boolean).join(" · ")}
    >
      <TaskBoardView spaceId={spaceId} view={view} setView={setView} />
    </TetFrame>
  );
}

export function TaskBoardView({
  spaceId,
  view,
  setView,
}: {
  spaceId: string;
  /** Kept by the page, so that it outlives a look at something else there. */
  view: TaskView;
  setView: Dispatch<SetStateAction<TaskView>>;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const countTasks = useTaskCount();
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const now = useNowMinuteMs(useAppForeground());
  const rowTime = useRowTime(now);
  const { board, lastError, status, reload } = useTaskBoard(spaceId);
  /** When the board on screen was read, as the person pulled for a newer one. */
  const [pulledAt, setPulledAt] = useState<number | null>(null);
  const { change, toast } = useTaskChanges(spaceId, reload);
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [sheet, setSheet] = useState<"filters" | "edit" | "new" | null>(null);

  const tasks = board?.tasks ?? [];
  const projects = board?.projects ?? [];
  const searching = view.query.trim() !== "";
  const index = searching ? searchIndex({ tasks, projects }) : NO_INDEX;
  const shown = viewTasks(tasks, view, index, now);
  const filtered = Object.values(view.filters).some((value) => value !== undefined);
  const selected = picked ? shown.filter((task) => picked.has(taskKey(task))) : [];
  const names = new Map(projects.map((project) => [project.id, project.name]));

  // A selection never holds tasks that the person no longer sees.
  const look = (next: Partial<TaskView>) => {
    setView((current) => ({ ...current, ...next }));
    setPicked(null);
  };
  const toggle = (task: BoardTask) =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(taskKey(task))) next.add(taskKey(task));
      return next;
    });
  useHardwareBack(picked !== null, () => {
    setPicked(null);
    return true;
  });

  const waiting =
    view.tab === "open" && !searching && !filtered && !picked
      ? (["decide", "accept"] as const).flatMap((stage) => {
          const found = tasks.filter((task) => !isClosed(task) && stageOf(task) === stage);
          return found.length ? [{ stage, found }] : [];
        })
      : [];
  const empty = !board
    ? null
    : searching || filtered
      ? gt`No matching tasks.`
      : {
          open: gt`No open tasks.`,
          watch: gt`You are not watching any tasks yet. Open a task to watch it, or hold one to select several.`,
          closed: gt`Nothing was closed in the last 7 days.`,
        }[view.tab];
  const items: PageItem[] = [
    ...(lastError !== undefined
      ? [noteItem("status", <LoadFailed onRetry={reload} />)]
      : grant !== "online"
        ? [noteItem("status", status)]
        : []),
    ...(!board && lastError === undefined && grant === "online"
      ? placeholders("tasks", 8, gt`Loading…`)
      : []),
    ...waiting.map(({ stage, found }) => ({
      key: `waiting/${stage}`,
      kind: "waiting",
      render: () => (
        <WaitingEntry stage={stage} tasks={found} onPress={() => look({ filters: { stage } })} />
      ),
    })),
    ...(empty && !shown.length ? [noteItem("empty", <Muted>{empty}</Muted>)] : []),
    ...shown.map((task) => {
      const at = task.closedAt ?? task.updatedAt;
      return {
        key: taskKey(task),
        kind: "task",
        render: () => (
          <TaskRow
            task={task}
            time={rowTime({ date: at, time: Date.parse(at) })}
            project={projects.length > 1 ? names.get(task.project) : undefined}
            showNext={view.filters.stage === "accept"}
            picked={picked ? picked.has(taskKey(task)) : undefined}
            onPress={() => {
              if (picked) return toggle(task);
              Keyboard.dismiss();
              navigation.navigate("TetTask", { spaceId: task.project, issue: task.ref });
            }}
            onLongPress={() => toggle(task)}
          />
        ),
      };
    }),
    ...(board?.partial
      ? [noteItem("incomplete", <Muted>{gt`Some tasks may be missing.`}</Muted>)]
      : []),
  ];
  const tabs = {
    open: gt({ context: "tasks in a list" })`Open`,
    watch: gt({ context: "tasks in a list" })`Watching`,
    closed: gt({ context: "tasks in a list" })`Closed`,
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 12, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <SearchBox query={view.query} onChange={(query) => look({ query })} />
          <FilterButton
            count={Object.values(view.filters).filter((value) => value !== undefined).length}
            onPress={() => {
              Keyboard.dismiss();
              setSheet("filters");
            }}
          />
          <SortMenu
            sort={view.sort}
            onChange={(sort) => setView((current) => ({ ...current, sort }))}
          />
          {board?.canCreate && projects.length && grant === "online" ? (
            <DockIcon
              icon="plus"
              label={gt({ context: "a task in a project, not a conversation" })`New task`}
              onPress={() => {
                Keyboard.dismiss();
                setSheet("new");
              }}
            />
          ) : null}
        </View>
        {searching ? null : (
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {(["open", "watch", "closed"] as const).map((tab) => (
              <TabPill
                key={tab}
                label={
                  board
                    ? `${tabs[tab]}  ${tasks.filter((task) => inTab(task, tab)).length}`
                    : tabs[tab]
                }
                selected={tab === view.tab}
                onPress={() => look({ tab, filters: {} })}
              />
            ))}
          </View>
        )}
        {(searching || filtered) && board ? (
          <ActiveFilters
            view={view}
            projects={projects}
            count={countTasks(shown.length)}
            onChange={(filters) => look({ filters })}
          />
        ) : null}
      </View>
      <View style={{ flex: 1 }}>
        <PageList
          // Another view starts at its top.
          key={JSON.stringify(view)}
          items={items}
          extraData={[picked, colors]}
          {...(board
            ? {
                refresh: {
                  active: pulledAt === board.readAt && lastError === undefined,
                  onRefresh: () => {
                    setPulledAt(board.readAt);
                    reload();
                  },
                },
              }
            : {})}
        />
        {picked ? null : toast()}
      </View>
      {picked ? (
        <Dock>
          <DockIcon icon="xmark" label={gt`Cancel selection`} onPress={() => setPicked(null)} />
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{ flex: 1, color: colors.text, fontWeight: "600" }}
          >
            {gt`${plural(
              { count: selected.length },
              {
                one: part`${{ count: selected.length }} selected`,
                other: part`${{ count: selected.length }} selected`,
              },
            )}`}
          </Text>
          <Action
            label={gt({ context: "verb, selects every task in the list" })`All`}
            accessibilityLabel={gt`Select all`}
            disabled={selected.length === shown.length}
            onPress={() => setPicked(new Set(shown.map(taskKey)))}
          />
          <Button
            tone="primary"
            size="compact"
            label={gt({ context: "verb, changes settings of selected tasks" })`Edit`}
            disabled={!selected.length}
            onPress={() => setSheet("edit")}
          />
        </Dock>
      ) : null}
      {picked ? toast(DOCK_HEIGHT) : null}
      {sheet === "edit" ? (
        <TaskBulkEditor
          tasks={selected}
          canTrust={board?.canTrust === true}
          onClose={() => setSheet(null)}
          onSave={(set) => {
            change(selected, set);
            setSheet(null);
            setPicked(null);
          }}
        />
      ) : null}
      {sheet === "new" ? (
        <NewTask
          spaceId={spaceId}
          projects={projects}
          project={view.filters.project}
          onAdded={({ project, ref }) => {
            setSheet(null);
            reload();
            navigation.navigate("TetTask", { spaceId: project, issue: ref });
          }}
          // The projects may have changed, or the task was added and only the reply got lost.
          onFailed={reload}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === "filters" ? (
        <TaskFilterSheet
          tasks={viewTasks(tasks, { ...view, filters: {} }, index, now)}
          now={now}
          projects={projects}
          filters={view.filters}
          count={countTasks(shown.length)}
          stageLabel={(stage) => m(STAGES[stage].label)}
          onChange={(filters) => look({ filters })}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </View>
  );
}

function DockIcon({
  icon,
  label,
  onPress,
}: {
  icon: AppSymbolName;
  label: string;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.action}
    >
      <SymbolView name={icon} size={18} tintColor={colors.text} />
    </Pressable>
  );
}

function SearchBox({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const label = gt`Search tasks`;
  return (
    <View
      style={{
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 14,
        borderRadius: 23,
        borderWidth: 1,
        borderColor: colors.rim,
        backgroundColor: colors.quiet,
      }}
    >
      <SymbolView name="magnifyingglass" size={16} tintColor={colors.muted} />
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        value={query}
        onChangeText={onChange}
        style={{ flex: 1, minHeight: 44, paddingVertical: 8, fontSize: 16, color: colors.text }}
      />
      {query ? (
        <DockIcon icon="xmark.circle.fill" label={gt`Clear`} onPress={() => onChange("")} />
      ) : null}
    </View>
  );
}

function FilterButton({ count, onPress }: { count: number; onPress: () => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const label = gt`Filters`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count}` : label}
      onPress={onPress}
      style={[styles.action, { flexDirection: "row", gap: 3 }]}
    >
      <SymbolView
        name="slider.horizontal.3"
        size={20}
        tintColor={count ? colors.accent : colors.text}
      />
      {count ? <Text style={{ color: colors.accent, fontWeight: "600" }}>{count}</Text> : null}
    </Pressable>
  );
}

function SortMenu({
  sort,
  onChange,
}: {
  sort: TaskView["sort"];
  onChange: (sort: TaskView["sort"]) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const labels = {
    recent: gt`Recently changed`,
    priority: gt({ context: "sorts tasks" })`By priority`,
    oldest: gt`Longest untouched`,
  };
  const choices: AppBarMenuItem[] = (["recent", "priority", "oldest"] as const).map((id) => ({
    id,
    title: labels[id],
    selected: id === sort,
    onPress: () => onChange(id),
  }));
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${gt({ context: "how a list is sorted" })`Sort`}, ${labels[sort]}`}
      actions={menuActionsFromAppBarItems(choices)}
      onPressAction={({ nativeEvent }) => findAppBarMenuItem(choices, nativeEvent.event)?.onPress()}
    >
      <View style={styles.action}>
        <SymbolView
          name="arrow.up.arrow.down"
          size={20}
          tintColor={sort === "recent" ? colors.text : colors.accent}
        />
      </View>
    </Menu>
  );
}

/** Tasks that wait for the person, above the list. */
function WaitingEntry({
  stage,
  tasks,
  onPress,
}: {
  stage: "decide" | "accept";
  tasks: readonly BoardTask[];
  onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const { label, icon, tone } = STAGES[stage];
  const count = tasks.length;
  const line =
    (count === 1 ? tasks[0]?.title : undefined) ??
    (stage === "decide"
      ? gt`${plural(
          { count },
          {
            one: part`${{ count }} task waits for your decision`,
            other: part`${{ count }} tasks wait for your decision`,
          },
        )}`
      : gt`${plural(
          { count },
          { one: part`${{ count }} task to try`, other: part`${{ count }} tasks to try` },
        )}`);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        marginHorizontal: 12,
        marginBottom: 8,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: colors[tone],
        backgroundColor: pressed ? colors.surface : colors.quiet,
      })}
    >
      <SymbolView name={icon} size={20} tintColor={colors[tone]} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors[tone], fontSize: 13, fontWeight: "600" }}>{m(label)}</Text>
        <Text numberOfLines={2} style={{ color: colors.text, fontSize: 15, lineHeight: 20 }}>
          {line}
        </Text>
      </View>
      <SymbolView name="chevron.right" size={14} tintColor={colors.muted} />
    </Pressable>
  );
}

function TaskRow({
  task,
  time,
  project,
  showNext,
  picked,
  onPress,
  onLongPress,
}: {
  task: BoardTask;
  time: string;
  project: string | undefined;
  showNext: boolean;
  /** Undefined while no tasks are being selected. */
  picked: boolean | undefined;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const priorityLabel = usePriorityLabel();
  const involvement = useInvolvement().find(
    ({ value }) => value !== "report" && value === involvementOf(task),
  );
  // What waits here can be a result to try or a reviewed pull request to merge. Only the text tells.
  const result = stageOf(task) === "accept" ? task.text : undefined;
  const { children } = task;
  const closedChildren = children ? children.total - children.open : 0;
  const marks: { icon: AppSymbolName; label: string }[] = [
    ...(task.priority === 0 ? [{ icon: "flag" as const, label: priorityLabel(0) }] : []),
    ...(task.watch
      ? [
          {
            icon: "eye" as const,
            label: gt({ context: "the person follows this task" })`Watching`,
          },
        ]
      : []),
    ...(task.deep ? [{ icon: "brain" as const, label: gt`Deeper analysis` }] : []),
    ...(involvement && !isClosed(task) ? [involvement] : []),
  ];
  const progress = children?.total
    ? gt`${{ closed: closedChildren }} of ${{ total: children.total }} subtasks closed`
    : null;
  const label = [
    task.title,
    m(stageLook(task).label),
    result,
    time,
    project,
    progress,
    ...marks.map((mark) => mark.label),
    showNext ? task.next : null,
  ]
    .filter(Boolean)
    .join(", ");
  const small = { color: colors.muted, fontSize: 13, lineHeight: 18 };
  return (
    <Pressable
      accessibilityRole={picked === undefined ? "button" : "checkbox"}
      accessibilityState={picked === undefined ? undefined : { checked: picked }}
      accessibilityLabel={label}
      accessibilityActions={
        picked === undefined
          ? [{ name: "select", label: gt({ context: "verb, selects a task" })`Select` }]
          : undefined
      }
      onAccessibilityAction={onLongPress}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: 12,
        paddingHorizontal: 16,
        backgroundColor: pressed || picked ? colors.surface : undefined,
      })}
    >
      {picked === undefined ? null : (
        <View style={{ justifyContent: "center" }}>
          <SymbolView
            name={picked ? "checkmark.circle.fill" : "circle"}
            size={22}
            tintColor={picked ? colors.accent : colors.muted}
          />
        </View>
      )}
      <View
        style={{
          flex: 1,
          gap: 5,
          paddingVertical: 11,
          borderBottomWidth: 1,
          borderBottomColor: colors.line,
        }}
      >
        <Text
          numberOfLines={3}
          style={{ color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: "500" }}
        >
          {task.title}
        </Text>
        {result ? (
          <Text numberOfLines={2} style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
            {result}
          </Text>
        ) : null}
        {showNext && task.next ? (
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>{task.next}</Text>
        ) : null}
        <View
          style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 9 }}
        >
          <StageMark look={stageLook(task)} />
          <Text style={small}>{time}</Text>
          {project ? (
            <Text numberOfLines={1} style={[small, { flexShrink: 1 }]}>
              {project}
            </Text>
          ) : null}
          {children?.total ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <SymbolView name="list.bullet.indent" size={13} tintColor={colors.muted} />
              <Text style={small}>{`${closedChildren}/${children.total}`}</Text>
            </View>
          ) : null}
          {marks.map(({ icon, label: name }) => (
            <SymbolView
              key={name}
              name={icon}
              size={14}
              tintColor={icon === "eye" || icon === "flag" ? colors.accent : colors.muted}
            />
          ))}
        </View>
      </View>
    </Pressable>
  );
}

function FilterChip({
  label,
  selected,
  removes = false,
  onPress,
}: {
  label: string;
  selected: boolean;
  /** Shows that a tap removes the filter. */
  removes?: boolean;
  onPress: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={removes ? gt`Remove filter: ${{ label }}` : label}
      hitSlop={4}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 44,
        paddingHorizontal: 13,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.rim,
        backgroundColor: selected ? colors.surface : colors.quiet,
      }}
    >
      <Text
        style={{
          color: selected ? colors.accent : colors.text,
          fontWeight: selected ? "600" : "400",
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
      {removes ? <SymbolView name="xmark" size={11} tintColor={colors.accent} /> : null}
    </Pressable>
  );
}

function ActiveFilters({
  view: { filters },
  projects,
  count,
  onChange,
}: {
  view: TaskView;
  projects: TaskBoard["projects"];
  count: string;
  onChange: (filters: TaskFilters) => void;
}) {
  const colors = useLandscapeColors();
  const m = useMessages();
  const priorityLabel = usePriorityLabel();
  const involvement = useInvolvementFilters();
  const gt = useGT();
  const { stage, project, priority, involve, closedToday } = filters;
  const chip = (label: string | undefined, without: Partial<TaskFilters>) =>
    label ? (
      <FilterChip
        key={label}
        selected
        removes
        label={label}
        onPress={() => onChange({ ...filters, ...without })}
      />
    ) : null;
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        minHeight: 44,
        paddingHorizontal: 6,
      }}
    >
      <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
        {count}
      </Text>
      {closedToday ? chip(gt`Closed today`, { closedToday: undefined }) : null}
      {stage ? chip(m(STAGES[stage].label), { stage: undefined }) : null}
      {chip(projects.find(({ id }) => id === project)?.name, { project: undefined })}
      {priority === undefined
        ? null
        : chip(priorityLabel(priority === "none" ? null : priority), { priority: undefined })}
      {chip(involvement.find(({ value }) => value === involve)?.label, { involve: undefined })}
    </View>
  );
}

function useInvolvementFilters(): ReadonlyArray<{
  value: NonNullable<TaskFilters["involve"]>;
  label: string;
}> {
  const gt = useGT();
  return [...useInvolvement(), { value: "deep" as const, label: gt`Deeper analysis` }];
}

function TaskFilterSheet({
  tasks,
  now,
  projects,
  filters,
  count,
  stageLabel,
  onChange,
  onClose,
}: {
  /** The tasks to choose from, before any filter. */
  tasks: readonly BoardTask[];
  now: number;
  projects: TaskBoard["projects"];
  filters: TaskFilters;
  count: string;
  stageLabel: (stage: (typeof TASK_STAGES)[number]) => string;
  onChange: (filters: TaskFilters) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const priorityLabel = usePriorityLabel();
  const involvement = useInvolvementFilters();
  // Each choice says how many tasks it leaves with the other filters as they are.
  function choices<Name extends keyof TaskFilters>(
    name: Name,
    values: ReadonlyArray<{ value: NonNullable<TaskFilters[Name]>; label: string }>,
  ) {
    return values.flatMap(({ value, label }) => {
      const selected = filters[name] === value;
      const found = tasks.filter((task) =>
        matchesFilters(task, { ...filters, [name]: value }, now),
      );
      return found.length || selected
        ? [
            <FilterChip
              key={String(value)}
              label={`${label}  ${found.length}`}
              selected={selected}
              onPress={() => onChange({ ...filters, [name]: selected ? undefined : value })}
            />,
          ]
        : [];
    });
  }
  const section = (title: string, chips: ReactNode[]) =>
    chips.length ? (
      <View style={{ gap: 8 }}>
        <Text
          accessibilityRole="header"
          style={{ color: colors.text, fontSize: 15, fontWeight: "600" }}
        >
          {title}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{chips}</View>
      </View>
    ) : null;
  return (
    <Sheet title={gt`Filters`} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 20 }}
      >
        <View style={styles.actions}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
            {count}
          </Text>
          <Action
            label={gt`Clear filters`}
            disabled={Object.values(filters).every((value) => value === undefined)}
            onPress={() => onChange({})}
          />
        </View>
        {section(gt({ context: "where a task stands" })`Stage`, [
          ...choices("closedToday", [{ value: true, label: gt`Closed today` }]),
          ...choices(
            "stage",
            TASK_STAGES.map((value) => ({ value, label: stageLabel(value) })),
          ),
        ])}
        {projects.length > 1
          ? section(
              gt({ context: "projects inside a Space" })`Project`,
              choices(
                "project",
                projects.map(({ id, name }) => ({ value: id, label: name })),
              ),
            )
          : null}
        {section(
          gt`Priority`,
          choices(
            "priority",
            ([0, 1, 2, 3, 4, "none"] as const).map((value) => ({
              value,
              label: priorityLabel(value === "none" ? null : value),
            })),
          ),
        )}
        {section(gt`When you step in`, choices("involve", involvement))}
      </ScrollView>
    </Sheet>
  );
}
