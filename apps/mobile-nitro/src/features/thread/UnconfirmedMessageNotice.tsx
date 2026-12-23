import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { Atom } from "effect/reactivity";
import { Text } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { useTheme } from "../../ui/theme.ts";

/** Per thread, the message whose send had no answer and whose text is back in the draft. */
const unconfirmedFamily = Atom.family((_threadKey: string) =>
  Atom.make<string | null>(null).pipe(Atom.keepAlive),
);

export function setUnconfirmedMessage(threadKey: string, messageId: string | null): void {
  appAtomRegistry.set(unconfirmedFamily(threadKey), messageId);
}

/** apps/mobile's UnconfirmedMessageNotice: stands by the draft until that message shows up. */
export function UnconfirmedMessageNotice({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const theme = useTheme();
  const m = useMessages();
  const messageId = useAtomValue(unconfirmedFamily(scopedThreadKey(threadRef)));
  const arrived = useAtomValue(
    environmentThreadDetails.quietThreadAtom(threadRef),
    (thread) => thread?.projection.messages.some(({ id }) => id === messageId) === true,
  );
  if (messageId === null || arrived) return null;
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
