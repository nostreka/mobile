import { useAtomValue } from "@effect/atom-react";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, RemoteBrowserDescriptor, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";

import { environmentThreadDetails } from "../state/threads";
import { isSameTab, returnedPages } from "./pageRequest";
import { canOpenWorkThread, nostrekaTetClient as tet } from "./tetClient";

const NOTHING = Atom.make<PendingThreadRequests | null>(null);

/**
 * The request that waits for a tab of the owner's Browser, if any. Handing the tab back answers it,
 * also when the person came here from the list of tabs. Tet's home knows what its helpers ask.
 */
export function useWaitingPageRequest(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  remote: RemoteBrowserDescriptor | undefined,
) {
  const snapshot = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const pending = useAtomValue(
    remote && canOpenWorkThread(snapshot, environmentId, threadId)
      ? environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId })
      : NOTHING,
  );
  const { page, matters } = snapshot.contact;
  const asked = [
    ...(pending?.userInputs.map((request) => ({ id: request.requestId, page: request.page })) ??
      []),
    ...(page?.requests ?? []),
    ...matters.flatMap(({ request }) => (request?.kind === "question" ? [request] : [])),
  ];
  return asked.find(
    (request) => isSameTab(request.page?.remoteBrowser, remote) && !returnedPages.get(request.id),
  )?.id;
}
