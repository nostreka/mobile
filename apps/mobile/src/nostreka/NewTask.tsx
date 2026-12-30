import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { Button } from "../components/ui/Button";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "../state/atom-registry";
import { useLandscapeColors } from "./Landscape";
import { FileSheet } from "./SpaceFileSheets";
import type { TaskBoard, TaskPriority } from "./taskBoard";
import { MenuRow, usePriorityLabel } from "./TaskSettings";
import { isTetRejection, nostrekaTetClient as tet } from "./tetClient";
import { Field } from "./TetReminderEditor";
import { writeSpace } from "./useTaskBoard";

interface NewTaskDraft {
  readonly title: string;
  readonly body: string;
  readonly project?: string;
  readonly priority: TaskPriority | null;
  /** The last try. The home adds a task once for each `once`, so the same task keeps it. */
  readonly tried?: { readonly task: string; readonly once: string };
}
/** A confirmed problem that becomes a task. The home makes one task from it, whoever asks and however often. */
export interface TaskFromReport {
  readonly id: string;
  /** The result that the text repeats. */
  readonly assessment: string;
  readonly title: string;
  readonly body: string;
}
const EMPTY: NewTaskDraft = { title: "", body: "", priority: null };

/** By home and Space, so that a closed sheet or a lost reply does not lose what was written. */
const draftsAtom = Atom.make<ReadonlyMap<string, NewTaskDraft>>(new Map()).pipe(Atom.keepAlive);

const draftKey = (home: string | undefined, spaceId: string, ...report: readonly string[]) =>
  JSON.stringify([home, spaceId, ...report]);

/** Drops what was written from an earlier result of this report, which may no longer be visible. */
export function forgetOutdatedDrafts(
  spaceId: string,
  { id, assessment }: { readonly id: string; readonly assessment: string },
) {
  const home = tet.getSnapshot().catalog?.homeEnvironmentId;
  const report = draftKey(home, spaceId, id).slice(0, -1) + ",";
  const current = draftKey(home, spaceId, id, assessment);
  appAtomRegistry.update(
    draftsAtom,
    (drafts) => new Map([...drafts].filter(([key]) => key === current || !key.startsWith(report))),
  );
}

export function NewTask({
  spaceId,
  projects,
  project: suggested,
  report,
  onAdded,
  onFailed,
  onClose,
}: {
  spaceId: string;
  projects: TaskBoard["projects"];
  /** The project the list is filtered by, or the one a report belongs to. */
  project: string | undefined;
  report?: TaskFromReport;
  onAdded: (task: { readonly project: string; readonly ref: string }) => void;
  onFailed: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const priorityLabel = usePriorityLabel();
  const home = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.homeEnvironmentId,
  );
  const key = draftKey(home, spaceId, ...(report ? [report.id, report.assessment] : []));
  const start = report ? { ...EMPTY, title: report.title, body: report.body } : EMPTY;
  const draft = useAtomValue(draftsAtom).get(key) ?? start;
  const write = (change: Partial<NewTaskDraft>) =>
    appAtomRegistry.update(draftsAtom, (drafts) =>
      new Map(drafts).set(key, { ...(drafts.get(key) ?? start), ...change }),
    );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"refused" | "unconfirmed" | null>(null);
  const project =
    projects.find(({ id }) => id === draft.project) ??
    projects.find(({ id }) => id === suggested) ??
    // A report without a clear project leaves the choice to the person.
    (report ? undefined : projects[0]);
  const title = draft.title.trim();
  const add = async () => {
    if (busy || !title || !project) return;
    const task = {
      project: project.id,
      title,
      body: draft.body.trim(),
      ...(draft.priority === null ? {} : { priority: draft.priority }),
      ...(report ? { report: report.id, assessment: report.assessment } : {}),
    };
    const same = JSON.stringify(task);
    const once = draft.tried?.task === same ? draft.tried.once : uuidv4();
    write({ tried: { task: same, once } });
    setBusy(true);
    setProblem(null);
    const added = await tet
      .call<{ project: string; ref: string }>("createTask", writeSpace(spaceId, project.id), {
        ...task,
        once,
      })
      .catch((error: unknown) => (isTetRejection(error) ? "refused" : "unconfirmed"));
    setBusy(false);
    if (typeof added === "string") {
      setProblem(added);
      onFailed();
      return;
    }
    appAtomRegistry.update(draftsAtom, (drafts) => {
      const rest = new Map(drafts);
      rest.delete(key);
      return rest;
    });
    onAdded(added);
  };
  return (
    <FileSheet
      title={gt({ context: "a task in a project, not a conversation" })`New task`}
      dismissDisabled={busy}
      tall
      onClose={onClose}
    >
      <Field
        label={gt({ context: "of a task" })`Title`}
        value={draft.title}
        // The home refuses a longer title or description.
        maxLength={240}
        autoFocus={!draft.title}
        editable={!busy}
        onChangeText={(value) => write({ title: value })}
      />
      <Field
        label={gt({ context: "the text that describes a task" })`Description`}
        multiline
        maxLength={50_000}
        value={draft.body}
        editable={!busy}
        onChangeText={(value) => write({ body: value })}
        style={{ minHeight: 120, maxHeight: 260, textAlignVertical: "top" }}
      />
      <View>
        {projects.length > 1 ? (
          <MenuRow
            icon="folder"
            label={gt({ context: "projects inside a Space" })`Project`}
            value={project?.name ?? gt`Choose a project`}
            choices={projects.map(({ id, name }) => ({
              id,
              title: name,
              selected: id === project?.id,
              onPress: () => write({ project: id }),
            }))}
          />
        ) : null}
        <MenuRow
          icon="flag"
          label={gt`Priority`}
          value={priorityLabel(draft.priority)}
          accented={draft.priority === 0}
          choices={([0, 1, 2, 3, 4, null] as const).map((value) => ({
            id: String(value),
            title: priorityLabel(value),
            selected: value === draft.priority,
            onPress: () => write({ priority: value }),
          }))}
        />
      </View>
      {problem ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {problem === "refused"
            ? gt`The task was not added. Check what you entered and try again.`
            : gt`Could not confirm that the task was added. Your text is still here, and trying again will not add it twice.`}
        </Text>
      ) : null}
      <Button
        tone="primary"
        label={gt`Add task`}
        loading={busy}
        disabled={busy || !title || !project}
        onPress={() => void add()}
      />
    </FileSheet>
  );
}
