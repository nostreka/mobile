import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { View } from "react-native";

import { Notice } from "../../components/ui/Notice";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails } from "../../state/threads";
import {
  composerDraftsAtom,
  unconfirmedMessageIn,
  updateComposerDraftSettings,
} from "../../state/use-composer-drafts";

type QuietThreadAtom = ReturnType<typeof environmentThreadDetails.quietThreadAtom>;
const NO_THREAD: QuietThreadAtom = Atom.make(null);

/** Whether the computer has the message, as far as the open thread knows. */
export function messageArrived(ref: ScopedThreadRef, messageId: string): boolean {
  const thread = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref));
  return thread?.projection.messages.some(({ id }) => id === messageId) === true;
}

/** Stands by a draft whose first copy may still arrive, until that copy shows up. */
export function UnconfirmedMessageNotice({
  threadRef,
  newThreadDraftKey,
}: {
  /** Null while the thread is still a draft, under `newThreadDraftKey`. */
  readonly threadRef: ScopedThreadRef | null;
  readonly newThreadDraftKey: string | null;
}) {
  const gt = useGT();
  const messageId = useAtomValue(composerDraftsAtom, (drafts) =>
    unconfirmedMessageIn(drafts, threadRef, newThreadDraftKey),
  );
  const arrived = useAtomValue(
    threadRef ? environmentThreadDetails.quietThreadAtom(threadRef) : NO_THREAD,
    (thread) => thread?.projection.messages.some(({ id }) => id === messageId) === true,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host's copy ends the doubt the saved draft carries
  useEffect(() => {
    if (!arrived || !threadRef) return;
    const draftKey = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
    updateComposerDraftSettings(draftKey, { unconfirmedMessageId: undefined });
  }, [arrived, threadRef]);
  if (messageId === undefined || arrived) return null;
  return (
    <View className="px-4 pb-3">
      <Notice
        floating
        icon="exclamationmark.circle"
        message={gt`No confirmation received. Check the thread before sending again.`}
      />
    </View>
  );
}
