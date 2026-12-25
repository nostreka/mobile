import { TASK_STAGES, type TaskStage } from "./taskBoard";
import { nostrekaTetClient as tet } from "./tetClient";

const TASK_UID = /^[a-z0-9]{26}$/i;
const NOSTREKA_TASK_URL = /^nostreka:\/\/task\/([a-z0-9]{26})$/i;
const HAS_TASK_LINK_HINT = /nostreka:\/\/task\/|work\.nostreka\.dev\/kata/i;
const RAW_TASK_LINK =
  /(?:nostreka:\/\/task\/[a-z0-9]{26}|https:\/\/work\.nostreka\.dev\/kata\?[^\s<>()[\]]+)/iy;

export const TASK_LINK_FRESH_MS = 30_000;
export const TASK_LINK_REFRESH_MS = 60_000;

export interface ResolvedTaskLink {
  readonly spaceId: string;
  readonly issue: string;
  readonly stage?: string | undefined;
}

interface TaskLinkMatch {
  readonly start: number;
  readonly end: number;
  readonly uid: string;
}

const NO_UIDS: ReadonlyArray<string> = [];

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

export function taskStageOf(stage: string | undefined): TaskStage | undefined {
  return stage ? TASK_STAGES.find((entry) => entry === stage) : undefined;
}

function skipInlineCodeSpan(text: string, start: number): number {
  let ticks = 0;
  while (text[start + ticks] === "`") ticks++;
  let i = start + ticks;
  while (i < text.length) {
    if (text[i] === "`") {
      let run = 0;
      while (text[i + run] === "`") run++;
      if (run === ticks) return i + run;
      i += run;
    } else {
      i++;
    }
  }
  return start + ticks;
}

function skipFencedCodeBlock(text: string, lineStart: number): number | undefined {
  let i = lineStart;
  let spaces = 0;
  while (spaces < 3 && text[i] === " ") {
    spaces++;
    i++;
  }
  const ch = text[i];
  if (ch !== "`" && ch !== "~") return undefined;
  let fenceLen = 0;
  while (text[i + fenceLen] === ch) fenceLen++;
  if (fenceLen < 3) return undefined;
  let eol = text.indexOf("\n", i + fenceLen);
  if (ch === "`" && text.slice(i + fenceLen, eol === -1 ? text.length : eol).includes("`")) {
    return undefined;
  }
  if (eol === -1) return text.length;
  let pos = eol + 1;
  while (pos < text.length) {
    let lineEnd = text.indexOf("\n", pos);
    if (lineEnd === -1) lineEnd = text.length;
    let j = pos;
    let indent = 0;
    while (indent < 3 && text[j] === " ") {
      indent++;
      j++;
    }
    let closeLen = 0;
    while (text[j + closeLen] === ch) closeLen++;
    if (closeLen >= fenceLen) {
      let rest = j + closeLen;
      while (rest < lineEnd && (text[rest] === " " || text[rest] === "\t")) rest++;
      if (rest === lineEnd) return lineEnd < text.length ? lineEnd + 1 : lineEnd;
    }
    pos = lineEnd + 1;
  }
  return text.length;
}

function parseMarkdownLink(text: string, start: number): TaskLinkMatch | undefined {
  let j = start + 1;
  let depth = 1;
  while (j < text.length && depth > 0) {
    const ch = text[j];
    if (ch === "\\") {
      j += 2;
    } else if (ch === "`") {
      j = skipInlineCodeSpan(text, j);
    } else if (ch === "[") {
      depth++;
      j++;
    } else if (ch === "]") {
      depth--;
      j++;
    } else if (ch === "\n" && text[j + 1] === "\n") {
      return undefined;
    } else {
      j++;
    }
  }
  if (depth !== 0 || text[j] !== "(") return undefined;

  let k = j + 1;
  while (k < text.length && (text[k] === " " || text[k] === "\t")) k++;
  let href = "";
  if (text[k] === "<") {
    const closeAngle = text.indexOf(">", k + 1);
    if (closeAngle === -1 || text.slice(k + 1, closeAngle).includes("\n")) return undefined;
    href = text.slice(k + 1, closeAngle);
    k = closeAngle + 1;
  } else {
    const hrefStart = k;
    let parenDepth = 0;
    while (k < text.length) {
      const ch = text[k];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") break;
      if (ch === "(") {
        parenDepth++;
      } else if (ch === ")") {
        if (parenDepth === 0) break;
        parenDepth--;
      }
      k++;
    }
    href = text.slice(hrefStart, k);
  }
  while (k < text.length && (text[k] === " " || text[k] === "\t")) k++;
  if (text[k] === '"' || text[k] === "'") {
    const quote = text[k];
    k++;
    while (k < text.length && text[k] !== quote) {
      if (text[k] === "\\") k += 2;
      else k++;
    }
    if (text[k] !== quote) return undefined;
    k++;
    while (k < text.length && (text[k] === " " || text[k] === "\t")) k++;
  }
  if (text[k] !== ")") return undefined;
  const uid = taskUid(href);
  return uid ? { start, end: k + 1, uid } : undefined;
}

function findTaskLinks(markdown: string): ReadonlyArray<TaskLinkMatch> {
  if (!HAS_TASK_LINK_HINT.test(markdown)) return [];
  const matches: TaskLinkMatch[] = [];
  let i = 0;
  while (i < markdown.length) {
    if (i === 0 || markdown[i - 1] === "\n") {
      const afterFence = skipFencedCodeBlock(markdown, i);
      if (afterFence !== undefined) {
        i = afterFence;
        continue;
      }
    }
    const ch = markdown[i];
    if (ch === "`") {
      i = skipInlineCodeSpan(markdown, i);
      continue;
    }
    if (ch === "\\" && i + 1 < markdown.length) {
      i += 2;
      continue;
    }
    if (ch === "!" && markdown[i + 1] === "[") {
      i += 2;
      continue;
    }
    if (ch === "[") {
      const link = parseMarkdownLink(markdown, i);
      if (link) {
        matches.push(link);
        i = link.end;
        continue;
      }
      i++;
      continue;
    }
    if (ch === "<") {
      const close = markdown.indexOf(">", i + 1);
      if (close !== -1) {
        const inner = markdown.slice(i + 1, close);
        if (!/\s/.test(inner)) {
          const uid = taskUid(inner);
          if (uid) {
            matches.push({ start: i, end: close + 1, uid });
            i = close + 1;
            continue;
          }
        }
      }
      i++;
      continue;
    }
    if (
      (ch === "n" || ch === "N" || ch === "h" || ch === "H") &&
      (i === 0 || !/[a-z0-9]/i.test(markdown[i - 1] ?? ""))
    ) {
      RAW_TASK_LINK.lastIndex = i;
      const match = RAW_TASK_LINK.exec(markdown);
      if (match) {
        const raw = match[0].replace(/[.,;:!?]+$/, "");
        const uid = taskUid(raw);
        if (uid) {
          matches.push({ start: i, end: i + raw.length, uid });
          i += raw.length;
          continue;
        }
      }
    }
    i++;
  }
  return matches;
}

/** Unique task UIDs linked in a markdown message, in order of first appearance, skipping code. */
export function extractTaskLinkUids(markdown: string): ReadonlyArray<string> {
  const matches = findTaskLinks(markdown);
  if (matches.length === 0) return NO_UIDS;
  const seen = new Set<string>();
  for (const match of matches) seen.add(match.uid);
  return [...seen];
}

/** Appends ` · **Stage**` inline after each task link that has a known stage, leaving code untouched. */
export function annotateTaskLinks(
  markdown: string,
  stageLabelFor: (uid: string) => string | undefined,
): string {
  const matches = findTaskLinks(markdown);
  if (matches.length === 0) return markdown;
  let out = "";
  let cursor = 0;
  let changed = false;
  for (const match of matches) {
    const label = stageLabelFor(match.uid);
    if (!label) continue;
    out += `${markdown.slice(cursor, match.end)} · **${label}**`;
    cursor = match.end;
    changed = true;
  }
  return changed ? out + markdown.slice(cursor) : markdown;
}

interface TaskCacheEntry {
  readonly at: number;
  readonly task?: ResolvedTaskLink | undefined;
  readonly inFlight?: Promise<ResolvedTaskLink | undefined> | undefined;
}

export interface TaskLinkStore {
  get(uid: string): ResolvedTaskLink | undefined;
  read(uid: string, options?: { force?: boolean }): Promise<ResolvedTaskLink | undefined>;
  open(uid: string): Promise<ResolvedTaskLink>;
  subscribe(listener: () => void): () => void;
  reset(): void;
}

export function createTaskLinkStore(deps: {
  readonly resolveTask: (params: { readonly uid: string }) => Promise<ResolvedTaskLink>;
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

  return {
    get: (uid) => entries.get(uid)?.task,
    read,
    open,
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
