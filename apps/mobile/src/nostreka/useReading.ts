import { useSyncExternalStore } from "react";
import { useGT, useMessages } from "gt-react-native";
import { useWorkspaceEnvironments } from "../state/workspace";
import { useNowMinuteMs } from "../lib/clock";
import { relativeTime } from "../lib/time";
import { nostrekaOfflineWindow } from "./offlineWindow";
import { readingState, visibleHostThreads } from "./shell";
import { nostrekaTetClient } from "./tetClient";
import { useConnectSession } from "./useConnectSession";

export function useOfflineWindow() {
  return useSyncExternalStore(nostrekaOfflineWindow.subscribe, nostrekaOfflineWindow.getSnapshot);
}

const contacts = () => nostrekaTetClient.getSnapshot().contactThreads;
export function useContactThreads() {
  return useSyncExternalStore(nostrekaTetClient.subscribe, contacts);
}

export function useReading() {
  const window = useOfflineWindow();
  const session = useConnectSession();
  const hosts = useWorkspaceEnvironments();
  const online = session.phase === "connected";
  const connected = new Set(
    hosts
      .filter(
        (host) =>
          host.connectionState === "connected" &&
          session.authorizedHosts.some(
            (item) => item.environmentId === host.environmentId && item.online,
          ),
      )
      .map((host) => String(host.environmentId)),
  );
  const state = (id: string) => readingState(window, online, id, connected.has(id));
  return { window, hosts, state, online };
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
