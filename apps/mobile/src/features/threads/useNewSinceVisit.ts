import { useAtomValue } from "@effect/atom-react";
import {
  NO_INCOMING_MESSAGES,
  newMessagesSince,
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
const MAX_ABSENCES = 20;

/** Read before this opening marks the thread as visited. Hosts without visits give nothing. */
function absenceBeforeOpening(ref: ScopedThreadRef | null): ReadonlyArray<ThreadAbsence> {
  const shell = ref && appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  if (!shell || shell.lastVisitedAt === undefined) return [];
  const since = shell.lastVisitedAt === null ? 0 : Date.parse(shell.lastVisitedAt);
  return [{ since, until: Date.now() }];
}

/** What arrived while the person was away. It holds for the visit, also after a look elsewhere. */
export function useNewSinceVisit(ref: ScopedThreadRef | null, hasMoreHistory: boolean) {
  const [absences, setAbsences] = useState(() => absenceBeforeOpening(ref));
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
      setAbsences((current) => [...current.slice(1 - MAX_ABSENCES), absence]);
    });
    return () => subscription.remove();
  }, []);
  for (let index = absences.length - 1; index >= 0; index--) {
    const news = newMessagesSince(incoming, absences[index]!, hasMoreHistory);
    if (news) return news;
  }
  return null;
}
