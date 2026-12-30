import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { hasUnseenRunFailure } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadRequest,
} from "@t3tools/client-runtime/state/thread-status";
import { readFileRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { mSource, msg } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";
import { relativeTime } from "../lib/time";
import { isUninvited } from "./browserTabs";
import type { BrowserCatalogTab } from "./connect/browser-page.mjs";
import { verificationKey, type OfflineWindowSnapshot } from "./offlineWindow";
import { isProjectlessDraftKey } from "../state/new-task-draft-key";
import type { ComposerDraft } from "../state/use-composer-drafts";
import {
  isTetContactThreadIn,
  type TetCatalog,
  type TetSpace,
  type TetThreadRef,
  type TetWaitingItem,
} from "./tetClient";

export type ReadingState = "live" | "cached" | "expired";
export function readingState(
  window: OfflineWindowSnapshot,
  sessionOnline: boolean,
  environmentId?: string,
  connected = false,
): ReadingState {
  if (sessionOnline && (environmentId === undefined || connected)) return "live";
  if (!sessionOnline && window.session.expired) return "expired";
  if (environmentId !== undefined && window.environments.get(environmentId)?.expired !== false)
    return "expired";
  return "cached";
}

export function hostReadingState(
  window: OfflineWindowSnapshot,
  sessionOnline: boolean,
  environmentId: string,
  connectionId: string | undefined,
  confirmed: boolean,
  grantOnline: boolean | undefined,
): ReadingState {
  const key = verificationKey(environmentId, connectionId);
  if (key !== environmentId) {
    if (confirmed) return "live";
    return window.environments.get(key)?.expired === false ? "cached" : "expired";
  }
  // Without Connect a grant stays online only while its direct channel works.
  if (confirmed && grantOnline === true) return "live";
  if (sessionOnline && grantOnline === undefined) return "expired";
  return readingState(window, sessionOnline, environmentId);
}

export function threadAccess(
  state: ReadingState,
  unconfirmed: boolean,
  read: boolean,
  operate: boolean,
) {
  const readable = read && state !== "expired";
  const live = readable && state === "live" && !unconfirmed;
  return { readable, live, canOperate: live && operate };
}

export function visibleHostThreads(
  threads: readonly EnvironmentThreadShell[],
  hidden: readonly TetThreadRef[] | null,
  state: (id: string) => ReadingState,
) {
  if (hidden === null) return [];
  return threads.filter(
    (thread) =>
      !isTetContactThreadIn(hidden, thread.environmentId, thread.id) &&
      state(thread.environmentId) !== "expired",
  );
}

/** What the list of remote tabs may say about a page, and whether its thread's computer answers. */
export function remoteTabRow(
  tab: BrowserCatalogTab,
  hidden: readonly TetThreadRef[],
  state: (id: string) => ReadingState,
  isPrivate: (environmentId: string, threadId: string) => boolean,
  spaceOf: (environmentId: string, threadId: string) => TetSpace | undefined,
  lineage: EnvironmentThreadShell["lineage"] | null,
) {
  const { environmentId, remote } = tab;
  const named = tab.private ? null : { title: tab.title, origin: tab.origin };
  if (isUninvited(remote)) return { page: named, thread: "none", reachable: true } as const;
  const reading = state(environmentId);
  if (!lineage || reading === "expired")
    return { page: null, thread: "unknown", reachable: false } as const;
  // A subagent has its own Browser identity, but inherits its parent's Space.
  const parent = lineage.relationshipToParent === "subagent" ? lineage.parentThreadId : null;
  const threadId = parent ?? remote.thread;
  const tet = isTetContactThreadIn(hidden, environmentId, threadId);
  const space = spaceOf(environmentId, threadId);
  // `isPrivate` leaves out Tet's own threads, so an unknown Space of theirs counts as private.
  const masked = isPrivate(environmentId, threadId) || (tet && !space);
  return {
    page: masked ? null : named,
    thread: masked ? "private" : tet ? "tet" : "listed",
    reachable: reading === "live",
  } as const;
}

export function draftDestination<T extends { environmentId: string }>(
  hosts: readonly T[],
  state: (id: string) => ReadingState,
  target: string | undefined,
  lastComputer?: string,
) {
  const connected = hosts.filter((host) => state(host.environmentId) === "live");
  return {
    id:
      target ??
      connected.find((item) => item.environmentId === lastComputer)?.environmentId ??
      connected[0]?.environmentId ??
      hosts[0]?.environmentId,
    choices: connected,
  };
}

export function liveSearchHosts<Id extends string>(
  ids: readonly Id[],
  state: (id: string) => ReadingState,
) {
  return ids.filter((id) => state(id) === "live");
}

/** One line for each computer that is away, or one for the phone when it reaches none. */
export function timelineOfflineNotice(
  hosts: readonly { environmentId: string; environmentLabel: string; displayUrl: string }[],
  state: (id: string) => ReadingState,
  /** Whether this device is online, so a missing computer is the one that is away. */
  connected: boolean,
  verifiedAt: (id: string) => number | null | undefined,
  now: number,
  resolve: MessageResolver = mSource,
) {
  const offline = hosts.filter((host) => state(host.environmentId) !== "live");
  if (!offline.length) return null;
  const age = (verified: number) => relativeTime(new Date(verified).toISOString(), now, resolve);
  if (!connected) {
    const latest = Math.max(...offline.map((host) => verifiedAt(host.environmentId) ?? 0));
    return latest
      ? resolve(msg`You’re offline · saved ${{ time: age(latest) }} ago`)
      : resolve(msg("You’re offline"));
  }
  return offline
    .map((host) => {
      const label = host.environmentLabel;
      const computer = !label
        ? host.displayUrl || host.environmentId
        : host.displayUrl &&
            hosts.some((other) => other !== host && other.environmentLabel === label)
          ? `${label} (${host.displayUrl})`
          : label;
      const verified = verifiedAt(host.environmentId);
      return verified
        ? resolve(msg`${{ computer }} is asleep · saved ${{ time: age(verified) }} ago`)
        : resolve(msg`${{ computer }} is asleep`);
    })
    .join("\n");
}

/** Whether a thread is at work, here or on another computer. */
export const isWorking = (
  thread: EnvironmentThreadShell,
  // The row names a lost connection on its own, so it must not hide the thread's state.
  status = resolveThreadListRowStatus({ ...thread, connectionPhase: "connected" }),
) => thread.remoteWorking === true || threadRuntimeIsActive(thread.runtime) || status === "waiting";

type TimelineThread = EnvironmentThreadShell & { readonly pendingSend?: boolean };

/**
 * The order of a row's status line, where large text cuts off the end. A thread that waits for the
 * person says so first, and otherwise a pull request that needs attention does.
 */
export function rowLineOrder(waits: boolean, hasDetail: boolean) {
  if (waits) return ["status", "pullRequest", "line"] as const;
  return hasDetail
    ? (["pullRequest", "status", "line"] as const)
    : (["pullRequest", "line", "status"] as const);
}

/** What a thread's row says, in the list and in search. */
export function timelineRow(
  thread: TimelineThread,
  state: (id: string) => ReadingState,
  isPrivate: (environmentId: string, threadId: string) => boolean = () => false,
) {
  // The row names a lost connection on its own, so it must not hide the thread's state.
  const status = resolveThreadListRowStatus({ ...thread, connectionPhase: "connected" });
  const activity = resolveThreadActivityTimestamp(thread) ?? thread.updatedAt;
  // An agent that has worked for an hour may have written a minute ago.
  const message = thread.source.latestVisibleMessage?.updatedAt;
  const written = message ? DateTime.formatIso(message) : activity;
  const date = Date.parse(written) > Date.parse(activity) ? written : activity;
  const pending = thread.pendingSend === true;
  const live = state(thread.environmentId) === "live";
  const questions = !pending && resolveThreadRequest(thread) !== null;
  // Nobody can tell whether an unreachable computer still works on it.
  const running = !pending && live && isWorking(thread, status);
  const fresh =
    !pending &&
    !questions &&
    !running &&
    (hasUnseenCompletion(thread) || hasUnseenRunFailure(thread));
  const value = pending
    ? "pending"
    : questions
      ? "questions"
      : running
        ? "running"
        : status === "failed" || status === "limited"
          ? status
          : fresh
            ? "unread"
            : null;
  return {
    thread,
    date,
    time: Date.parse(date),
    value,
    questions,
    running,
    new: fresh,
    offline: !pending && !live,
    masked: isPrivate(thread.environmentId, thread.id),
  } as const;
}
export type TimelineRow = ReturnType<typeof timelineRow>;

/** The Space a found passage belongs to, or undefined when nobody can name it. */
export function passageSpace(
  catalog: Pick<TetCatalog, "spaces" | "files" | "history"> | null,
  ref: TetThreadRef & { readonly source: string; readonly fileRef?: unknown },
  spaceOf: (environmentId: string, threadId: string) => TetSpace | undefined,
) {
  const { source, environmentId, threadId } = ref;
  if (source === "seszat") return spaceOf(environmentId, threadId);
  if (source === "tet") return catalog?.spaces.find(({ id }) => id === "personal");
  if (source === "library") {
    const parsedRef = readFileRef(ref.fileRef);
    const row = catalog?.files?.find((entry) => {
      const entryRef = readFileRef(entry.fileRef);
      return entry.id === threadId || (entryRef !== undefined && entryRef.itemId === threadId);
    });
    if (!row || (parsedRef && parsedRef.spaceId !== row.spaceId)) return undefined;
    return catalog?.spaces.find(({ id }) => id === row.spaceId);
  }
  const row = catalog?.history?.find(
    ({ ref: at }) =>
      at.source === source && at.environmentId === environmentId && at.threadId === threadId,
  );
  return row && catalog?.spaces.find(({ id }) => id === row.spaceId);
}

type RowDraft = Pick<ComposerDraft, "text" | "attachments" | "project" | "spaceId">;

/** Unsent new threads for the list, or for a search in `spaceIds`, by the rules for thread rows. */
export function draftRows<T extends RowDraft>(
  drafts: Readonly<Record<string, T>>,
  query: string,
  spaceIds: readonly string[],
  findSpace: (id: string) => object | undefined,
  owningSpaceOf: (id: string) => string,
) {
  return Object.entries(drafts).flatMap(([key, draft]) => {
    if (draft.project?.projectId !== null && !isProjectlessDraftKey(key)) return [];
    if (!draft.text.trim() && !draft.attachments.length) return [];
    const { spaceId = "personal" } = draft;
    if (spaceIds.length && !spaceIds.includes(owningSpaceOf(spaceId))) return [];
    const masked = spaceId !== "personal" && !findSpace(spaceId);
    // A match would tell what a hidden text says.
    if (query && (masked || !draft.text.toLocaleLowerCase().includes(query.toLocaleLowerCase())))
      return [];
    return [{ key, draft, masked }];
  });
}

/** Every thread, newest first, and what else waits for the person. */
export function timeline(
  threads: readonly TimelineThread[],
  state: (id: string) => ReadingState,
  isPrivate?: (environmentId: string, threadId: string) => boolean,
  tetItems: readonly TetWaitingItem[] = [],
) {
  const rows = threads
    .filter((thread) => !thread.archivedAt)
    .map((thread) => timelineRow(thread, state, isPrivate));
  const asking = rows.filter((row) => row.questions);
  // A helper the person added to Threads asks from its own row.
  const waiting = tetItems.filter(
    (item) =>
      item.kind !== "helper" ||
      !asking.some(
        ({ thread }) =>
          thread.environmentId === item.thread?.environmentId && thread.id === item.thread.threadId,
      ),
  );
  return {
    waiting,
    rows: rows.sort((a, b) => b.time - a.time),
  };
}

type LocationAttachment = {
  readonly role: string;
  readonly managedReference?: { readonly expired?: boolean };
};

export function proWorkspace<
  T extends { location: { id: string; cwd: string }; attachment: LocationAttachment },
>(attached: readonly T[], selected: string | null, defaultCwd: string | null) {
  // The host has already removed the files of an expired reference.
  const attachments = attached.filter((item) => !item.attachment.managedReference?.expired);
  const active =
    attachments.find((item) => item.location.id === selected) ??
    attachments.find((item) => item.attachment.role === "working") ??
    attachments[0];
  return {
    active,
    cwd: active?.location.cwd ?? defaultCwd,
    allowDefaultActions:
      !active || (active.location.cwd === defaultCwd && active.attachment.role === "working"),
  };
}

export function preferredPrepareSource<
  T extends {
    readonly attachment: LocationAttachment;
    readonly location: {
      readonly id: string;
      readonly gitDirectory: string | null;
      readonly gitCommonDirectoryIdentity: string | null;
    };
    readonly repository: { readonly canonicalKey: string } | null;
  },
>(expired: T, active: readonly T[]): T["location"]["id"] {
  const reference = active.find(
    (item) =>
      item.attachment.role === "reference" &&
      !item.attachment.managedReference?.expired &&
      item.location.gitDirectory !== null &&
      (item.location.id === expired.location.id ||
        (item.location.gitCommonDirectoryIdentity !== null &&
          item.location.gitCommonDirectoryIdentity ===
            expired.location.gitCommonDirectoryIdentity) ||
        (item.repository?.canonicalKey !== undefined &&
          expired.repository?.canonicalKey !== undefined &&
          item.repository.canonicalKey.toLowerCase() ===
            expired.repository.canonicalKey.toLowerCase())),
  );
  return reference?.location.id ?? expired.location.id;
}

export const feedVisibility = (pro: boolean) => (pro ? "showAll" : "zen");

type Reservation = {
  readonly handoffId: string;
  readonly environmentId: string;
  readonly threadId: string;
};

const isMove = (handoff: EnvironmentThreadShell["handoff"] | undefined, reservation: Reservation) =>
  handoff?.handoffId === reservation.handoffId &&
  handoff.environmentId === reservation.environmentId;

/** How a reserved move ended, read from the thread it leaves. Undefined while that is open. */
export function handoffArrived(
  handoff: EnvironmentThreadShell["handoff"] | undefined,
  reservation: Reservation,
): boolean | undefined {
  if (!handoff || !isMove(handoff, reservation)) return undefined;
  if (handoff.state === "departed") return handoff.threadId === reservation.threadId;
  return handoff.state === "failed" ? false : undefined;
}

/**
 * How a reservation ends when its thread no longer shows the move. A waiting move that went away
 * was cancelled. An expired one is answered by the target, which knows whether the thread exists;
 * `targetHasThread` is undefined while that computer cannot say. Undefined leaves it for later.
 */
export function handoffAbandoned(
  /** The source thread as its connected computer lists it, or undefined. */
  source: { readonly handoff?: EnvironmentThreadShell["handoff"] | undefined } | undefined,
  reservation: Reservation & { readonly expires: number },
  wasPending: boolean,
  now: number,
  targetHasThread: () => boolean | undefined,
): boolean | undefined {
  if (!source || isMove(source.handoff, reservation)) return undefined;
  if (wasPending) return false;
  return now < reservation.expires ? undefined : targetHasThread();
}

/** What keeps a thread from moving with its Space, or null. */
export function handoffBlock(
  spaceId: string | null,
  hostReserves: boolean,
  isTetConversation: boolean,
  /** Its Space is that of the thread it came from. The home cannot reserve a place for it alone. */
  followsThread: boolean,
) {
  if (isTetConversation) return "tet-conversation" as const;
  if (spaceId === null) return "tet-offline" as const;
  if (followsThread && spaceId !== "personal") return "follows-thread" as const;
  return spaceId === "personal" || hostReserves ? null : ("host-update" as const);
}
