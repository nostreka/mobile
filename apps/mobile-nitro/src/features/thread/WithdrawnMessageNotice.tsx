import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import {
  forgetWithdrawnMessage,
  offerWithdrawnMessage,
  takeWithdrawnMessage,
  withdrawnMessagesAtom,
} from "../../state/withdrawnMessages.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { showAlert } from "../../ui/uikit.ts";
import { restoreIntoEmptyDraft } from "./restoreSentMessage.ts";

/** apps/mobile's WithdrawnMessageNotice: offers the message back as the thread's draft. */
export function WithdrawnMessageNotice(props: {
  readonly threadRef: ScopedThreadRef;
  readonly onUndone?: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { threadRef } = props;
  const threadKey = scopedThreadKey(threadRef);
  const offered = useAtomValue(withdrawnMessagesAtom, (messages) => threadKey in messages);
  if (!offered) return null;

  const undo = async () => {
    const withdrawn = takeWithdrawnMessage(threadKey);
    if (withdrawn === undefined) return;
    if (await restoreIntoEmptyDraft(threadRef, withdrawn)) {
      props.onUndone?.();
      return;
    }
    offerWithdrawnMessage(threadKey, withdrawn);
    void showAlert(mNow(msg("Could not undo")), mNow(msg("Clear the current draft first.")));
  };

  return (
    <View
      layout={{ flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 16, height: 52 }}
      style={{ background: theme.card, cornerRadius: 20, cornerCurve: "continuous" }}
    >
      <Text fontSize={14} color={theme.foreground} numberOfLines={2} layout={{ flex: 1 }}>
        {m(msg("Message removed from the queue"))}
      </Text>
      <Button label={m(msg("Undo"))} compact onPress={() => void undo()} />
      <Pressable
        onPress={() => forgetWithdrawnMessage(threadKey)}
        layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name="xmark" size={13} color={theme.iconMuted} />
      </Pressable>
    </View>
  );
}
