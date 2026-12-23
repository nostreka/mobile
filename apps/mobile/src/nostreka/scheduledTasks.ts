import { useAtomValue } from "@effect/atom-react";
import {
  reportedScheduledRunStatus,
  type EnvironmentId,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-react-native";

import type { ScheduledTaskDraft } from "../features/settings/scheduledTaskDraft";
import type { MessageResolver } from "../i18n/messages";
import { serverEnvironment } from "../state/server";

export interface ListedTask {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly timeZone: string | undefined;
}

const tasksAtom = Atom.family((key: string) =>
  Atom.make((get) =>
    (JSON.parse(key) as EnvironmentId[]).map((environmentId) => {
      const list = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
      const people = get(serverEnvironment.people({ environmentId, input: {} }));
      const failed = AsyncResult.isFailure(list) || AsyncResult.isFailure(people);
      if (!AsyncResult.isSuccess(list) || !AsyncResult.isSuccess(people)) {
        return { environmentId, data: null, failed };
      }
      const { selfSubject, environmentOwnerSubject } = people.value;
      const { tasks, timeZone } = list.value;
      return {
        environmentId,
        // A shared computer sends everyone's tasks. Only its owner sees them all.
        data: {
          timeZone,
          tasks:
            selfSubject === environmentOwnerSubject
              ? tasks
              : tasks.filter((task) => task.ownerSubject === selfSubject),
        },
        failed,
      };
    }),
  ),
);

/** The scheduled tasks of several computers, each with its own state. */
export function useScheduledTasksOn(environmentIds: readonly EnvironmentId[]) {
  return useAtomValue(tasksAtom(JSON.stringify(environmentIds)));
}

const failing = ({ task }: ListedTask) => reportedScheduledRunStatus(task) === "failed";
const due = ({ task }: ListedTask) =>
  !task.enabled
    ? Number.MAX_SAFE_INTEGER
    : (task.nextRunAt && Date.parse(task.nextRunAt)) || Number.MAX_SAFE_INTEGER - 1;

/** Failing tasks first, then the ones that run soonest. Desktop and web use the same order. */
export function sortScheduledTasks(tasks: readonly ListedTask[]): ListedTask[] {
  return [...tasks].sort(
    (left, right) =>
      Number(failing(right)) - Number(failing(left)) ||
      due(left) - due(right) ||
      left.task.title.localeCompare(right.task.title),
  );
}

export function describeLastRun(
  task: ScheduledTask,
  locale: string,
  resolve: MessageResolver,
): string {
  const status = reportedScheduledRunStatus(task);
  if (status === "running") return resolve(msg("Running now"));
  if (status === "queued") return resolve(msg("Waiting for its thread"));
  if (status === "never" || task.lastRunAt === null) return resolve(msg("Hasn’t run yet"));
  const ranAt = new Date(task.lastRunAt);
  const day = ranAt.toLocaleDateString(locale, { month: "short", day: "numeric" });
  // The clock follows the phone's 12 or 24 hour setting, like the schedule beside it.
  const time = ranAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const date = `${day}, ${time}`;
  return status === "failed"
    ? resolve(msg`Last run failed · ${{ date }}`)
    : resolve(msg`Last run succeeded · ${{ date }}`);
}

/**
 * An edit keeps what the form does not show: an automatic model choice, a branch and the tracked
 * repositories of a worktree. Only a value the person changed replaces the stored one.
 */
export function keepUnshownFields(
  input: ScheduledTaskUpsertInput,
  draft: ScheduledTaskDraft,
  saved: ScheduledTaskDraft | null,
): ScheduledTaskUpsertInput {
  const { task } = draft;
  if (task === null || saved === null) return input;
  const sameWorkspace =
    draft.projectId === saved.projectId &&
    draft.workspace === saved.workspace &&
    draft.baseRef === saved.baseRef &&
    draft.checkoutPath === saved.checkoutPath &&
    draft.startFromOrigin === saved.startFromOrigin;
  return {
    ...input,
    ...(draft.modelSelection === task.modelSelection
      ? { modelSelection: task.modelSelection }
      : {}),
    ...(sameWorkspace ? { workspaceStrategy: task.workspaceStrategy } : {}),
  };
}
