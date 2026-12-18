import { useSyncExternalStore } from "react";
import { nostrekaConnectSession } from "./connectSession";

const subscribe = (notify: () => void) => nostrekaConnectSession.subscribe(notify);
const snapshot = () => nostrekaConnectSession.getSnapshot();

export function useConnectSession() {
  return useSyncExternalStore(subscribe, snapshot);
}
