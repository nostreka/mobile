import * as Schema from "effect/Schema";
import { nostrekaTetClient as tet, TetCallError, type TetEntrustedMatter } from "./tetClient";

export type { TetEntrustedMatter };

export interface TetReminder {
  readonly id: string;
  readonly revision: number;
  readonly status: "active" | "paused" | "cancelled";
  readonly title: string;
  /** What Tet does each time; a plain reminder has none. */
  readonly task?: string;
  readonly onlyNews?: boolean;
  readonly at: string;
  /** Weekdays run from Monday 1 to Sunday 7. */
  readonly repeat?: {
    readonly days: ReadonlyArray<number>;
    readonly time: string;
    readonly timeZone: string;
  };
  readonly duringQuietHours?: boolean;
  readonly risk?: string | null;
}

/** A source Tet checks for an agreed change. */
export interface TetMonitor {
  readonly id: string;
  readonly revision: number;
  readonly status: "active" | "paused" | "cancelled";
  readonly title: string;
  /** The integration's name; missing when an older watch lost its source. */
  readonly source?: string;
  readonly everyMinutes: number;
  /** Missing when the watch runs until the person cancels it. */
  readonly until?: string;
  readonly problem?: "source" | "background" | "check" | null;
}

/** A wait for a project's next stable release. */
export interface TetReleaseWatch {
  readonly id: string;
  readonly status: "active" | "paused" | "delivered" | "cancelled";
  readonly source?: string;
  readonly feedId: string;
  readonly agreement: string;
  readonly timing: string;
  readonly risk?: string | null;
}

interface TetWatches {
  readonly monitors: ReadonlyArray<TetMonitor>;
  readonly releases: ReadonlyArray<TetReleaseWatch>;
  readonly entrusted?: ReadonlyArray<TetEntrustedMatter>;
}

/** Equal times mean no quiet hours. */
export interface TetQuietHours {
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
}

/** What Tet does with a model while nobody is waiting. Memory and ideas need background work. */
export interface TetBackgroundSettings {
  readonly work: boolean;
  readonly memory: boolean;
  /** Missing when the home's operator chose no Spaces for ideas. */
  readonly ideas?: boolean;
}

export type TetReminderEdit = Pick<
  TetReminder,
  "title" | "task" | "onlyNews" | "repeat" | "duringQuietHours"
> & { readonly at?: string };

interface RemindersState {
  readonly status: "loading" | "ready" | "failed" | "denied";
  readonly rows: ReadonlyArray<TetReminder> | null;
  /** Null when the home predates them. */
  readonly watches: TetWatches | null;
  /** Null when the home predates the setting. */
  readonly quiet: TetQuietHours | null;
  /** Null when the home predates the setting. */
  readonly background: TetBackgroundSettings | null;
  readonly loadedAt: number | null;
}

const EMPTY: RemindersState = {
  status: "loading",
  rows: null,
  watches: null,
  quiet: null,
  background: null,
  loadedAt: null,
};
let state = EMPTY;
const listeners = new Set<() => void>();
// Bumped when Tet's grant goes away: an answer from before it must not restore the list.
let generation = 0;
let following = false;
let loading = false;
let stale = false;

function setState(next: RemindersState) {
  const rows = next.rows;
  state =
    rows && rows !== state.rows
      ? {
          ...next,
          rows: [...rows].sort(
            (a, b) =>
              Number(a.status === "paused") - Number(b.status === "paused") ||
              Date.parse(a.at) - Date.parse(b.at),
          ),
        }
      : next;
  for (const listener of listeners) listener();
}

function followGrant() {
  if (following) return;
  following = true;
  tet.subscribe(() => {
    if (tet.getSnapshot().grant !== "none") return;
    generation++;
    if (state !== EMPTY) setState(EMPTY);
  });
}

export const reminders = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => state,
};

const isTetCallError = Schema.is(TetCallError);
export const callStatus = (error: unknown) => (isTetCallError(error) ? error.status : undefined);

async function readSetting<T>(
  method: "quietHours" | "backgroundSettings" | "watches",
  field: keyof T,
) {
  try {
    const value = await tet.call<T | null>(method, "personal");
    return value?.[field] === undefined ? null : value;
  } catch (error) {
    const status = callStatus(error);
    if (status && status >= 400 && status < 500) return null;
    throw error;
  }
}

export async function loadReminders() {
  followGrant();
  stale = true;
  if (loading) return;
  loading = true;
  while (stale) {
    stale = false;
    const started = generation;
    if (state.status !== "ready") setState({ ...state, status: "loading" });
    let next: RemindersState;
    try {
      const [rows, watches, quiet, background] = await Promise.all([
        tet.call<ReadonlyArray<TetReminder>>("reminders", "personal"),
        readSetting<TetWatches>("watches", "monitors"),
        readSetting<TetQuietHours>("quietHours", "start"),
        readSetting<TetBackgroundSettings>("backgroundSettings", "work"),
      ]);
      next = { status: "ready", rows, watches, quiet, background, loadedAt: Date.now() };
    } catch (error) {
      next = [401, 403].includes(callStatus(error) ?? 0)
        ? { ...EMPTY, status: "denied" }
        : { ...state, status: "failed" };
    }
    if (started === generation && !stale) setState(next);
  }
  loading = false;
}

/** Loads now and after every change the home reports, until the returned stop. */
export function followReminders() {
  let { catalog } = tet.getSnapshot();
  void loadReminders();
  return tet.subscribe(() => {
    const next = tet.getSnapshot().catalog;
    if (next === catalog) return;
    catalog = next;
    if (next) void loadReminders();
  });
}

export async function changeReminder(
  { id, revision }: TetReminder,
  action: "pause" | "resume" | "cancel" | "edit" | "run",
  reminder?: TetReminderEdit,
) {
  const started = generation;
  try {
    const updated = await tet.call<TetReminder & { readonly waiting?: boolean }>(
      "changeReminder",
      "personal",
      {
        id,
        action,
        revision,
        ...(reminder ? { reminder } : {}),
      },
    );
    if (action === "run") return updated;
    if (started !== generation || !state.rows) return;
    const rows =
      updated.status === "cancelled"
        ? state.rows.filter((row) => row.id !== id)
        : state.rows.map((row) => (row.id === id ? updated : row));
    setState({ ...state, rows });
    return updated;
  } finally {
    void loadReminders();
  }
}

export async function changeWatch(
  watch: TetMonitor | TetReleaseWatch,
  action: "pause" | "resume" | "cancel",
) {
  const { id } = watch;
  const started = generation;
  const replace = <T extends TetMonitor | TetReleaseWatch>(rows: ReadonlyArray<T>, updated: T) =>
    updated.status === "active" || updated.status === "paused"
      ? rows.map((row) => (row.id === id ? { ...row, ...updated } : row))
      : rows.filter((row) => row.id !== id);
  try {
    if ("feedId" in watch) {
      const updated = await tet.call<TetReleaseWatch>(action, "personal", { id });
      if (started !== generation || !state.watches) return;
      const releases = replace(state.watches.releases, updated);
      setState({ ...state, watches: { ...state.watches, releases } });
    } else {
      const { revision } = watch;
      const updated = await tet.call<TetMonitor>("changeReminder", "personal", {
        id,
        action,
        revision,
      });
      if (started !== generation || !state.watches) return;
      const monitors = replace(state.watches.monitors, updated);
      setState({ ...state, watches: { ...state.watches, monitors } });
    }
  } finally {
    void loadReminders();
  }
}

export async function endEntrustedMatter(matter: {
  readonly id: string;
  readonly revision?: number;
  readonly spaceId?: string;
}) {
  const { id, revision, spaceId } = matter;
  const started = generation;
  try {
    await tet.call<TetEntrustedMatter>("changeReminder", spaceId ?? "personal", {
      id,
      action: "cancel",
      ...(revision !== undefined ? { revision } : {}),
    });
    if (started !== generation || !state.watches?.entrusted) return;
    const entrusted = state.watches.entrusted.filter((row) => row.id !== id);
    setState({ ...state, watches: { ...state.watches, entrusted } });
  } finally {
    void loadReminders();
  }
}

export async function setQuietHours(hours: Pick<TetQuietHours, "start" | "end">) {
  const started = generation;
  const quiet = await tet.call<TetQuietHours>("quietHours", "personal", { ...hours });
  if (started === generation) setState({ ...state, quiet });
}

export async function setBackgroundSettings(change: Partial<TetBackgroundSettings>) {
  const started = generation;
  const background = await tet.call<TetBackgroundSettings>("backgroundSettings", "personal", {
    ...change,
  });
  if (started === generation) setState({ ...state, background });
}
