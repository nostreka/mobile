import type { RemoteBrowserDescriptor } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { uuidv4 } from "../lib/uuid";
import { nostrekaBrowserTabs } from "./browserTabs";
import type { InvitedThread } from "./connect/browser-page.mjs";
import { nostrekaConnectSession } from "./connectSession";

/** The thread as Browser knows it, or null if its computer is not in the person's Fleet. */
export function invitedThread(environment: string, thread: string): InvitedThread | null {
  const { authorizedHosts } = nostrekaConnectSession.getSnapshot();
  const host = authorizedHosts.find(({ environmentId }) => environmentId === environment);
  return host ? { peer: host.hostId, environment, thread } : null;
}

interface DraftPage {
  readonly remote: RemoteBrowserDescriptor;
  readonly site: string;
}

// Browser needs a thread's ID, which a draft gets only once it is sent.
const drafts = new Map<string, DraftPage>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Remembers the page to show to the thread that this draft becomes, or forgets it. */
export function setDraftPage(draftKey: string, page: DraftPage | null) {
  if (page) drafts.set(draftKey, page);
  else drafts.delete(draftKey);
  for (const listener of listeners) listener();
}

export const useDraftPage = (draftKey: string) =>
  useSyncExternalStore(subscribe, () => drafts.get(draftKey) ?? null);

/** Invites the thread that a draft becomes. False if it can't see the page, which is then forgotten. */
export async function inviteDraftThread(draftKey: string, environment: string, thread: string) {
  const page = drafts.get(draftKey);
  if (!page) return true;
  try {
    const target = invitedThread(environment, thread);
    const row = target && (await nostrekaBrowserTabs.locate(page.remote, page.remote.tab));
    if (!row) return false;
    await nostrekaBrowserTabs.invite(row, target, uuidv4());
    return true;
  } catch {
    return false;
  } finally {
    setDraftPage(draftKey, null);
  }
}
