import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { mSource, msg } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";
import { verificationKey, type OfflineWindowSnapshot } from "./offlineWindow";
import { isTetContactThreadIn, type TetThreadRef, type TetWaitingItem } from "./tetClient";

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
  if (sessionOnline && grantOnline === undefined) return "expired";
  return readingState(window, sessionOnline, environmentId, confirmed && grantOnline === true);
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

export function draftDestination<T extends { environmentId: string }>(
  hosts: readonly T[],
  state: (id: string) => ReadingState,
  target: string | undefined,
  pro: boolean,
) {
  const connected = hosts.filter((host) => state(host.environmentId) === "live");
  return {
    id: target ?? connected[0]?.environmentId ?? hosts[0]?.environmentId,
    choices: pro ? connected : [],
  };
}

export function liveSearchHosts<Id extends string>(
  ids: readonly Id[],
  state: (id: string) => ReadingState,
) {
  return ids.filter((id) => state(id) === "live");
}

export function timelineOfflineNotice(
  hosts: readonly { environmentId: string; environmentLabel: string; displayUrl: string }[],
  state: (id: string) => ReadingState,
  resolve: MessageResolver = mSource,
) {
  const offline = hosts.filter((host) => state(host.environmentId) !== "live");
  if (!offline.length) return null;
  if (offline.length === hosts.length)
    return resolve(msg("All computers are offline. Reconnect to refresh cached threads."));
  const computers = offline
    .map((host) => {
      const label = host.environmentLabel;
      if (!label) return host.displayUrl || host.environmentId;
      return host.displayUrl &&
        hosts.some((other) => other !== host && other.environmentLabel === label)
        ? `${label} (${host.displayUrl})`
        : label;
    })
    .join(", ");
  return resolve(msg`Offline · ${{ computers }}\nReconnect to refresh cached threads.`);
}

export type TimelineFilter = "all" | "questions" | "running";
export function timeline(
  threads: readonly (EnvironmentThreadShell & { readonly pendingSend?: boolean })[],
  filter: TimelineFilter,
  query: string,
  state: (id: string) => ReadingState,
  isPrivate: (environmentId: string, threadId: string) => boolean = () => false,
  tetItems: readonly TetWaitingItem[] = [],
) {
  const search = query.trim().toLocaleLowerCase();
  const rows = threads
    .filter(
      (thread) =>
        !thread.archivedAt &&
        (!search ||
          (thread.title.toLocaleLowerCase().includes(search) &&
            !isPrivate(thread.environmentId, thread.id))),
    )
    .map((thread) => {
      const status = resolveThreadListStatus(thread);
      const date = resolveThreadActivityTimestamp(thread) ?? thread.updatedAt;
      const live = state(thread.environmentId) === "live";
      const questions =
        live &&
        (status === "input" ||
          status === "approval" ||
          status === "action" ||
          status === "request");
      const running =
        !thread.pendingSend &&
        live &&
        (thread.remoteWorking || threadRuntimeIsActive(thread.runtime) || status === "waiting");
      const value = thread.pendingSend
        ? "pending"
        : !live
          ? "offline"
          : questions
            ? "questions"
            : running
              ? "running"
              : status === "failed" || status === "limited"
                ? "failed"
                : hasUnseenCompletion(thread)
                  ? "unread"
                  : null;
      const masked = isPrivate(thread.environmentId, thread.id);
      return { thread, date, time: Date.parse(date), value, questions, running, masked } as const;
    });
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
    questions: asking.length + waiting.length,
    running: rows.filter((row) => row.running).length,
    rows: rows.filter((row) => filter === "all" || row[filter]).sort((a, b) => b.time - a.time),
  };
}

export function proWorkspace<
  T extends { location: { id: string; cwd: string }; attachment: { role: string } },
>(attachments: readonly T[], selected: string | null, defaultCwd: string | null) {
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
) {
  if (isTetConversation) return "tet-conversation" as const;
  if (spaceId === null) return "tet-offline" as const;
  return spaceId === "personal" || hostReserves ? null : ("host-update" as const);
}
