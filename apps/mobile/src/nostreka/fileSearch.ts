import {
  isListedThreadLineage,
  readFileRef,
  type EnvironmentId,
  type OrchestrationV2SearchThreadsInput,
  type OrchestrationV2SearchThreadsResult,
  type ThreadId,
  type MessageId,
  type OrchestrationV2GetMessageContextResult,
} from "@t3tools/contracts";
import * as Hash from "effect/Hash";
import {
  entryItemId,
  entryPath,
  matches,
  searchEntries,
  type CollectionEntry,
  type FileMatch,
} from "./spaceCollection";
import type { TetSpace, TetThreadRef } from "./tetClient";

export interface FileHit {
  readonly kind: "file" | "folder" | "note";
  readonly collection: "folder" | "delivery" | "saved";
  readonly spaceId: string;
  readonly spaceName: string;
  readonly name: string;
  readonly path?: string;
  readonly itemId?: string;
  readonly revisionId: string;
  readonly version?: number;
  readonly versionCount?: number;
  readonly updatedAt: string;
  readonly fileRef?: unknown;
  readonly projectIds?: readonly string[];
  readonly match: FileMatch;
}

export type FileGap = {
  spaceId: string;
  source: "folder" | "messages" | "library" | "content";
  computer?: string;
  earlier?: boolean;
};
/** How far a search reached into documents. Every page of results repeats it for the whole search. */
export interface SearchedText {
  /** Pages read from scans and photos. An older home never sends it. */
  readonly ocrPages?: number;
  /** Pages without any text that could be read. */
  readonly blankPages?: number;
}
export interface SearchPage {
  items: readonly FileHit[];
  nextOffset: number | null;
  gaps: readonly FileGap[];
  incomplete: boolean;
  content?: SearchedText | undefined;
}
export type FileScope =
  | { kind: "space" | "everywhere" }
  | { kind: "project"; id: string }
  | { kind: "folder"; path: string; id: string }
  | { kind: "thread"; thread: TetThreadRef };

export function unseenSpaces(root: string, scope: FileScope, spaces: readonly TetSpace[]) {
  if (scope.kind !== "everywhere") return [];
  const reader = spaces.find((space) => space.id === root);
  if (!reader) return [];
  return spaces
    .filter(
      (space) =>
        !space.parentId &&
        !space.archived &&
        space.id !== root &&
        (reader.seesOthers === false || space.visibleToOthers === false),
    )
    .map((space) => space.id);
}

export function scopeParams(root: string, scope: FileScope) {
  switch (scope.kind) {
    case "everywhere":
      return { everywhere: true };
    case "project":
      return { space: root, projectId: scope.id };
    case "folder":
      return { space: scope.id, path: scope.path };
    // A work thread is searched through its own grant. Only its versions go to the home.
    default:
      return { space: root };
  }
}

export function localMatches(entries: readonly CollectionEntry[], query: string, scope: FileScope) {
  if (scope.kind === "thread") return [];
  return searchEntries(entries, query).flatMap((entry): CollectionEntry[] => {
    if (scope.kind === "project" && entry.spaceId !== scope.id) return [];
    if (
      scope.kind === "folder" &&
      (entry.spaceId !== scope.id || !entryPath(entry)?.startsWith(scope.path + "/"))
    )
      return [];
    if (
      entry.source === "library" &&
      entry.fromConversation &&
      query &&
      !matches(entry.name, query)
    ) {
      const previous = entry.versions.find((v) => matches(v.name, query));
      if (previous)
        return [
          {
            ...entry,
            name: previous.name,
            revisionId: previous.id,
            currentRevisionId: entry.revisionId,
            match: { kind: "previousName", text: previous.name },
          },
        ];
    }
    return [entry];
  });
}

const place = (space: string, id: string) => JSON.stringify([space, id]);
export const threadPlace = place;
export function mergeHits(
  local: readonly CollectionEntry[],
  hits: readonly FileHit[],
  known: readonly CollectionEntry[] = local,
) {
  const byId = new Map(known.map((e) => [place(e.spaceId, entryItemId(e) ?? ""), e]));
  const byPath = new Map(known.map((e) => [place(e.spaceId, entryPath(e) ?? ""), e]));
  const results = new Map<string, CollectionEntry>();
  const replaced = new Set<string>();
  for (const hit of hits) {
    const { spaceId, spaceName, name, itemId, revisionId, path, updatedAt, match, version } = hit;
    if (hit.kind !== "file" || !revisionId) continue;
    const prior =
      (itemId && byId.get(place(spaceId, itemId))) ||
      (path && byPath.get(place(spaceId, path))) ||
      undefined;
    const key = JSON.stringify([spaceId, itemId ?? path, revisionId]);
    const existing = results.get(key);
    if (existing && match.kind !== "message") continue;
    const fileRef = readFileRef(hit.fileRef);
    const shared = {
      key,
      spaceId,
      spaceName,
      name,
      at: Date.parse(updatedAt) || 0,
      revisionId,
      words: "",
      match,
    };
    if (hit.collection === "folder" && path) {
      results.set(
        key,
        prior?.source === "folder" && prior.revisionId === revisionId && prior.file.path === path
          ? { ...prior, match, spaceName }
          : {
              ...shared,
              source: "document",
              path,
              folder: path.split("/").slice(0, -1).join("/"),
              ...(itemId ? { itemId } : {}),
            },
      );
    } else if (itemId && hit.collection !== "folder") {
      const versions = prior?.source === "library" ? prior.versions : [];
      results.set(key, {
        ...shared,
        source: "library",
        folder: "",
        itemId,
        fromConversation: true,
        delivered:
          hit.collection === "delivery" &&
          fileRef?.delivery === "confirmed" &&
          fileRef.spaceId === spaceId &&
          fileRef.itemId === itemId &&
          fileRef.revisionId === revisionId,
        currentRevisionId: fileRef?.currentRevisionId ?? prior?.revisionId ?? revisionId,
        projectIds: hit.projectIds ?? (prior?.source === "library" ? prior.projectIds : undefined),
        versionCount: hit.versionCount ?? versions.length,
        versions: versions.some((v) => v.id === revisionId)
          ? versions
          : [
              ...versions,
              {
                id: revisionId,
                name,
                createdAt: updatedAt,
                ...(version === undefined ? {} : { version }),
              },
            ],
      });
    }
    if (prior && results.has(key)) replaced.add(prior.key);
  }
  return [...results.values(), ...local.filter((e) => !replaced.has(e.key))];
}

export const emptyPage: SearchPage = { items: [], nextOffset: null, gaps: [], incomplete: false };
export function joinPages(first: SearchPage, next: SearchPage): SearchPage {
  return {
    items: [...first.items, ...next.items],
    nextOffset: next.nextOffset,
    gaps: [...first.gaps, ...next.gaps],
    incomplete: first.incomplete || next.incomplete,
    content: first.content ?? next.content,
  };
}

const addText = (a: SearchedText | undefined, b: SearchedText | undefined) =>
  a && b
    ? {
        ocrPages: (a.ocrPages ?? 0) + (b.ocrPages ?? 0),
        blankPages: (a.blankPages ?? 0) + (b.blankPages ?? 0),
      }
    : (a ?? b);

export async function confirmedHits(
  ids: readonly string[],
  read: (revisionIds: string[]) => Promise<SearchPage>,
  signal: AbortSignal,
) {
  let page = emptyPage;
  for (let i = 0; i < ids.length; i += 100) {
    if (signal.aborted) return emptyPage;
    const batch = ids.slice(i, i + 100);
    const answer = await read(batch);
    if (signal.aborted) return emptyPage;
    page = {
      ...joinPages(page, {
        ...answer,
        items: answer.items.filter(
          (item) => item.collection === "delivery" && batch.includes(item.revisionId),
        ),
      }),
      // Each batch asks about other files.
      content: addText(page.content, answer.content),
    };
  }
  return page;
}

/**
 * Changes when a thread that the phone has not loaded enters or leaves the search. Loaded threads
 * are listed in the request itself, so a new one elsewhere does not start the search again.
 */
export function unloadedThreads(
  placed: readonly { environmentId: string; threadId: string }[],
  loaded: ReadonlySet<string>,
  allows: (environmentId: EnvironmentId, threadId: ThreadId) => boolean,
) {
  const exceptions = new Set<string>();
  const usual = new Map<string, boolean>();
  for (const { environmentId, threadId } of placed) {
    const key = place(environmentId, threadId);
    if (loaded.has(key)) continue;
    const id = environmentId as EnvironmentId;
    // What applies to a thread that nobody has placed or hidden.
    let unplaced = usual.get(id);
    if (unplaced === undefined) usual.set(id, (unplaced = allows(id, "" as ThreadId)));
    if (allows(id, threadId as ThreadId) !== unplaced) exceptions.add(key);
  }
  return Hash.string(JSON.stringify([[...usual].sort(), [...exceptions].sort()]));
}

const SEARCH_LIMIT = 50;
type ThreadSearch = (
  input: Pick<OrchestrationV2SearchThreadsInput, "limit" | "threadIds" | "olderSettledBefore">,
) => Promise<OrchestrationV2SearchThreadsResult>;

/**
 * The phone holds only the newest settled threads. The computer names the older ones that match,
 * but with one message for each, so those threads are searched again for the message with the file.
 */
export async function matchingMessages({
  threadIds: known,
  olderThan,
  search,
  allows,
}: {
  threadIds: readonly ThreadId[];
  olderThan: string | null;
  search: ThreadSearch;
  allows: (threadId: ThreadId) => boolean;
}) {
  let cut = false;
  const read = async (input: Parameters<ThreadSearch>[0]) => {
    const result = await search({ ...input, limit: SEARCH_LIMIT });
    cut ||= result.matches.length >= SEARCH_LIMIT;
    return result;
  };
  const inThreads = async (threadIds: readonly ThreadId[]) =>
    threadIds.length ? (await read({ threadIds: [...threadIds] })).matches : [];
  const inOlder = async () => {
    if (olderThan === null) return { threadIds: [], rows: [] };
    try {
      const { threads = [] } = await read({ olderSettledBefore: olderThan });
      const threadIds = threads.flatMap(({ id, lineage }) =>
        isListedThreadLineage(lineage) && !known.includes(id) && allows(id) ? [id] : [],
      );
      return { threadIds, rows: await inThreads(threadIds) };
    } catch {
      cut = true;
      return { threadIds: [], rows: [] };
    }
  };
  const [rows, older] = await Promise.all([inThreads(known), inOlder()]);
  return { threadIds: [...known, ...older.threadIds], rows: [...rows, ...older.rows], cut };
}

// Adapted from nostreka/nostreka@shared/file-ref.mjs: an image keeps its label and loses its internal composer address.
const imageLabels = (text: string) =>
  text.replace(/!\[([^\]\n]*)\]\(t3-context:\/\/v1\/image\/[\w-]+\)/g, "$1");

/** A search result is only a pointer. Its text and files come from the still-readable message. */
export async function messageFiles({
  environmentId,
  query,
  threadIds,
  rows,
  cut = false,
  signal,
  confirm,
  readable,
  read,
  gap,
}: {
  environmentId: EnvironmentId;
  query: string;
  threadIds: readonly ThreadId[];
  rows: readonly { threadId: ThreadId; messageId?: MessageId }[];
  /** Whether more messages can match than the computer named. */
  cut?: boolean;
  signal: AbortSignal;
  confirm: (ids: string[]) => Promise<SearchPage>;
  readable: () => boolean;
  read: (
    threadId: ThreadId,
    messageId: MessageId,
  ) => Promise<typeof OrchestrationV2GetMessageContextResult.Type>;
  gap: FileGap;
}) {
  const matches = new Map<string, FileMatch>();
  const missed = { ...emptyPage, incomplete: true, gaps: [gap] };
  let partial = cut;
  for (let start = 0; start < rows.length; start += 4) {
    if (!readable()) return missed;
    const group = rows.slice(start, start + 4);
    const messages = await Promise.all(
      group.map(({ threadId, messageId }) =>
        messageId && threadIds.includes(threadId) ? read(threadId, messageId) : null,
      ),
    );
    for (const [indexInGroup, { threadId, messageId }] of group.entries()) {
      const result = messages[indexInGroup];
      // `targetIndex` counts from the start of the thread, not of the part that came back.
      const message = result?.messages.find((row) => row.messageId === messageId);
      if (
        !messageId ||
        !message ||
        result?.thread.deletedAt ||
        message.streaming ||
        result?.thread.id !== threadId ||
        result.messageId !== messageId
      ) {
        partial = true;
        continue;
      }
      const body = imageLabels(message.text);
      const index = body.toLowerCase().indexOf(query.toLowerCase());
      const start = Math.max(0, index - 60);
      const text = body.slice(start, start + query.length + 140);
      for (const { fileRef } of message.attachments ?? []) {
        if (fileRef?.delivery === "confirmed")
          matches.set(fileRef.revisionId, {
            kind: "message",
            text,
            ref: { source: "seszat", environmentId, threadId, messageId },
          });
      }
    }
  }
  if (!readable()) return missed;
  const page = await confirmedHits([...matches.keys()], confirm, signal);
  if (!readable()) return missed;
  return {
    ...page,
    items: page.items.map((item) => ({ ...item, match: matches.get(item.revisionId)! })),
    incomplete: partial || page.incomplete,
    gaps: partial ? [...page.gaps, gap] : page.gaps,
  };
}
