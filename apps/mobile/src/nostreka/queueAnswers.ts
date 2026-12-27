import { useAtomValue } from "@effect/atom-react";
import { useSyncExternalStore } from "react";
import { isAppActive, subscribeAppState } from "../lib/appState";
import { createQueueAnswers, ofHome } from "./queueAnswerStore";
import { nostrekaTetClient as tet } from "./tetClient";

const homeId = () => tet.getSnapshot().catalog?.homeEnvironmentId;
const store = createQueueAnswers({
  homeId,
  refreshCatalog: () => tet.refreshCatalog(),
  // An app that is put away can be closed at any moment.
  watchApp: (onAway) =>
    subscribeAppState(() => {
      if (!isAppActive()) onAway();
    }),
});
export const { giveAnswer, sendOutgoing, undoAnswer } = store;

export const useQueueAnswers = () =>
  ofHome(useAtomValue(store.atom), useSyncExternalStore(tet.subscribe, homeId));
