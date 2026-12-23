import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { Toast } from "../../components/ui/Toast";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  copySentMessage,
  restoreIntoEmptyDraft,
  threadDraftIsEmpty,
} from "../../state/restore-sent-message";
import { forgetWithdrawnMessage, withdrawnMessagesAtom } from "../../state/withdrawn-message";

/** Offers the message last taken out of the queue back, as the thread's draft. */
export function WithdrawnMessageNotice(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly bottomInset?: number;
  readonly onUndone?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const threadKey = scopedThreadKey(props.environmentId, props.threadId);
  const message = useAtomValue(withdrawnMessagesAtom, (messages) => messages[threadKey]);
  const [busy, setBusy] = useState(false);
  if (message === undefined) return null;

  const undo = async () => {
    if (busy) return;
    setBusy(true);
    const restored = await settlePromise(async () => {
      if (!(await threadDraftIsEmpty(threadKey))) return false;
      return restoreIntoEmptyDraft(threadKey, await copySentMessage(props.environmentId, message));
    });
    setBusy(false);
    if (restored._tag === "Failure") {
      Dialog.alert(
        gt`Could not undo`,
        errorDisplayMessage(squashAtomCommandFailure(restored), m) ?? gt`Try again.`,
      );
    } else if (!restored.value) {
      Dialog.alert(gt`Could not undo`, gt`Clear the current draft first.`);
    } else {
      forgetWithdrawnMessage(threadKey, message);
      props.onUndone?.();
    }
  };

  return (
    <View className="px-4" style={{ paddingBottom: props.bottomInset ?? 12 }}>
      <Toast
        message={gt`Message removed from the queue`}
        busy={busy}
        action={{ label: gt`Undo`, onPress: () => void undo() }}
        onDismiss={() => forgetWithdrawnMessage(threadKey, message)}
      />
    </View>
  );
}
