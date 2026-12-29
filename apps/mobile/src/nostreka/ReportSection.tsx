import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { Toast } from "../components/ui/Toast";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useAppForeground } from "../lib/appState";
import { useLandscapeColors } from "./Landscape";
import { Muted, noteItem, PageRow, type PageItem } from "./SpaceLists";
import { ALL_SPACES } from "./spaceActivity";
import {
  createReports,
  reportAccessKey,
  reportMarkers,
  reportRows,
  type FrictionReportsResponse,
  type ReportTask,
  type ReportEntry,
} from "./spaceReports";
import { isTetCallError, nostrekaTetClient as tet, type CaretakerMode } from "./tetClient";
import { useOpenFromPage } from "./useOpenFromPage";
import { useThreadSpaces } from "./useReading";

function ReportTaskLink({
  task,
  parent,
  unavailable = false,
}: {
  task: ReportTask | null;
  parent: boolean;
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
      <Text
        style={{ color: colors.accent, flexShrink: 1 }}
      >{`${parent ? task.project : ""}#${task.ref} ${task.title}`}</Text>
      {paused && <Text style={badge}>{gt({ context: "task stage" })`Paused`}</Text>}
      {onlyWithPerson && <Text style={badge}>{gt`Only with me`}</Text>}
    </Pressable>
  );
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
        (signal, id) =>
          id === undefined
            ? tet.call<FrictionReportsResponse>("frictionReports", spaceId, {}, signal)
            : tet.call<FrictionReportsResponse & { removed: string }>(
                "frictionReports",
                spaceId,
                { remove: id },
                signal,
              ),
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
  const items: PageItem[] = [];
  const result = {
    items,
    accessKey: reports.accessKey,
    toast: state.deleted ? <DeletedNotice key={state.deleted} dismiss={reports.dismiss} /> : null,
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
              <Source source={entry.source} />
              <ReportTaskLink
                task={entry.task}
                parent={parent}
                unavailable={!!data?.tasksUnavailable}
              />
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
