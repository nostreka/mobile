import { displaySpaceName } from "../i18n/spaceName";
import { useSyncExternalStore } from "react";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { environmentCatalog } from "../connection/catalog";
import { useEnvironmentScope } from "../state/session";
import { unconfirmedEnvironmentAtom } from "../state/threads";
import { appAtomRegistry } from "../state/atom-registry";
import { useWorkspaceEnvironments, workspaceConnections } from "../state/workspace";
import { useNowMinuteMs } from "../lib/clock";
import { relativeTime } from "../lib/time";
import { nostrekaOfflineWindow, verificationKey, confirmedHost } from "./offlineWindow";
import { hostReadingState, threadAccess, visibleHostThreads } from "./shell";
import { isSpace, nostrekaTetClient, owningSpaceId, type TetThreadRef } from "./tetClient";
import { nostrekaConnectSession } from "./connectSession";
import { useConnectSession } from "./useConnectSession";

export function useOfflineWindow() {
  return useSyncExternalStore(nostrekaOfflineWindow.subscribe, nostrekaOfflineWindow.getSnapshot);
}

const contacts = () => {
  const snapshot = nostrekaTetClient.getSnapshot();
  return snapshot.contactThreadsReady ? snapshot.contactThreads : null;
};
export function useContactThreads() {
  return useSyncExternalStore(nostrekaTetClient.subscribe, contacts);
}

let hidden: {
  readonly contacts: readonly TetThreadRef[];
  readonly helpers: readonly TetThreadRef[];
  readonly all: readonly TetThreadRef[];
} | null = null;
const hiddenThreads = () => {
  const {
    contactThreads: contacts,
    helperThreads: helpers,
    contactThreadsReady,
    placementReady,
    grant,
  } = nostrekaTetClient.getSnapshot();
  if (!contactThreadsReady || (grant === "online" && !placementReady)) return null;
  if (hidden?.contacts !== contacts || hidden.helpers !== helpers)
    hidden = { contacts, helpers, all: [...contacts, ...helpers] };
  return hidden.all;
};
/** Tet's own conversation and its private helpers, which thread lists leave out. */
export function useHiddenTetThreads() {
  return useSyncExternalStore(nostrekaTetClient.subscribe, hiddenThreads);
}

const placementKey = (environmentId: string, threadId: string) =>
  JSON.stringify([environmentId, threadId]);

/** Where each thread belongs, by the home's catalog. A thread without a record is Personal. */
export function useThreadSpaces() {
  const {
    threadSpaces,
    catalog: tetCatalog,
    privateThreads,
    isolatedThreads,
  } = useSyncExternalStore(nostrekaTetClient.subscribe, nostrekaTetClient.getSnapshot);
  const gt = useGT();
  const all =
    threadSpaces?.spaces.map((space) =>
      space.id === "personal" ? { ...space, name: displaySpaceName(space, gt) ?? space.id } : space,
    ) ?? [];
  const spaces = all.filter((space) => isSpace(space) && !space.archived);
  const archivedSpaces = all.filter((space) => isSpace(space) && space.archived);
  const projects = all.filter((space) => !isSpace(space) && !space.archived);
  const byId = new Map(all.map((space) => [space.id, space]));
  const placement = new Map(
    threadSpaces?.assignments.map(({ ref, spaceId }) => [
      placementKey(ref.environmentId, ref.threadId),
      spaceId,
    ]),
  );
  const projectPlacement = new Map(
    threadSpaces?.assignments.flatMap(({ ref, projectId }) =>
      projectId ? [[placementKey(ref.environmentId, ref.threadId), projectId] as const] : [],
    ),
  );
  const masked = new Set(
    (threadSpaces ? privateThreads : [...privateThreads, ...isolatedThreads]).map((ref) =>
      placementKey(ref.environmentId, ref.threadId),
    ),
  );
  return {
    /** Every Space and project, in the order of the home's catalog. */
    catalog: all,
    /** For everyday lists and suggestions. */
    spaces,
    /** For lists that offer these apart, by name. */
    archivedSpaces,
    projects,
    /** The home calls every project of an archived Space archived, so there they all count. */
    projectsOf: (spaceId: string) =>
      (byId.get(spaceId)?.archived ? all : projects).filter(
        (project) => project.parentId === spaceId,
      ),
    findSpace: (id: string) => byId.get(id),
    owningSpaceOf: (id: string) => {
      const entry = byId.get(id);
      return entry ? owningSpaceId(entry) : id;
    },
    /** Whether the home named this very thread, rather than leaving it to Personal. */
    isPlaced: (environmentId: string, threadId: string) =>
      placement.has(placementKey(environmentId, threadId)),
    /** Undefined while the home has yet to say where a thread went. */
    spaceOf: (environmentId: string, threadId: string) => {
      const key = placementKey(environmentId, threadId);
      return masked.has(key) ? undefined : byId.get(placement.get(key) ?? "personal");
    },
    /** The optional project assigned to this thread inside its current Space. */
    projectOf: (environmentId: string, threadId: string) => {
      const key = placementKey(environmentId, threadId);
      if (masked.has(key)) return undefined;
      const spaceId = placement.get(key) ?? "personal";
      const projectId = projectPlacement.get(key);
      if (!projectId) return undefined;
      const project = byId.get(projectId);
      return project && project.parentId === spaceId ? project : undefined;
    },
    projectsVersion: tetCatalog?.projectsVersion,
    // A thread whose Space nobody can name now keeps its title to itself.
    isPrivate: (environmentId: string, threadId: string) => {
      const key = placementKey(environmentId, threadId);
      return masked.has(key);
    },
  };
}

/** The computers whose grant is online, or all of them while Connect is. A string compares by value. */
const reachedHosts = Atom.make((get) => {
  const reached = () => {
    const { phase, authorizedHosts } = nostrekaConnectSession.getSnapshot();
    if (phase === "connected") return "all";
    return JSON.stringify(
      authorizedHosts.flatMap((host) => (host.online ? [host.environmentId] : [])),
    );
  };
  get.addFinalizer(nostrekaConnectSession.subscribe(() => get.setSelf(reached())));
  return reached();
});

const hostConnections = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  const reachedNow = get(reachedHosts);
  const online =
    reachedNow === "all" ? null : new Set(JSON.parse(reachedNow) as ReadonlyArray<string>);
  return get(workspaceConnections.environmentsAtom).map((host) => {
    const id = host.environmentId;
    const target = catalog.entries.get(id)?.target;
    const connectionId = target && "connectionId" in target ? target.connectionId : undefined;
    const key = verificationKey(id, connectionId);
    // A computer's own connection can wait, still open, while Connect is out of reach.
    const reached = key !== id || online === null || online.has(id);
    const confirmed = confirmedHost(
      reached && host.isEnabled && host.connectionState === "connected",
      get(unconfirmedEnvironmentAtom(id)),
    );
    return { id, connectionId, confirmed, key };
  });
});

/** Most lost connections return within seconds, so screens keep their look for this long. */
export const OFFLINE_SHOW_DELAY_MS = 10_000;

/** When each unreachable host was lost, and those lost long enough ago to say so. */
const lostHosts = Atom.make((get) => {
  type Lost = {
    readonly since: ReadonlyMap<string, number>;
    readonly shown: ReadonlySet<string>;
  };
  const before = Option.getOrUndefined(get.self<Lost>())?.since;
  const now = Date.now();
  const since = new Map(
    get(hostConnections).flatMap(({ id, confirmed }) =>
      confirmed ? [] : [[String(id), before?.get(id) ?? now] as const],
    ),
  );
  const shown = new Set<string>();
  let next = Number.POSITIVE_INFINITY;
  for (const [id, at] of since) {
    if (at + OFFLINE_SHOW_DELAY_MS <= now) shown.add(id);
    else next = Math.min(next, at + OFFLINE_SHOW_DELAY_MS);
  }
  if (Number.isFinite(next)) {
    const timer = setTimeout(() => get.refreshSelf(), next - now);
    get.addFinalizer(() => clearTimeout(timer));
  }
  return { since, shown } satisfies Lost;
}).pipe(Atom.keepAlive);

export function installHostVerifications() {
  appAtomRegistry.mount(lostHosts);
  return appAtomRegistry.subscribe(
    hostConnections,
    (hosts) => {
      nostrekaOfflineWindow.updateConfirmedHosts(
        new Set(hosts.filter((host) => host.confirmed).map((host) => host.key)),
      );
    },
    { immediate: true },
  );
}

export function useReading() {
  const window = useOfflineWindow();
  const session = useConnectSession();
  const hosts = useWorkspaceEnvironments();
  const online = session.phase === "connected";
  const connections = useAtomValue(hostConnections);
  const grants = new Map(session.authorizedHosts.map((host) => [host.environmentId, host.online]));
  const states = new Map(
    connections.map(({ id, connectionId, confirmed }) => {
      return [
        String(id),
        hostReadingState(window, online, id, connectionId, confirmed, grants.get(id)),
      ];
    }),
  );
  const state = (id: string) =>
    states.get(id) ?? hostReadingState(window, online, id, undefined, false, undefined);
  const verifiedAt = (id: string) =>
    window.environments.get(connections.find((host) => host.id === id)?.key ?? id)
      ?.lastVerifiedAtMs;
  const lost = useAtomValue(lostHosts).shown;
  /** The state to show. Actions follow `state`, which changes at once. */
  const shownState = (id: string) => {
    const current = state(id);
    const recent = states.has(id) && !lost.has(id);
    // A computer paired a moment ago has nothing saved yet, which reads as expired.
    const brief = current === "cached" || verifiedAt(id) === undefined;
    return recent && brief ? "live" : current;
  };
  return { window, hosts, state, shownState, verifiedAt };
}

const NO_HOST = Atom.make(true);
export function useThreadAccess(environmentId: EnvironmentId | undefined) {
  const { state } = useReading();
  const unconfirmed = useAtomValue(
    environmentId ? unconfirmedEnvironmentAtom(environmentId) : NO_HOST,
  );
  const read = useEnvironmentScope(environmentId ?? null, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(environmentId ?? null, AuthOrchestrationOperateScope);
  return threadAccess(environmentId ? state(environmentId) : "expired", unconfirmed, read, operate);
}

export function useThreadListFilter() {
  const { state } = useReading();
  const hidden = useHiddenTetThreads();
  const { isPrivate } = useThreadSpaces();
  return (threads: Parameters<typeof visibleHostThreads>[0], titled = false) => {
    const visible = visibleHostThreads(threads, hidden, state);
    return titled
      ? visible.filter((thread) => !isPrivate(thread.environmentId, thread.id))
      : visible;
  };
}

export function useCacheLabel(verified: number | null | undefined) {
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs(verified != null);
  return verified == null
    ? gt`Offline`
    : gt`Offline · saved ${{ time: relativeTime(new Date(verified).toISOString(), now, m) }}`;
}
