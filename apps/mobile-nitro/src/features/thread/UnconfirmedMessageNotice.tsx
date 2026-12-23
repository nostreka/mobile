import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useEffect } from "react";
import { Text } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { setUnconfirmedMessage, useUnconfirmedMessage } from "../../state/composerDrafts.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { useTheme } from "../../ui/theme.ts";

/** apps/mobile's UnconfirmedMessageNotice: stands by the draft until that message shows up. */
export function UnconfirmedMessageNotice({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const theme = useTheme();
  const m = useMessages();
  const draftKey = scopedThreadKey(threadRef);
  const messageId = useUnconfirmedMessage(draftKey);
  const arrived = useAtomValue(
    environmentThreadDetails.quietThreadAtom(threadRef),
    (thread) => thread?.projection.messages.some(({ id }) => id === messageId) === true,
  );
  useEffect(() => {
    if (arrived) setUnconfirmedMessage(draftKey, null);
  }, [arrived, draftKey]);
  if (messageId === undefined || arrived) return null;
  return (
    <Text
      fontSize={13}
      color={theme.danger}
      numberOfLines={3}
      layout={{ paddingLeft: 16, paddingRight: 16 }}
    >
      {m(msg("No confirmation received. Check the thread before sending again."))}
    </Text>
  );
}
