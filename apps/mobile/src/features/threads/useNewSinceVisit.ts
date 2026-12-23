import { useAtomValue } from "@effect/atom-react";
import {
  absenceBefore,
  NO_INCOMING_MESSAGES,
  newMessagesSince,
  onFirstKnown,
  type ThreadAbsence,
} from "@t3tools/client-runtime/state/new-messages";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";

const NO_THREAD = Atom.make(NO_INCOMING_MESSAGES);
// Each return to the app starts one; only the last with something new matters.
const MAX_RETURNS = 20;

/** What arrived while the person was away. It holds for the visit, also after a look elsewhere. */
export function useNewSinceVisit(
  ref: ScopedThreadRef | null,
  hasMoreHistory: boolean,
  isStarting: boolean,
) {
  const [openedAt] = useState(() => Date.now());
  // Undefined until the thread is known, which on a cold start is after this screen opens. The
  // visit tracker needs the same thread before it can record anything.
  const [opening, setOpening] = useState<ThreadAbsence | null | undefined>(() => {
    // The person watches a thread they are starting; clocks that differ must not say otherwise.
    if (isStarting) return null;
    const thread = ref && appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
    return thread ? absenceBefore(openedAt, thread) : undefined;
  });
  const [returns, setReturns] = useState<ReadonlyArray<ThreadAbsence>>([]);
  const environmentId = ref?.environmentId;
  const threadId = ref?.threadId;
  const isOpeningKnown = opening !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the host's first answer, before the visit it is about to record moves the time
  useEffect(() => {
    if (isOpeningKnown || environmentId === undefined || threadId === undefined) return;
    return onFirstKnown(
      appAtomRegistry,
      environmentThreadShells.threadShellAtom({ environmentId, threadId }),
      (thread) => setOpening(absenceBefore(openedAt, thread)),
    );
  }, [environmentId, isOpeningKnown, openedAt, threadId]);
  const incoming = useAtomValue(
    ref === null ? NO_THREAD : environmentThreadDetails.incomingMessagesAtom(ref),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState, since leaving the app is leaving the thread
  useEffect(() => {
    let leftAt: number | null = null;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") leftAt = Date.now();
      if (state !== "active" || leftAt === null) return;
      const absence = { since: leftAt, until: Date.now() };
      leftAt = null;
      setReturns((current) => [...current.slice(1 - MAX_RETURNS), absence]);
    });
    return () => subscription.remove();
  }, []);
  const absences = opening ? [opening, ...returns] : returns;
  for (let index = absences.length - 1; index >= 0; index--) {
    const news = newMessagesSince(incoming, absences[index]!, hasMoreHistory);
    if (news) return news;
  }
  return null;
}
