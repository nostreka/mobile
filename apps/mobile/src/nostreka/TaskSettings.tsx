import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { Sheet } from "../components/ui/Sheet";
import { useLandscapeColors } from "./Landscape";
import { OptionMark } from "./QuickAnswer";
import {
  changesFor,
  commonSettings,
  isClosed,
  planOf,
  trustedPlanOf,
  type BoardTask,
  type Involvement,
  type TaskPriority,
  type TaskSet,
} from "./taskBoard";
import { useTrustAnswer } from "./QuickAnswer";
import { useTaskCount } from "./useTaskBoard";

export function usePriorityLabel() {
  const gt = useGT();
  return (priority: TaskPriority | null) =>
    priority === null
      ? gt`No priority`
      : priority === 0
        ? gt({ context: "a task agents take before all others" })`First in line`
        : `P${priority}`;
}

export function useInvolvement(canTrust = true): ReadonlyArray<{
  value: Involvement;
  icon: AppSymbolName;
  label: string;
  hint: string;
}> {
  const gt = useGT();
  const { label } = useTrustAnswer();
  return [
    ...(canTrust
      ? [
          {
            value: "trust" as const,
            icon: "bolt.circle" as const,
            label,
            hint: gt`Agents decide on their own and write down what they chose. They ask only about what they may not or cannot do without you.`,
          },
        ]
      : []),
    {
      value: "report",
      icon: "envelope.badge",
      label: gt({ context: "answers: When do you want to step in?" })`When it’s done`,
      hint: gt`You get a summary once everything works.`,
    },
    {
      value: "accept",
      icon: "person.fill.checkmark",
      label: gt({ context: "answers: When do you want to step in?" })`To accept the result`,
      hint: gt`The task closes only after you accept it. Tasks that build on it wait for that too.`,
    },
    {
      value: "decide",
      icon: "text.bubble",
      label: gt({ context: "answers: When do you want to step in?" })`For important decisions`,
      hint: gt`Agents bring options and wait for your choice.`,
    },
    {
      value: "together",
      icon: "person.2",
      label: gt`Only with me`,
      hint: gt`Agents work on it only in a conversation with you. The caretaker leaves it and its subtasks alone.`,
    },
  ];
}

/** A setting on, off, or different between the tasks when `value` is undefined. */
function Choice({
  icon,
  label,
  hint,
  value,
  radio = false,
  disabled = false,
  onPress,
}: {
  icon: AppSymbolName;
  label: string;
  hint?: string;
  value: boolean | undefined;
  radio?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const mixed = value === undefined;
  return (
    <Pressable
      accessibilityRole={radio ? "radio" : "checkbox"}
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: mixed ? "mixed" : value, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 48,
        opacity: disabled && !value ? 0.6 : 1,
        paddingVertical: 8,
        backgroundColor: pressed ? colors.surface : undefined,
      })}
    >
      <SymbolView name={icon} size={18} tintColor={value ? colors.accent : colors.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: "600" }}>{label}</Text>
        {hint ? (
          <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{hint}</Text>
        ) : null}
      </View>
      {mixed ? <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Mixed`}</Text> : null}
      <OptionMark selected={value === true} multiple={!radio} />
    </Pressable>
  );
}

/** A setting with its value, which a tap changes in a menu. */
export function MenuRow({
  icon,
  label,
  value,
  accented = false,
  choices,
}: {
  icon: AppSymbolName;
  label: string;
  value: string;
  accented?: boolean;
  choices: AppBarMenuItem[];
}) {
  const colors = useLandscapeColors();
  const tint = accented ? colors.accent : colors.muted;
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      actions={menuActionsFromAppBarItems(choices)}
      onPressAction={({ nativeEvent }) => findAppBarMenuItem(choices, nativeEvent.event)?.onPress()}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 }}>
        <SymbolView name={icon} size={18} tintColor={tint} />
        <Text style={{ flex: 1, color: colors.text, fontSize: 15, fontWeight: "600" }}>
          {label}
        </Text>
        <Text numberOfLines={1} style={{ color: tint, fontSize: 15, flexShrink: 1 }}>
          {value}
        </Text>
        <SymbolView name="chevron.down" size={12} tintColor={colors.muted} />
      </View>
    </Menu>
  );
}

/** How agents treat a task. A missing setting differs between the tasks. */
export function TaskPreferences({
  settings: { priority, involve, deep },
  tasks,
  canTrust = false,
  onChange,
}: {
  settings: TaskSet;
  tasks: readonly BoardTask[];
  canTrust?: boolean;
  onChange: (set: TaskSet) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const priorityLabel = usePriorityLabel();
  const involvement = useInvolvement(canTrust || involve === "trust");
  const plans = new Set(tasks.map(planOf));
  const inherited = !plans.has(undefined);
  const trustedPlans = new Set(tasks.map(trustedPlanOf));
  // Clearing the setting would only follow the plan again.
  const followsPlan = involve === "trust" && !trustedPlans.has(undefined);
  const priorities: AppBarMenuItem[] = ([0, 1, 2, 3, 4, null] as const).map((value) => ({
    id: String(value),
    title: priorityLabel(value),
    selected: value === priority,
    onPress: () => onChange({ priority: value }),
  }));
  const shown = priority === undefined ? gt`Mixed` : priorityLabel(priority);
  return (
    <View>
      <MenuRow
        icon="flag"
        label={gt`Priority`}
        value={shown}
        accented={priority === 0}
        choices={priorities}
      />
      <Choice
        icon="brain"
        label={gt`Deeper analysis`}
        hint={gt`Agents compare solutions and check assumptions.`}
        value={deep}
        onPress={() => onChange({ deep: !deep })}
      />
      <Text
        accessibilityRole="header"
        style={{
          color: colors.text,
          fontSize: 15,
          fontWeight: "600",
          paddingTop: 14,
          paddingBottom: 2,
        }}
      >
        {gt`When do you want to step in?`}
      </Text>
      {[...plans].map((plan) =>
        plan !== undefined ? (
          <Text key={plan} style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
            {plan === ""
              ? gt`Set for a whole plan in another project. You can change it there.`
              : gt`Set for the whole plan “${{ plan }}”. You can change it there.`}
          </Text>
        ) : null,
      )}
      {[...trustedPlans].map((plan) =>
        plan !== undefined ? (
          <Text key={plan} style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
            {plan === ""
              ? gt`A whole plan in another project is left to agents. You can choose differently for this task.`
              : gt`The whole plan “${{ plan }}” is left to agents. You can choose differently for this task.`}
          </Text>
        ) : null,
      )}
      {involvement.map(({ value, icon, label, hint }) => (
        <Choice
          key={value}
          radio
          disabled={inherited || (value === "report" && followsPlan)}
          icon={icon}
          label={label}
          hint={hint}
          value={involve === value}
          onPress={() => onChange({ involve: value })}
        />
      ))}
      {involve === undefined ? (
        <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
          {gt`These tasks have different answers. They stay as they are unless you choose one.`}
        </Text>
      ) : null}
    </View>
  );
}

/** Watch and pause, one tap each. */
export function TaskSwitches({
  task,
  onChange,
}: {
  task: BoardTask;
  onChange: (set: TaskSet) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const pill = (icon: AppSymbolName, label: string, on: boolean, set: TaskSet) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={() => onChange(set)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        minHeight: 44,
        paddingHorizontal: 16,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: on ? colors.accent : colors.rim,
        backgroundColor: on ? colors.surface : colors.quiet,
      }}
    >
      <SymbolView name={icon} size={16} tintColor={on ? colors.accent : colors.text} />
      <Text style={{ color: on ? colors.accent : colors.text, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
  const { watch = false, paused = false, inheritedPause = false } = task;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {pill(
        "eye",
        watch
          ? gt({ context: "the person follows this task" })`Watching`
          : gt({ context: "verb, follows a task" })`Watch`,
        watch,
        { watch: !watch },
      )}
      {isClosed(task) || inheritedPause
        ? null
        : pill(
            paused ? "play" : "pause",
            paused
              ? gt({ context: "verb, continues a paused task" })`Resume`
              : gt({ context: "verb, holds work on a task" })`Pause`,
            paused,
            { paused: !paused },
          )}
      {inheritedPause && !isClosed(task) ? (
        <Text style={{ width: "100%", color: colors.muted, fontSize: 13, lineHeight: 18 }}>
          {gt`A task above this one is paused. Resume that one to go on.`}
        </Text>
      ) : null}
    </View>
  );
}

/** Changes many tasks at once. Settings that differ stay as they are until the person picks one. */
export function TaskBulkEditor({
  tasks,
  canTrust = false,
  onSave,
  onClose,
}: {
  tasks: readonly BoardTask[];
  canTrust?: boolean;
  onSave: (set: TaskSet) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const countTasks = useTaskCount();
  const [set, setSet] = useState<TaskSet>({});
  const open = tasks.filter((task) => !isClosed(task));
  const closed = tasks.length - open.length;
  // A closed task can only be watched, so it does not make the other settings differ.
  const settings: TaskSet = { ...commonSettings(open), ...set };
  const watch = set.watch ?? commonSettings(tasks).watch;
  const changed = changesFor(tasks, set).length;
  const change = (next: TaskSet) => setSet((current) => ({ ...current, ...next }));
  return (
    <Sheet title={countTasks(tasks.length)} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 8 }}>
          <Text style={{ flex: 1, color: colors.muted, lineHeight: 20 }}>
            {changed
              ? gt`Will change: ${{ tasks: countTasks(changed) }}`
              : gt`Nothing to change yet.`}
          </Text>
          <Button
            tone="primary"
            size="compact"
            label={gt`Save changes`}
            disabled={!changed}
            onPress={() => onSave(set)}
          />
        </View>
        <Choice
          icon="eye"
          label={gt({ context: "verb, follows a task" })`Watch`}
          value={watch}
          onPress={() => change({ watch: !watch })}
        />
        {open.length ? (
          <>
            <Choice
              icon="pause"
              label={gt({ context: "verb, holds work on a task" })`Pause`}
              value={settings.paused}
              disabled={open.every((task) => task.inheritedPause === true)}
              onPress={() => change({ paused: !settings.paused })}
            />
            <TaskPreferences
              settings={settings}
              tasks={open}
              canTrust={canTrust}
              onChange={change}
            />
          </>
        ) : null}
        {closed && open.length ? (
          <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18, paddingTop: 10 }}>
            {gt`Closed tasks change only whether you watch them.`}
          </Text>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
