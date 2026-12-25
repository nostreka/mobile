import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { useEffect, useSyncExternalStore } from "react";

export interface ThreadUndoClaim {
  readonly isCurrent: () => boolean;
  readonly finish: () => void;
}

type UndoNotice = (
  | { readonly action: "Settled" | "Snoozed" | "Unpinned" | "Archived" }
  | { readonly action: "Moved"; readonly message: string; readonly description?: string }
) & {
  readonly count?: number;
  readonly sequence?: number;
  readonly claim: ThreadUndoClaim;
  readonly undo: () => Promise<void>;
};

let notice: UndoNotice | null = null;
let latestPublishedSequence = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function readThreadUndoNotice() {
  return notice;
}

export function dismissThreadUndoNotice() {
  const previous = notice;
  notice = null;
  clearTimeout(expiry);
  previous?.claim.finish();
  notify();
}

ThreadUndo.subscribe(() => {
  if (notice !== null && !notice.claim.isCurrent()) dismissThreadUndoNotice();
});

export function showThreadUndoNotice(options: UndoNotice) {
  const sequence = options.sequence ?? ThreadUndo.nextSequence();
  if (!options.claim.isCurrent() || sequence < latestPublishedSequence) {
    options.claim.finish();
    return;
  }
  latestPublishedSequence = sequence;
  dismissThreadUndoNotice();
  notice = {
    ...options,
    sequence,
    undo: async () => {
      if (notice?.claim !== options.claim || !options.claim.isCurrent()) return;
      dismissThreadUndoNotice();
      await options.undo();
    },
  };
  notify();
  // A move says more to read, and what it opened up matters more than a hidden row.
  expiry = setTimeout(dismissThreadUndoNotice, options.action === "Moved" ? 10_000 : 5_000);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useThreadUndoNotice() {
  return useSyncExternalStore(subscribe, readThreadUndoNotice);
}

let visibleLists = 0;

function registerVisibleList() {
  visibleLists++;
  notify();
  return () => {
    visibleLists--;
    notify();
  };
}

/** Called by a thread list that shows the notice, so a conversation beside it does not repeat it. */
export function useListsThreadUndoNotice(visible: boolean) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this list with the notice store while it is on screen
  useEffect(() => (visible ? registerVisibleList() : undefined), [visible]);
}

export function useThreadUndoNoticeListed() {
  return useSyncExternalStore(subscribe, () => visibleLists > 0);
}
