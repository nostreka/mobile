import type { ComputerManagement } from "./computerManagement";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { environmentPresentations } from "../state/presentation";
import { useSavedRemoteConnection } from "../state/use-remote-environment-registry";
import { nostrekaConnectSession } from "./connectSession";
import { lastTetHostAtom, tetDictationHosts } from "./dictation";
import { isNostrekaRemoteUrl } from "./hostRouter";

const subscribe = (notify: () => void) => nostrekaConnectSession.subscribe(notify);
const snapshot = () => nostrekaConnectSession.getSnapshot();

export function useConnectSession() {
  return useSyncExternalStore(subscribe, snapshot);
}

const canBlockWithoutConnect = () => nostrekaConnectSession.canBlockWithoutConnect();

export function useCanBlockWithoutConnect() {
  return useSyncExternalStore(subscribe, canBlockWithoutConnect);
}

/** Whether the route in use goes through Connect rather than straight to the computer. */
export function useIsConnectHost(environmentId: EnvironmentId): boolean {
  const connection = useSavedRemoteConnection(environmentId);
  return connection !== null && isNostrekaRemoteUrl(connection.httpBaseUrl);
}

const noPresentation = Atom.make(null);

/** The Connect host that transcribes for this environment, or null when it doesn't offer it here. */
export function useDictationHost(environmentId: EnvironmentId | null) {
  const { authorizedHosts } = useConnectSession();
  const environment = useAtomValue(
    environmentId === null
      ? noPresentation
      : environmentPresentations.presentationAtom(environmentId),
  );
  if (environment?.serverConfig?.environment.capabilities.dictationChoice !== true) return null;
  const host = authorizedHosts.find((row) => row.environmentId === environmentId);
  return host?.dictation === true ? host : null;
}

export interface ThreadResourceAccess {
  readonly isConnectHost: boolean;
  readonly online: boolean;
  readonly threadRead: boolean;
  readonly canList: boolean;
  readonly canSearch: boolean;
  readonly httpBaseUrl: string | null;
}

export function useThreadResourceAccess(environmentId: EnvironmentId | null): ThreadResourceAccess {
  const { authorizedHosts } = useConnectSession();
  const presentation = useAtomValue(
    environmentId === null
      ? noPresentation
      : environmentPresentations.presentationAtom(environmentId),
  );
  const host =
    environmentId === null
      ? null
      : (authorizedHosts.find((row) => row.environmentId === environmentId) ?? null);
  const capabilities = presentation?.serverConfig?.environment.capabilities;
  return {
    isConnectHost: host !== null,
    online: host?.online === true,
    threadRead: host?.threadRead === true,
    canList: capabilities?.threadFileList === true,
    canSearch: capabilities?.threadFileSearch === true,
    httpBaseUrl: host?.httpBaseUrl ?? null,
  };
}

const setUpAtom = Atom.make((get) =>
  // A string, so the message box renders again only when the list changes.
  [...get(environmentPresentations.presentationsAtom)]
    .filter(
      ([, { serverConfig }]) =>
        serverConfig?.environment.capabilities.dictationChoice === true &&
        serverConfig.settings.dictationEngine != null,
    )
    .map(([id]) => id)
    .join(" "),
);

/** The person's own computers that can transcribe what they say to Tet, best first. */
export function useTetDictationHosts(home: string | null) {
  const { authorizedHosts } = useConnectSession();
  const setUp = useAtomValue(setUpAtom);
  const last = useAtomValue(lastTetHostAtom);
  return tetDictationHosts(authorizedHosts, setUp.split(" "), home, last);
}

export function useComputerRead<T>(
  panel: ComputerManagement | undefined,
  load: (signal: AbortSignal, publish: (data: T) => void) => Promise<T>,
  key = "",
) {
  const [revision, reload] = useState(0);
  const [result, set] = useState<{
    panel: ComputerManagement;
    key: string;
    revision: number;
    data?: T;
    failed?: boolean;
  }>();
  const read = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the selected computer and discard responses from previous requests
  useEffect(() => {
    if (!panel) return;
    const controller = new AbortController();
    const publish = (data: T) => {
      if (!controller.signal.aborted) set({ panel, key, revision, data });
    };
    void read(controller.signal, publish).then(publish, () => {
      if (!controller.signal.aborted) set({ panel, key, revision, failed: true });
    });
    return () => {
      controller.abort();
    };
  }, [panel, key, revision]);
  const current = result?.panel === panel && result?.key === key ? result : undefined;
  return {
    refreshing: current?.revision !== revision,
    data: current?.data,
    failed: current?.failed,
    reload: () => reload((v) => v + 1),
  };
}
