import { taskKey, type BoardTask } from "./taskBoard";

/** A pull request of a task, as the home's `delivery` sends it. It leaves out what it is not sure of. */
export interface TaskPull {
  readonly url: string;
  readonly state: "queued" | "stopped" | "merged" | "done" | "cancelled";
  readonly reason?: string;
  /** When `state` last changed. */
  readonly at: string;
  readonly head?: string;
  readonly ci?: "passed" | "pending" | "failed";
  readonly review?: "started" | "ok" | "faults" | "skipped" | "unavailable";
  readonly reviewText?: string;
  readonly reviewedAt?: string;
  readonly mergedAt?: string;
  readonly places?: readonly string[];
  readonly releasedAt?: string;
  readonly version?: string;
}
/** When releases are planned. Hours are in `zone`. Each task names only the releases it can be in. */
export interface ReleaseSchedule {
  readonly zone: string;
  readonly everyHours?: number;
  readonly nightlyHour?: number;
  readonly phone?: boolean;
}
export interface TaskDelivery {
  readonly pulls: readonly TaskPull[];
  readonly schedule?: ReleaseSchedule;
}
export interface SpacePull extends TaskPull {
  readonly tasks: readonly BoardTask[];
}
export interface SpaceRelease {
  readonly id: string;
  /** Named together with its version. Without one, a release can span repositories. */
  readonly repository?: string;
  readonly at: string;
  readonly version?: string;
  readonly places: readonly string[];
  readonly pulls: readonly SpacePull[];
}

const time = (at: string | undefined) => Date.parse(at ?? "") || 0;

/** "done" can also end a pull request that needed no release, so only `releasedAt` proves one. */
export const isMerged = (pull: TaskPull) =>
  pull.state === "merged" || pull.state === "done" || pull.mergedAt !== undefined;
export const isActive = (pull: TaskPull) =>
  !isMerged(pull) && (pull.state === "queued" || pull.state === "stopped");

/** Each pull request once, with every task it belongs to: active ones first, then the newest change. */
export function pullsOf(tasks: readonly BoardTask[]): SpacePull[] {
  const pulls = new Map<string, SpacePull>();
  for (const task of tasks)
    for (const pull of task.delivery?.pulls ?? []) {
      if (!/^https?:\/\//i.test(pull.url)) continue;
      const before = pulls.get(pull.url);
      const known = before?.tasks ?? [];
      pulls.set(pull.url, {
        ...(before && time(before.at) > time(pull.at) ? before : pull),
        tasks: known.some((other) => taskKey(other) === taskKey(task)) ? known : [...known, task],
      });
    }
  return [...pulls.values()].sort(
    (a, b) => Number(isActive(b)) - Number(isActive(a)) || time(b.at) - time(a.at),
  );
}

const PULL_PATH = /^(.*\/([^/]+))\/(?:-\/)?(?:~?pulls?|merge_requests)\/(\d+)/;

/** "repository#12", or the address of a pull request on a forge this version does not know. */
export function pullName(url: string) {
  const [, , repository, number] = PULL_PATH.exec(url) ?? [];
  return repository && number ? `${repository}#${number}` : url.replace(/^https?:\/\//i, "");
}

/**
 * What reached people, the newest first. A plan or a merge alone is not a release. The pull requests
 * of one version are confirmed at different moments, so its version tells it and not the time.
 */
export function releasesOf(pulls: readonly SpacePull[]): SpaceRelease[] {
  const releases = new Map<string, SpaceRelease>();
  for (const pull of pulls) {
    const { url, releasedAt, version, places = [] } = pull;
    if (!releasedAt || !time(releasedAt)) continue;
    const [, address = url, repository] = PULL_PATH.exec(url) ?? [];
    const id = JSON.stringify(version ? [address, version] : [releasedAt, [...places].sort()]);
    const before = releases.get(id);
    releases.set(id, {
      id,
      at: before && time(before.at) > time(releasedAt) ? before.at : releasedAt,
      ...(version ? { version, ...(repository ? { repository } : {}) } : {}),
      places: [...new Set([...(before?.places ?? []), ...places])],
      pulls: [...(before?.pulls ?? []), pull],
    });
  }
  return [...releases.values()].sort((a, b) => time(b.at) - time(a.at));
}

/** The tasks of several pull requests, each once. */
export const tasksOf = (pulls: readonly SpacePull[]) => [
  ...new Map(pulls.flatMap(({ tasks }) => tasks.map((task) => [taskKey(task), task]))).values(),
];

/** All the tasks' schedules in one, where the newest task has the last word. */
export function scheduleOf(tasks: readonly BoardTask[]): ReleaseSchedule | undefined {
  const schedules = [...tasks]
    .sort((a, b) => time(a.updatedAt) - time(b.updatedAt))
    .flatMap((task) => task.delivery?.schedule ?? []);
  const zone = schedules.at(-1)?.zone;
  if (zone === undefined) return undefined;
  return Object.assign({ zone }, ...schedules.filter((schedule) => schedule.zone === zone));
}

export interface PlannedRelease {
  readonly at: number;
  readonly nightly: boolean;
}
const QUARTER = 15 * 60_000;
const DAY = 24 * 60 * 60_000;

/** The planned starts of the next day. They fall on whole hours of the schedule's own zone. */
export function plannedReleases(
  { zone, everyHours, nightlyHour }: ReleaseSchedule,
  now: number,
): PlannedRelease[] {
  let clock: Intl.DateTimeFormat;
  try {
    clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return [];
  }
  const planned: PlannedRelease[] = [];
  // Zones differ from UTC by whole quarters, so no whole hour falls between two steps.
  for (let at = Math.ceil((now + 1) / QUARTER) * QUARTER; at <= now + DAY; at += QUARTER) {
    const [hour, minute] = clock.format(at).split(":").map(Number);
    if (minute !== 0 || hour === undefined) continue;
    if (everyHours && hour % everyHours === 0) planned.push({ at, nightly: false });
    if (hour === nightlyHour) planned.push({ at, nightly: true });
  }
  return planned;
}
