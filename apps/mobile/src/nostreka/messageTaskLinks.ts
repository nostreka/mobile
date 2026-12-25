import { TASK_STAGES, type TaskStage } from "./taskBoard";
import { nostrekaTetClient as tet } from "./tetClient";

const TASK_UID = /^[a-z0-9]{26}$/i;
const NOSTREKA_TASK_URL = /^nostreka:\/\/task\/([a-z0-9]{26})$/i;
const CODE_BLOCK_OR_SPAN = /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`/g;
const MARKDOWN_LINK = /\[([^\]\n]+)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
const RAW_TASK_LINK =
  /\b(?:nostreka:\/\/task\/[a-z0-9]{26}|https:\/\/work\.nostreka\.dev\/kata\?[^\s<>()[\]]+)/gi;

export const TASK_LINK_FRESH_MS = 30_000;
export const TASK_LINK_REFRESH_MS = 60_000;

export interface ResolvedTaskLink {
  readonly spaceId: string;
  readonly issue: string;
  readonly title?: string | undefined;
  readonly stage?: string | undefined;
  readonly paused?: boolean | undefined;
  readonly go?: boolean | undefined;
}

export interface MessageTaskLink {
  readonly uid: string;
  readonly label?: string | undefined;
}

const NO_TASK_LINKS: ReadonlyArray<MessageTaskLink> = [];

/** Strictly matches `nostreka://task/<26-char-uid>` and `https://work.nostreka.dev/kata?issue=<26-char-uid>`. */
export function taskUid(href: string): string | undefined {
  let uid = NOSTREKA_TASK_URL.exec(href)?.[1];
  if (!uid && /^https:\/\//i.test(href)) {
    try {
      const url = new URL(href);
      if (
        url.host !== "work.nostreka.dev" ||
        url.pathname !== "/kata" ||
        url.username ||
        url.password
      )
        return undefined;
      uid = url.searchParams.get("issue") ?? undefined;
    } catch {
      return undefined;
    }
  }
  return uid && TASK_UID.test(uid) ? uid : undefined;
}

export function taskStageOf(stage: string): TaskStage {
  return TASK_STAGES.find((entry) => entry === stage) ?? "assigned";
}

/** Unique task links in a markdown message, in order of first appearance, skipping code blocks. */
export function extractTaskLinks(markdown: string): ReadonlyArray<MessageTaskLink> {
  if (!markdown.includes("nostreka://task/") && !markdown.includes("work.nostreka.dev/kata")) {
    return NO_TASK_LINKS;
  }
  const stripped = markdown.replace(CODE_BLOCK_OR_SPAN, " ");
  const found: Array<{ index: number; uid: string; label?: string }> = [];
  const covered: Array<{ start: number; end: number }> = [];

  for (const match of stripped.matchAll(MARKDOWN_LINK)) {
    const label = match[1]?.trim();
    const href = match[2];
    if (!href) continue;
    const uid = taskUid(href);
    if (!uid) continue;
    const start = match.index ?? 0;
    covered.push({ start, end: start + match[0].length });
    found.push({ index: start, uid, ...(label ? { label } : {}) });
  }

  for (const match of stripped.matchAll(RAW_TASK_LINK)) {
    const start = match.index ?? 0;
    if (covered.some((range) => start >= range.start && start < range.end)) continue;
    const raw = match[0].replace(/[.,;:!?]+$/, "");
    const uid = taskUid(raw);
    if (!uid) continue;
    found.push({ index: start, uid });
  }

  if (found.length === 0) return NO_TASK_LINKS;
  found.sort((a, b) => a.index - b.index);
  const byUid = new Map<string, MessageTaskLink>();
  for (const entry of found) {
    const existing = byUid.get(entry.uid);
    if (!existing) {
      byUid.set(entry.uid, { uid: entry.uid, ...(entry.label ? { label: entry.label } : {}) });
    } else if (!existing.label && entry.label) {
      byUid.set(entry.uid, { uid: entry.uid, label: entry.label });
    }
  }
  return [...byUid.values()];
}

type ResolveTaskRequest = { readonly uid: string; readonly paused?: boolean };

interface TaskCacheEntry {
  readonly at: number;
  readonly task?: ResolvedTaskLink | undefined;
  readonly inFlight?: Promise<ResolvedTaskLink | undefined> | undefined;
}

export interface TaskLinkStore {
  get(uid: string): ResolvedTaskLink | undefined;
  read(uid: string, options?: { force?: boolean }): Promise<ResolvedTaskLink | undefined>;
  open(uid: string): Promise<ResolvedTaskLink>;
  setPaused(uid: string, paused: boolean): Promise<ResolvedTaskLink>;
  subscribe(listener: () => void): () => void;
  reset(): void;
}

export function createTaskLinkStore(deps: {
  readonly resolveTask: (params: ResolveTaskRequest) => Promise<ResolvedTaskLink>;
  readonly canRead?: () => boolean;
  readonly now?: () => number;
  readonly freshMs?: number;
}): TaskLinkStore {
  const now = deps.now ?? (() => Date.now());
  const freshMs = deps.freshMs ?? TASK_LINK_FRESH_MS;
  const canRead = deps.canRead ?? (() => true);
  const entries = new Map<string, TaskCacheEntry>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const read = async (
    uid: string,
    options?: { force?: boolean },
  ): Promise<ResolvedTaskLink | undefined> => {
    if (!canRead()) return entries.get(uid)?.task;
    const known = entries.get(uid);
    if (!options?.force && known && now() - known.at < freshMs) {
      return known.inFlight ? known.inFlight : known.task;
    }
    const at = now();
    const request = deps
      .resolveTask({ uid })
      .then((task) => {
        // An answer from before a later change says less than what is shown.
        if (entries.get(uid)?.at === at) entries.set(uid, { at, task });
        return task;
      })
      .catch(() => {
        const current = entries.get(uid);
        if (current?.at === at) entries.set(uid, { at, task: current.task });
        return undefined;
      })
      .finally(notify);
    entries.set(uid, { at, task: known?.task, inFlight: request });
    return request;
  };

  const open = async (uid: string): Promise<ResolvedTaskLink> => {
    const known = entries.get(uid)?.task;
    if (known?.spaceId && known?.issue) return known;
    const at = now();
    const task = await deps.resolveTask({ uid });
    if (entries.get(uid)?.at === at || !entries.has(uid)) {
      entries.set(uid, { at, task });
      notify();
    }
    return task;
  };

  const setPaused = async (uid: string, paused: boolean): Promise<ResolvedTaskLink> => {
    const known = entries.get(uid);
    const at = now();
    entries.set(uid, { at, task: known?.task });
    try {
      const task = await deps.resolveTask({ uid, paused });
      if (entries.get(uid)?.at === at) entries.set(uid, { at, task });
      notify();
      return task;
    } catch (error) {
      // Re-read so the pill shows how the task really stands after a failed change.
      if (entries.get(uid)?.at === at) entries.delete(uid);
      notify();
      void read(uid, { force: true });
      throw error;
    }
  };

  return {
    get: (uid) => entries.get(uid)?.task,
    read,
    open,
    setPaused,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset: () => {
      if (entries.size === 0) return;
      entries.clear();
      notify();
    },
  };
}

export const messageTaskLinks = createTaskLinkStore({
  resolveTask: (params) => tet.call<ResolvedTaskLink>("resolveTask", "personal", params),
  canRead: () => tet.getSnapshot().grant === "online",
});

let lastHomeId: string | undefined;
tet.subscribe(() => {
  const snapshot = tet.getSnapshot();
  const homeId = snapshot.catalog?.homeEnvironmentId;
  if (snapshot.grant === "none" || (lastHomeId !== undefined && homeId !== lastHomeId)) {
    messageTaskLinks.reset();
  }
  if (homeId !== undefined) lastHomeId = homeId;
});
