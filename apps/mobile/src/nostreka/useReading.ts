import { useSyncExternalStore } from "react";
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
import { useWorkspaceEnvironments } from "../state/workspace";
import { useNowMinuteMs } from "../lib/clock";
import { relativeTime } from "../lib/time";
import { nostrekaOfflineWindow } from "./offlineWindow";
import { hostReadingState, threadAccess, visibleHostThreads } from "./shell";
import { nostrekaTetClient } from "./tetClient";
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

export function useReading() {
  const window = useOfflineWindow();
  const session = useConnectSession();
  const hosts = useWorkspaceEnvironments();
  const online = session.phase === "connected";
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const grants = new Map(session.authorizedHosts.map((host) => [host.environmentId, host.online]));
  const states = new Map(
    hosts.map((host) => {
      const id = host.environmentId;
      const target = catalog.entries.get(id)?.target;
      const connectionId = target && "connectionId" in target ? target.connectionId : undefined;
      return [
        String(id),
        hostReadingState(
          window,
          online,
          id,
          connectionId,
          host.isEnabled && host.connectionState === "connected",
          grants.get(id),
        ),
      ];
    }),
  );
  const state = (id: string) =>
    states.get(id) ?? hostReadingState(window, online, id, undefined, false, undefined);
  return { window, hosts, state, online };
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
  const contacts = useContactThreads();
  return (threads: Parameters<typeof visibleHostThreads>[0]) =>
    visibleHostThreads(threads, contacts, state);
}

export function useCacheLabel(verified: number | null | undefined) {
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs(verified != null);
  return verified == null
    ? gt`Offline`
    : gt`Offline · saved ${{ time: relativeTime(new Date(verified).toISOString(), now, m) }}`;
}
