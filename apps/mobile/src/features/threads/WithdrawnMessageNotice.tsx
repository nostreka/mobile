import { useAtomValue } from "@effect/atom-react";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { Toast } from "../../components/ui/Toast";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { restoreIntoEmptyDraft } from "../../state/restore-sent-message";
import {
  forgetWithdrawnMessage,
  offerWithdrawnMessage,
  takeWithdrawnMessage,
  withdrawnMessagesAtom,
} from "../../state/withdrawn-message";

/** Offers the message last taken out of the queue back, as the thread's draft. */
export function WithdrawnMessageNotice(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly bottomInset?: number;
  readonly onUndone?: () => void;
}) {
  const gt = useGT();
  const threadKey = scopedThreadKey(props.environmentId, props.threadId);
  const offered = useAtomValue(withdrawnMessagesAtom, (messages) => threadKey in messages);
  if (!offered) return null;

  const undo = async () => {
    const withdrawn = takeWithdrawnMessage(threadKey);
    if (withdrawn === undefined) return;
    // A failed write still leaves the message in the draft, and the next edit writes again.
    const restored = await settlePromise(() => restoreIntoEmptyDraft(threadKey, withdrawn));
    if (restored._tag === "Success" && !restored.value) {
      offerWithdrawnMessage(threadKey, withdrawn);
      Dialog.alert(gt`Could not undo`, gt`Clear the current draft first.`);
      return;
    }
    props.onUndone?.();
  };

  return (
    <View className="px-4" style={{ paddingBottom: props.bottomInset ?? 12 }}>
      <Toast
        message={gt`Message removed from the queue`}
        action={{ label: gt`Undo`, onPress: () => void undo() }}
        onDismiss={() => forgetWithdrawnMessage(threadKey)}
      />
    </View>
  );
}
