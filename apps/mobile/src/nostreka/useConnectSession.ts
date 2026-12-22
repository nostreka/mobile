import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { useSavedRemoteConnection } from "../state/use-remote-environment-registry";
import { nostrekaConnectSession } from "./connectSession";
import { isNostrekaRemoteUrl } from "./hostRouter";

const subscribe = (notify: () => void) => nostrekaConnectSession.subscribe(notify);
const snapshot = () => nostrekaConnectSession.getSnapshot();

export function useConnectSession() {
  return useSyncExternalStore(subscribe, snapshot);
}

/** Whether the route in use goes through Connect rather than straight to the computer. */
export function useIsConnectHost(environmentId: EnvironmentId): boolean {
  const connection = useSavedRemoteConnection(environmentId);
  return connection !== null && isNostrekaRemoteUrl(connection.httpBaseUrl);
}
