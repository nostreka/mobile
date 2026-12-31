import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { Menu } from "../components/ui/Menu";
import { Toast } from "../components/ui/Toast";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useAppForeground } from "../lib/appState";
import { useLandscapeColors } from "./Landscape";
import { forgetOutdatedDrafts, NewTask, type TaskFromReport } from "./NewTask";
import { Muted, noteItem, PageRow, type PageItem } from "./SpaceLists";
import { ALL_SPACES } from "./spaceActivity";
import {
  createReports,
  groupAssessment,
  handedReport,
  repairProject,
  reportAccessKey,
  reportMarkers,
  reportOutcome,
  reportRows,
  type FrictionReportsResponse,
  type ReportTask,
  type ReportEntry,
  type ReportOutcome,
} from "./spaceReports";
import {
  isTetCallError,
  nostrekaTetClient as tet,
  type CaretakerMode,
  type CaretakerWork,
} from "./tetClient";
import { useOpenFromPage } from "./useOpenFromPage";
import { useThreadSpaces } from "./useReading";

function ReportTaskLink({
  task,
  parent,
  repair = false,
  undone = false,
  unavailable = false,
}: {
  task: ReportTask | null;
  parent: boolean;
  /** The task repairs the problem. Otherwise the problem was only noticed there. */
  repair?: boolean;
  /** The task undoes the repair. */
  undone?: boolean;
  unavailable?: boolean;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { missing, paused, onlyWithPerson } = reportMarkers(task, unavailable);
  if (!task) return missing ? <Muted>{gt`No visible task`}</Muted> : null;
  const badge = {
    color: colors.muted,
    backgroundColor: colors.surface,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
    fontSize: 13,
  };
  return (
    <Pressable
      accessibilityRole="link"
      style={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 6,
      }}
      onPress={() => navigation.navigate("TetTask", { spaceId: task.projectId, issue: task.ref })}
    >
      <Text style={{ color: colors.muted, fontSize: 13 }}>
        {undone
          ? gt({ context: "label before the task that undoes a repair" })`Undone`
          : repair
            ? gt({ context: "label before the task that repairs a problem" })`Repair`
            : gt({ context: "label before the task where a problem was noticed" })`Noticed in`}
      </Text>
      <Text
        style={{ color: colors.accent, flexShrink: 1 }}
      >{`${parent ? task.project : ""}#${task.ref} ${task.title}`}</Text>
      {paused && <Text style={badge}>{gt({ context: "task stage" })`Paused`}</Text>}
      {onlyWithPerson && <Text style={badge}>{gt`Only with me`}</Text>}
    </Pressable>
  );
}

function useOutcomeLabel() {
  const gt = useGT();
  return (outcome: ReportOutcome) =>
    ({
      confirmed: gt({ context: "result of checking a reported problem" })`Still happens`,
      handled: gt({ context: "result of checking a reported problem" })`Being repaired`,
      repaired: gt({ context: "result of checking a reported problem" })`Repair task closed`,
      gone: gt({ context: "result of checking a reported problem" })`No longer happens`,
      expected: gt({ context: "result of checking a reported problem" })`Works as intended`,
      unproven: gt({ context: "result of checking a reported problem" })`Needs evidence`,
    })[outcome];
}

/** What an agent found out, which task repairs the problem and the way to make one. */
function Result({
  entry,
  parent,
  onHandOver,
  onUndo,
  undoing,
  undoFailed,
}: {
  entry: ReportEntry;
  parent: boolean;
  onHandOver: () => void;
  onUndo: () => void;
  undoing: boolean;
  undoFailed: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const label = useOutcomeLabel();
  const [open, setOpen] = useState(false);
  const result = entry.assessment;
  const outcome = reportOutcome(result);
  if (!result || !outcome) return null;
  const text = { color: colors.text, fontSize: 15, lineHeight: 20 };
  const small = { color: colors.muted, fontSize: 13, lineHeight: 18 };
  const checked = new Date(result.at).toLocaleString(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const { evidence, missing, proposal } = result;
  return (
    <View
      style={{
        backgroundColor: colors.quiet,
        borderColor: colors.line,
        borderWidth: 1,
        borderRadius: 12,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginVertical: 4,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Text style={[text, { fontWeight: "600" }]}>{label(outcome)}</Text>
        {result.serious ? (
          <Text
            style={{
              color: colors.danger,
              borderColor: colors.danger,
              borderWidth: 1,
              borderRadius: 8,
              paddingHorizontal: 7,
              paddingVertical: 2,
              fontSize: 13,
              fontWeight: "600",
            }}
          >{gt`Serious risk`}</Text>
        ) : null}
      </View>
      <Text style={text}>{result.conclusion}</Text>
      {missing ? <Text style={text}>{gt`Missing: ${{ missing }}`}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={13}
          tintColor={colors.muted}
        />
        <Text style={{ color: colors.accent }}>
          {gt({ context: "more about the result of checking a report" })`Details`}
        </Text>
      </Pressable>
      {open ? (
        <>
          {evidence ? <Text style={text}>{gt`Evidence: ${{ evidence }}`}</Text> : null}
          {proposal ? <Text style={text}>{gt`Proposed repair: ${{ proposal }}`}</Text> : null}
          <Text style={small}>{gt`Checked ${{ checked }}`}</Text>
          {result.from ? (
            <Text style={small}>{gt`From a newer report of the same problem.`}</Text>
          ) : null}
        </>
      ) : null}
      {result.task ? <ReportTaskLink task={result.task} parent={parent} repair /> : null}
      {result.undone ? <ReportTaskLink task={result.undone} parent={parent} undone /> : null}
      {result.undo ? (
        <>
          <Button label={gt`Undo the repair`} onPress={onUndo} disabled={undoing} />
          <Text style={small}>{gt`An agent removes only this change. Later edits stay.`}</Text>
        </>
      ) : null}
      {undoFailed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {gt`Couldn’t undo the repair.`}
        </Text>
      ) : null}
      {result.repairIn?.length ? (
        <Button label={gt`Create a repair task`} onPress={onHandOver} />
      ) : null}
    </View>
  );
}

/** What the new task says, in plain text as tasks show it. The person reads and changes it before it is added. */
function useTaskText() {
  const gt = useGT();
  return ({ id, symptom, impact, location, source, assessment }: ReportEntry): TaskFromReport => {
    const conversation = gt`The conversation where it was noticed`;
    return {
      id,
      assessment: assessment?.id ?? "",
      title: symptom.slice(0, 240),
      body: [
        symptom,
        gt`Effect: ${{ impact }}`,
        location ? gt`Location: ${{ location }}` : null,
        assessment?.serious ? gt`Marked as a serious risk.` : null,
        [`${gt`What was found out`}:`, assessment?.conclusion, assessment?.evidence]
          .filter(Boolean)
          .join("\n"),
        `${gt`What to repair and how to check it`}:\n${assessment?.proposal ?? ""}`,
        gt`From a report that an agent left and another agent checked.`,
        source.kind === "thread" ? `[${conversation}](t3-thread://v1/${source.threadId})` : null,
      ]
        .filter(Boolean)
        .join("\n\n"),
    };
  };
}

function Source({ source }: { source: ReportEntry["source"] }) {
  const gt = useGT();
  const navigation = useNavigation();
  const open = useOpenFromPage();
  const colors = useLandscapeColors();
  if (
    source.kind !== "tet" &&
    !(source.kind === "thread" && source.environmentId && source.threadId)
  )
    return <Muted>{gt`Source unavailable`}</Muted>;
  return (
    <Pressable
      accessibilityRole="link"
      style={{ minHeight: 44, justifyContent: "center" }}
      onPress={() => {
        if (source.kind === "tet") navigation.navigate("Tet");
        else
          open({
            name: "Thread",
            params: {
              environmentId: EnvironmentId.make(source.environmentId),
              threadId: ThreadId.make(source.threadId),
            },
          });
      }}
    >
      <Text style={{ color: colors.accent }}>
        {source.kind === "tet" ? gt`Open Tet conversation` : gt`Open thread`}
      </Text>
    </Pressable>
  );
}

function Retry({ label, retry }: { label: string; retry: () => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <View>
      <Text accessibilityRole="alert" style={{ color: colors.danger }}>
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={retry}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={{ color: colors.accent }}>{gt`Try again`}</Text>
      </Pressable>
    </View>
  );
}

export function useReportItems(
  spaceId: string,
  revision: string,
  mode: CaretakerMode | null | undefined,
  work: readonly CaretakerWork[] | undefined,
  onTaskAdded: () => void,
  initiallyOpen = false,
  active = true,
) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const foreground = useAppForeground();
  const { grant, catalog, threadSpaces, privateThreads, isolatedThreads } = useSyncExternalStore(
    tet.subscribe,
    tet.getSnapshot,
  );
  const { spaces, findSpace } = useThreadSpaces();
  const all = spaceId === ALL_SPACES;
  const space = findSpace(spaceId);
  const parent = !space?.parentId && !space?.kataProject;
  const accessKey = reportAccessKey(
    spaceId,
    grant,
    catalog?.homeEnvironmentId,
    [catalog?.spaces, threadSpaces?.spaces],
    {
      assignments: threadSpaces?.assignments,
      privateThreads,
      isolatedThreads,
    },
  );
  const reports = useMemo(
    () =>
      createReports(
        accessKey,
        initiallyOpen,
        (signal, change) =>
          change === undefined
            ? tet.call<FrictionReportsResponse>("frictionReports", spaceId, {}, signal)
            : tet.call<FrictionReportsResponse>("frictionReports", spaceId, change, signal),
        (error) => (isTetCallError(error) ? error.status : null),
      ),
    [accessKey, spaceId, initiallyOpen],
  );
  const state = useSyncExternalStore(reports.subscribe, reports.snapshot);
  const available =
    grant === "online" &&
    !state.hidden &&
    (all || (!!space && catalog?.spaces.some((s) => s.id === spaceId)));
  const live = available && !all && state.expanded && foreground && active;
  const version = live ? JSON.stringify([revision, catalog?.pageRevision, catalog?.marks]) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel pending writes as soon as the access scope leaves the page.
  useLayoutEffect(() => reports.dispose, [reports]);
  useFocusEffect(
    useCallback(() => {
      if (version === null) return;
      void reports.refresh();
      return reports.stopReading;
    }, [reports, version]),
  );
  const open = useOpenFromPage();
  const outcomeLabel = useOutcomeLabel();
  const taskText = useTaskText();
  const [handing, setHanding] = useState<{
    readonly scope: string;
    readonly entry: string;
    readonly assessment: string;
  }>();
  // The form leaves with the result it repeats, and with the access to it.
  const handed =
    available && handing?.scope === reports.accessKey
      ? handedReport(state.data, handing)
      : undefined;
  // A try whose reply got lost may have made the task, so the projects of the first look stay.
  const [repairIn, setRepairIn] = useState<readonly string[]>([]);
  const handOver = (entry: ReportEntry) => {
    const { id: assessment, repairIn: projects } = entry.assessment ?? {};
    if (!assessment || !projects) return;
    forgetOutdatedDrafts(spaceId, { id: entry.id, assessment });
    setRepairIn(projects);
    setHanding({ scope: reports.accessKey, entry: entry.id, assessment });
  };
  const undoOf = ({ id, assessment }: ReportEntry) => ({
    onUndo: () => {
      if (assessment?.task) void reports.undo(id, assessment.task.uid).then(onTaskAdded);
    },
    undoing: state.undoing !== undefined,
    undoFailed: state.undoFailed === id,
  });
  const items: PageItem[] = [];
  const result = {
    items,
    accessKey: reports.accessKey,
    overlay: (
      <>
        {state.deleted ? <DeletedNotice key={state.deleted} dismiss={reports.dismiss} /> : null}
        {handed ? (
          <NewTask
            spaceId={spaceId}
            projects={repairIn.map((id) => ({ id, name: findSpace(id)?.name ?? id }))}
            project={repairProject(handed.group, repairIn)}
            report={taskText(handed.entry)}
            onAdded={({ project, ref }) => {
              setHanding(undefined);
              void reports.refresh();
              onTaskAdded();
              navigation.navigate("TetTask", { spaceId: project, issue: ref });
            }}
            onFailed={() => void reports.refresh()}
            onClose={() => setHanding(undefined)}
          />
        ) : null}
      </>
    ),
  };
  if (!available) return result;
  const { expanded, data } = state;
  const row = { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 } as const;
  const meta = { color: colors.muted, fontSize: 13, lineHeight: 18 };
  const chevron = (down: boolean) => (
    <SymbolView name={down ? "chevron.down" : "chevron.right"} size={13} tintColor={colors.muted} />
  );
  items.push({
    key: "reports",
    kind: "heading",
    render: () => (
      <View style={[row, { marginHorizontal: 16, marginTop: 12 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          style={[row, { flex: 1 }]}
          onPress={reports.toggle}
        >
          {chevron(expanded)}
          <Text
            style={{ fontWeight: "600", fontSize: 18, color: colors.text, flexShrink: 1 }}
          >{gt`Reports`}</Text>
        </Pressable>
        {expanded && !all && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Refresh reports`}
            style={{ height: 44, width: 44, alignItems: "center", justifyContent: "center" }}
            onPress={() => void reports.refresh()}
          >
            <SymbolView name="arrow.clockwise" size={18} tintColor={colors.accent} />
          </Pressable>
        )}
      </View>
    ),
  });
  if (!expanded) return result;
  const note = (key: string, label: string) =>
    items.push(noteItem("reports/" + key, <Muted>{label}</Muted>));
  if (all) {
    note("choose", gt`Choose a Space to see its reports.`);
    for (const entry of spaces)
      items.push({
        key: "reports/space/" + entry.id,
        kind: "row",
        render: () => (
          <PageRow
            title={entry.name ?? entry.id}
            trailing="›"
            onPress={() =>
              navigation.dispatch(
                StackActions.push("Space", { spaceId: entry.id, openReports: true }),
              )
            }
          />
        ),
      });
    return result;
  }
  if (mode === "off")
    note(
      "off",
      gt`The caretaker is off. Ongoing conversations can still record observations. The caretaker won’t start work on them automatically.`,
    );
  if (mode === null)
    note(
      "none",
      gt`Ongoing conversations can record observations. This Space has no caretaker to start work on them automatically.`,
    );
  // The caretaker's thread that checks reports now. It is stopped like any other thread.
  for (const { reason, environmentId, threadId } of work ?? []) {
    if (reason !== "reports" || !environmentId || !threadId) continue;
    note("review/" + threadId, gt`The caretaker is checking reports now.`);
    items.push({
      key: "reports/review-thread/" + threadId,
      kind: "row",
      render: () => (
        <PageRow
          title={gt`Open thread to follow or stop it`}
          trailing="›"
          onPress={() =>
            open({
              name: "Thread",
              params: {
                environmentId: EnvironmentId.make(environmentId),
                threadId: ThreadId.make(threadId),
              },
            })
          }
        />
      ),
    });
  }
  if (state.failed)
    items.push(
      noteItem(
        "reports/error",
        <Retry label={gt`Couldn’t load reports.`} retry={() => void reports.refresh()} />,
      ),
    );
  else if (!data) note("loading", gt`Loading…`);
  else if (!data.groups.length) note("empty", gt`No reports yet.`);
  if (data?.tasksUnavailable) note("tasks", gt`Couldn’t load linked tasks.`);
  const date = (time: string) =>
    new Date(time).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const details = (symptom: string | null, impact: string | null, location: string | null) => (
    <>
      {symptom ? (
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>{symptom}</Text>
      ) : null}
      {impact ? (
        <Text style={{ color: colors.text, fontSize: 15, lineHeight: 20 }}>{impact}</Text>
      ) : null}
      {location ? <Text style={meta}>{gt`Location: ${{ location }}`}</Text> : null}
    </>
  );
  for (const group of data?.groups ?? []) {
    const shown = state.opened.includes(group.id);
    const { shared, outcomes } = groupAssessment(group);
    const { multiple, tasks, entries } = reportRows(group, shown);
    const project = parent && group.projectId ? findSpace(group.projectId)?.name : undefined;
    const count = group.count;
    const when = date(group.lastSeenAt);
    items.push({
      key: "report/" + group.id,
      kind: "report",
      render: () => (
        <View
          style={{
            marginHorizontal: 16,
            paddingTop: 14,
            gap: 5,
            borderTopWidth: 1,
            borderColor: colors.line,
          }}
        >
          {project ? <Text style={meta}>{project}</Text> : null}
          {details(group.symptom, group.impact, group.location)}
          {shared ? (
            <Result
              entry={shared}
              parent={parent}
              onHandOver={() => handOver(shared)}
              {...undoOf(shared)}
            />
          ) : null}
          {multiple && outcomes.length ? (
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: "600" }}>
              {outcomes.map(outcomeLabel).join(" · ")}
            </Text>
          ) : null}
          {multiple ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: shown }}
              style={row}
              onPress={() => reports.toggleGroup(group.id)}
            >
              {chevron(shown)}
              <Text
                style={[meta, { flexShrink: 1 }]}
              >{gt`Independent occurrences: ${{ count }} · Last seen ${{ when }}`}</Text>
            </Pressable>
          ) : (
            <Text style={meta}>{gt`Independent occurrences: ${{ count }} · ${{ when }}`}</Text>
          )}
          {tasks.map((task) => (
            <ReportTaskLink key={task.uid} task={task} parent={parent} />
          ))}
        </View>
      ),
    });
    for (const { entry, symptom, impact, location } of entries) {
      const deleting = state.deleting.includes(entry.id);
      const remove = () => void reports.remove(entry.id);
      items.push({
        key: "observation/" + entry.id,
        kind: "observation",
        render: () => (
          <View
            style={{
              marginHorizontal: 16,
              marginLeft: multiple ? 34 : 16,
              paddingVertical: 6,
              borderTopWidth: multiple ? 1 : 0,
              borderColor: colors.line,
              flexDirection: "row",
            }}
          >
            <View style={{ flex: 1, gap: 3 }}>
              {multiple && <Text style={meta}>{date(entry.updatedAt)}</Text>}
              {details(symptom, impact, location)}
              {shared ? null : (
                <Result
                  entry={entry}
                  parent={parent}
                  onHandOver={() => handOver(entry)}
                  {...undoOf(entry)}
                />
              )}
              <ReportTaskLink
                task={entry.task}
                parent={parent}
                unavailable={!!data?.tasksUnavailable || !!entry.assessment}
              />
              <Source source={entry.source} />
              {state.errors.includes(entry.id) && (
                <Retry label={gt`Couldn’t delete this observation.`} retry={remove} />
              )}
            </View>
            {deleting ? (
              <Muted>{gt`Deleting…`}</Muted>
            ) : (
              <Menu
                key={entry.id}
                accessibilityRole="button"
                accessibilityLabel={gt`Observation options`}
                actions={[
                  {
                    id: "delete",
                    title: gt`Delete this observation`,
                    subtitle: gt`The conversation, task and other observations will be kept.`,
                    attributes: { destructive: true },
                  },
                ]}
                onPressAction={remove}
              >
                <View
                  style={{
                    width: 44,
                    minHeight: 44,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SymbolView name="ellipsis" size={19} tintColor={colors.muted} />
                </View>
              </Menu>
            )}
          </View>
        ),
      });
    }
  }
  return result;
}

function DeletedNotice({ dismiss }: { dismiss: () => void }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Limit the lifetime of the deletion notice.
  useEffect(() => {
    const timer = setTimeout(dismiss, 3500);
    return () => clearTimeout(timer);
  }, [dismiss]);
  const gt = useGT();
  return (
    <View style={{ position: "absolute", bottom: 36, left: 12, right: 12 }}>
      <Toast onDismiss={dismiss} message={gt`Observation deleted.`} />
    </View>
  );
}
