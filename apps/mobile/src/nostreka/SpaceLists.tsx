import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useNavigation } from "@react-navigation/native";
import { part, plural, useGT } from "gt-react-native";
import { useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SymbolView } from "../components/ui/AppSymbol";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { RefreshControl } from "../components/ui/RefreshControl";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useLandscapeColors } from "./Landscape";
import { mixTasks, type SpaceProjectTasks, type TaskTab } from "./spaceActivity";

/** One row of a page. The page is one list, so hundreds of tasks scroll as well as five. */
export interface PageItem {
  readonly key: string;
  readonly kind: string;
  readonly render: () => ReactElement;
}

/** How far a person scrolls before the page holds what they read in place. */
const READING_FROM = 80;

/** Room for the buttons under a field, which have to stay above the keyboard with it. */
const FIELD_ACTIONS = 92;

/** Keeps the field in use and its buttons above the keyboard. It cannot stand in the iOS marker. */
function WritingScrollView(props: ComponentProps<typeof KeyboardAwareScrollView>) {
  return <KeyboardAwareScrollView {...props} bottomOffset={FIELD_ACTIONS} />;
}

export function PageList({
  items,
  header,
  writes = false,
  extraData,
  scrollHandlers,
  refresh,
}: {
  items: readonly PageItem[];
  header?: ReactElement;
  /** Whether the header holds a long form. The page around it must not avoid the keyboard then. */
  writes?: boolean;
  extraData?: unknown;
  /** Pulling the list down reads it again. */
  refresh?: { readonly active: boolean; readonly onRefresh: () => void };
  scrollHandlers?: Pick<
    ComponentProps<typeof AnimatedLegendList>,
    "onScrollBeginDrag" | "onScrollEndDrag" | "onMomentumScrollBegin" | "onMomentumScrollEnd"
  >;
}) {
  const { bottom } = useSafeAreaInsets();
  // At the top the page must grow downwards, or a new section would push the header away.
  const [reading, setReading] = useState(false);
  return (
    <AnimatedLegendList
      {...scrollHandlers}
      renderScrollComponent={writes ? WritingScrollView : NativeScrollView}
      data={items}
      extraData={extraData}
      keyExtractor={(item) => item.key}
      getItemType={(item) => item.kind}
      renderItem={({ item }) => item.render()}
      onScroll={({ nativeEvent }) => setReading(nativeEvent.contentOffset.y > READING_FROM)}
      maintainVisibleContentPosition={{ data: reading, size: true }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ paddingTop: 14, paddingBottom: bottom + 24 }}
      style={{ flex: 1 }}
      {...(header ? { ListHeaderComponent: header } : {})}
      {...(refresh
        ? {
            refreshControl: (
              <RefreshControl refreshing={refresh.active} onRefresh={refresh.onRefresh} />
            ),
          }
        : {})}
    />
  );
}

export function SectionHeading({
  title,
  count,
  action,
}: {
  title: string;
  count?: string | undefined;
  /** Leads to all of what the section shows a part of. */
  action?: { readonly label: string; readonly onPress: () => void } | undefined;
}) {
  const colors = useLandscapeColors();
  const heading = (
    <Text
      accessibilityRole="header"
      accessibilityLabel={count ? `${title}, ${count}` : title}
      style={{
        color: colors.text,
        fontWeight: "600",
        fontSize: 18,
        paddingHorizontal: 16,
        paddingTop: 22,
        paddingBottom: 6,
        flexShrink: 1,
      }}
    >
      {title}
      {count ? (
        <Text style={{ color: colors.muted, fontSize: 14, fontWeight: "400" }}>{`  ${count}`}</Text>
      ) : null}
    </Text>
  );
  if (!action) return heading;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
      {heading}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        onPress={action.onPress}
        style={{
          minHeight: 44,
          marginBottom: -5,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 16,
        }}
      >
        <Text style={{ color: colors.accent, fontSize: 14, fontWeight: "600" }}>
          {action.label}
        </Text>
        <SymbolView name="chevron.right" size={12} tintColor={colors.accent} />
      </Pressable>
    </View>
  );
}

export function PageRow({
  title,
  subtitle,
  trailing,
  onPress,
}: {
  title: string;
  subtitle?: string | undefined;
  trailing?: string | undefined;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: 12,
        minHeight: 48,
        marginHorizontal: 16,
        paddingVertical: 9,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        backgroundColor: pressed ? colors.surface : undefined,
      })}
    >
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text numberOfLines={3} style={{ color: colors.text, fontSize: 15, lineHeight: 20 }}>
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13, lineHeight: 17 }}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ? <Text style={{ color: colors.muted, fontSize: 13 }}>{trailing}</Text> : null}
    </Pressable>
  );
}

/** Stands where rows will be, at the height of a usual one. */
function PlaceholderRow() {
  const colors = useLandscapeColors();
  return (
    <View
      style={{
        height: 60,
        marginHorizontal: 16,
        justifyContent: "center",
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
      }}
    >
      <View
        style={{ width: "64%", height: 11, borderRadius: 6, backgroundColor: colors.surface }}
      />
    </View>
  );
}

export function placeholders(section: string, count: number, loading: string): PageItem[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `${section}/waiting/${index}`,
    kind: "placeholder",
    render: () => (
      <View
        accessible={index === 0}
        accessibilityLabel={index === 0 ? loading : undefined}
        accessibilityElementsHidden={index > 0}
        importantForAccessibility={index > 0 ? "no-hide-descendants" : "yes"}
      >
        <PlaceholderRow />
      </View>
    ),
  }));
}

export const noteItem = (key: string, children: ReactNode): PageItem => ({
  key,
  kind: "note",
  render: () => (
    <View style={{ alignItems: "flex-start", paddingHorizontal: 16, paddingTop: 14 }}>
      {children}
    </View>
  ),
});

/** How much waits for the person. */
export function WaitingBadge({ count }: { count: number }) {
  const colors = useLandscapeColors();
  return (
    <View
      style={{
        minWidth: 20,
        alignItems: "center",
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 11,
        backgroundColor: colors.night ? "#533b42" : "#ffe4c5",
      }}
    >
      <Text
        maxFontSizeMultiplier={1.4}
        style={{
          color: colors.question,
          fontSize: 13,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
        }}
      >
        {count}
      </Text>
    </View>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  const colors = useLandscapeColors();
  return <Text style={{ color: colors.muted, lineHeight: 20 }}>{children}</Text>;
}

const SHOWN = 5;

export function useOpenCount() {
  const gt = useGT();
  return (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} open`, other: part`${{ count }} open` })}`;
}

/** Tasks in three tabs, for one project or for all projects of a Space. */
export function useTaskList({
  projects,
  loading,
  incomplete,
  onAll,
}: {
  /** Null while there is nothing to show, not even an older answer. */
  projects: readonly SpaceProjectTasks[] | null;
  /** Whether the first answer is still on its way. */
  loading: boolean;
  incomplete: boolean;
  /** Opens every task. Missing for a home that cannot list them. */
  onAll?: (() => void) | undefined;
}): PageItem[] {
  const gt = useGT();
  const openCount = useOpenCount();
  const navigation = useNavigation();
  const [tab, setTab] = useState<TaskTab>("inProgress");
  const [only, setOnly] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const title = gt`Tasks`;
  // A project that left the Space stops filtering.
  const filter = projects?.find((project) => project.id === only);
  const from = filter ? [filter] : (projects ?? []);
  const choose = (next: TaskTab) => {
    setTab(next);
    setAll(false);
  };
  const tabs = (
    <TaskTabs
      tab={tab}
      onTab={choose}
      projects={projects ?? []}
      project={filter}
      onProject={(id) => {
        setOnly(id);
        setAll(false);
      }}
    />
  );
  const heading = (count?: string): PageItem[] => [
    {
      key: "tasks",
      kind: "heading",
      render: () => <SectionHeading title={title} count={count} />,
    },
    { key: "tasks/tabs", kind: "tabs", render: () => tabs },
  ];
  if (!projects)
    return loading ? [...heading(), ...placeholders("tasks", SHOWN, gt`Loading…`)] : [];
  const filled = projects.some(
    (project) => project.inProgress.length || project.ready.length || project.closed.length,
  );
  const missing = incomplete
    ? [noteItem("tasks/incomplete", <Muted>{gt`Some results may be missing.`}</Muted>)]
    : [];
  const everything: PageItem[] = onAll
    ? [
        {
          key: "tasks/all",
          kind: "more",
          render: () => <MoreRow label={gt`All tasks`} onPress={onAll} />,
        },
      ]
    : [];
  // Tasks that are open but neither ready nor taken are only on the board.
  if (!filled)
    return onAll && projects.some((project) => project.open)
      ? [
          { key: "tasks", kind: "heading", render: () => <SectionHeading title={title} /> },
          ...everything,
          ...missing,
        ]
      : missing;
  const counts = from.flatMap((project) => project.open ?? []);
  const count = counts.reduce((sum, open) => sum + open, 0);
  const rows = mixTasks(from, tab);
  const empty = {
    inProgress: gt`Nobody is working on a task right now.`,
    ready: gt`Nothing is waiting for an agent.`,
    closed: gt`Nothing was closed in the last 30 days.`,
  };
  return [
    ...heading(counts.length ? openCount(count) : undefined),
    ...(rows.length ? [] : [noteItem("tasks/empty", <Muted>{empty[tab]}</Muted>)]),
    ...rows.slice(0, all ? undefined : SHOWN).map(({ task, project }) => ({
      key: `task/${project.id}/${task.ref}`,
      kind: "row",
      render: () => (
        <PageRow
          title={task.title}
          subtitle={
            projects.length > 1 && !filter
              ? project.name
              : [`#${task.ref}`, task.owner, task.message].filter(Boolean).join(" · ")
          }
          onPress={() => navigation.navigate("TetTask", { spaceId: project.id, issue: task.ref })}
        />
      ),
    })),
    // The board has all but the tasks closed more than a week ago.
    ...(rows.length > SHOWN && !all && (!onAll || tab === "closed")
      ? [
          {
            key: "tasks/more",
            kind: "more",
            render: () => <MoreRow label={gt`Show more`} onPress={() => setAll(true)} />,
          },
        ]
      : []),
    ...everything,
    ...missing,
  ];
}

export function MoreRow({
  label,
  expanded,
  onPress,
}: {
  label: string;
  /** Set for a row that shows and hides the rows after it. */
  expanded?: boolean;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      style={{
        minHeight: 46,
        marginHorizontal: 16,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
      }}
    >
      <Text style={{ color: colors.accent, fontWeight: "600", flexShrink: 1 }}>{label}</Text>
      {expanded === undefined ? null : (
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={12}
          tintColor={colors.accent}
        />
      )}
    </Pressable>
  );
}

export function TabPill({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: "center" }}
    >
      <View
        style={{
          paddingHorizontal: 11,
          paddingVertical: 7,
          borderRadius: 17,
          backgroundColor: selected ? colors.surface : undefined,
        }}
      >
        <Text style={{ color: selected ? colors.accent : colors.muted, fontWeight: "600" }}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

function TaskTabs({
  tab,
  onTab,
  projects,
  project,
  onProject,
}: {
  tab: TaskTab;
  onTab: (tab: TaskTab) => void;
  projects: readonly SpaceProjectTasks[];
  project: SpaceProjectTasks | undefined;
  onProject: (id: string | null) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const labels = {
    inProgress: gt({ context: "tasks an agent works on" })`In progress`,
    ready: gt({ context: "tasks an agent can start" })`Ready`,
    closed: gt({ context: "closed tasks" })`Done`,
  };
  const choices: AppBarMenuItem[] = [
    {
      id: "all",
      title: gt({ context: "projects inside a Space" })`All projects`,
      selected: !project,
      onPress: () => onProject(null),
    },
    ...projects.map(({ id, name }) => ({
      id: `project:${id}`,
      title: name,
      selected: id === project?.id,
      onPress: () => onProject(id),
    })),
  ];
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 8,
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {(["inProgress", "ready", "closed"] as const).map((key) => {
          return (
            <TabPill
              key={key}
              label={labels[key]}
              selected={key === tab}
              onPress={() => onTab(key)}
            />
          );
        })}
      </View>
      {projects.length > 1 ? (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={
            project
              ? gt({
                  context: "projects inside a Space",
                })`Filter by project, ${{ project: project.name }}`
              : gt({ context: "projects inside a Space" })`Filter by project`
          }
          actions={menuActionsFromAppBarItems(choices)}
          onPressAction={({ nativeEvent }) =>
            findAppBarMenuItem(choices, nativeEvent.event)?.onPress()
          }
        >
          <View
            style={{
              minHeight: 44,
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: 8,
            }}
          >
            <Text numberOfLines={1} style={{ color: colors.muted, flexShrink: 1 }}>
              {project?.name ?? gt({ context: "projects inside a Space" })`All projects`}
            </Text>
            <SymbolView name="chevron.down" size={12} tintColor={colors.muted} />
          </View>
        </Menu>
      ) : null}
    </View>
  );
}
