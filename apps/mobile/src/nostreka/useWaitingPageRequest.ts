import { useAtomValue } from "@effect/atom-react";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, RemoteBrowserDescriptor, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";

import { environmentThreadDetails } from "../state/threads";
import { returnedPages, waitingPage, type WaitingPage } from "./pageRequest";
import { canOpenWorkThread, nostrekaTetClient as tet } from "./tetClient";

const NOTHING = Atom.make<PendingThreadRequests | null>(null);

/** What Tet's home says about a tab, as text, so that the view renders only when that changes. */
function askedByTet(threadId: ThreadId, remote: RemoteBrowserDescriptor | undefined) {
  if (!remote) return "";
  const { page, matters } = tet.getSnapshot().contact;
  const found = waitingPage(
    remote,
    page?.ref?.threadId === threadId ? page.requests : null,
    matters.flatMap(({ request }) => (request?.kind === "question" ? [request] : [])),
  );
  return found ? JSON.stringify(found) : "";
}

/** The request that waits for a tab of the owner's Browser. A helper's own thread knows it best. */
export function useWaitingPageRequest(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  remote: RemoteBrowserDescriptor | undefined,
): WaitingPage | undefined {
  const readable = useSyncExternalStore(
    tet.subscribe,
    () => !!remote && canOpenWorkThread(tet.getSnapshot(), environmentId, threadId),
  );
  const pending = useAtomValue(
    readable ? environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }) : NOTHING,
  );
  useSyncExternalStore(returnedPages.subscribe, returnedPages.all);
  const byTet = useSyncExternalStore(tet.subscribe, () => askedByTet(threadId, remote));
  if (!pending) return byTet ? (JSON.parse(byTet) as WaitingPage) : undefined;
  return waitingPage(
    remote,
    pending.userInputs.map(({ requestId, page, questions }) => ({
      id: requestId,
      page,
      questions,
    })),
    [],
  );
}
