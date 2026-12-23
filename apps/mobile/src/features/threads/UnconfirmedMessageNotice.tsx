import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { View } from "react-native";

import { Notice } from "../../components/ui/Notice";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails } from "../../state/threads";
import { composerDraftsAtom, updateComposerDraftSettings } from "../../state/use-composer-drafts";

/** Whether the computer has the message, as far as the open thread knows. */
export function messageArrived(ref: ScopedThreadRef, messageId: string): boolean {
  const thread = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref));
  return thread?.projection.messages.some(({ id }) => id === messageId) === true;
}

/** Stands by a draft whose first copy may still arrive, until that copy shows up. */
export function UnconfirmedMessageNotice({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const draftKey = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  const messageId = useAtomValue(composerDraftsAtom, (drafts) => {
    const draft = drafts[draftKey];
    const isWritten = draft && (draft.text.trim() !== "" || draft.attachments.length > 0);
    return isWritten ? draft.unconfirmedMessageId : undefined;
  });
  const arrived = useAtomValue(
    environmentThreadDetails.quietThreadAtom(threadRef),
    (thread) => thread?.projection.messages.some(({ id }) => id === messageId) === true,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host's copy ends the doubt the saved draft carries
  useEffect(() => {
    if (arrived) updateComposerDraftSettings(draftKey, { unconfirmedMessageId: undefined });
  }, [arrived, draftKey]);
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
