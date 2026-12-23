import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { forgetWithdrawnMessage, withdrawnMessagesAtom } from "../../state/withdrawnMessages.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { showAlert } from "../../ui/uikit.ts";
import {
  copySentMessage,
  restoreIntoEmptyDraft,
  threadDraftIsEmpty,
} from "./restoreSentMessage.ts";

/** apps/mobile's WithdrawnMessageNotice: offers the message back as the thread's draft. */
export function WithdrawnMessageNotice(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onUndone?: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { threadRef } = props;
  const threadKey = scopedThreadKey(threadRef);
  const message = useAtomValue(withdrawnMessagesAtom, (messages) => messages[threadKey]);
  const [busy, setBusy] = useState(false);
  if (message === undefined) return null;

  const undo = async () => {
    setBusy(true);
    const restored = await settlePromise(async () => {
      if (!(await threadDraftIsEmpty(threadRef))) return false;
      return restoreIntoEmptyDraft(threadRef, await copySentMessage(threadRef, message));
    });
    setBusy(false);
    if (restored._tag === "Failure") {
      void showAlert(
        mNow(msg("Could not undo")),
        errorDisplayMessage(squashAtomCommandFailure(restored), mNow) ?? mNow(msg("Try again.")),
      );
    } else if (!restored.value) {
      void showAlert(mNow(msg("Could not undo")), mNow(msg("Clear the current draft first.")));
    } else {
      forgetWithdrawnMessage(threadKey, message);
      props.onUndone?.();
    }
  };

  return (
    <View
      layout={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 16, height: 52 }}
      style={{ background: theme.card, cornerRadius: 20, cornerCurve: "continuous" }}
    >
      <Text fontSize={14} color={theme.foreground} numberOfLines={2} layout={{ flex: 1 }}>
        {m(msg("Message removed from the queue"))}
      </Text>
      <Button label={m(msg("Undo"))} compact disabled={busy} onPress={() => void undo()} />
      <Pressable
        onPress={() => forgetWithdrawnMessage(threadKey, message)}
        layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name="xmark" size={13} color={theme.iconMuted} />
      </Pressable>
    </View>
  );
}
