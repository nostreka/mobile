import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { isNewTaskDraftKey } from "../state/new-task-draft-key";
import { composerDraftsAtom } from "../state/use-composer-drafts";

// One string, so a list hears only of a draft that starts or ends, not of every letter.
const draftedThreadsAtom = Atom.make((get) =>
  Object.entries(get(composerDraftsAtom))
    .filter(
      ([key, draft]) =>
        !isNewTaskDraftKey(key) && (draft.text.trim() !== "" || draft.attachments.length > 0),
    )
    .map(([key]) => key)
    .sort()
    .join("\n"),
);

/** Keys of the threads that hold an unsent message, as `scopedThreadKey` writes them. */
export function useDraftedThreads(): ReadonlySet<string> {
  return new Set(useAtomValue(draftedThreadsAtom).split("\n"));
}
