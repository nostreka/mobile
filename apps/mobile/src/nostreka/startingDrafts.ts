import { Atom } from "effect/reactivity";
import { appAtomRegistry } from "../state/atom-registry";
import { setComposerDraftText } from "../state/use-composer-drafts";

/** Drafts on their way out. Kept here, so that a screen opened meanwhile does not send one again. */
export const startingDraftsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
);

/** iOS corrects the last word as the field locks. That would count as a new text and stay there. */
export function writeDraftText(draftKey: string, text: string) {
  if (!appAtomRegistry.get(startingDraftsAtom).has(draftKey)) setComposerDraftText(draftKey, text);
}
