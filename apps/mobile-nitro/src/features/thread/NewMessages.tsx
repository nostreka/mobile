import { useAtomValue } from "@effect/atom-react";
import {
  absenceBefore,
  type NewMessages,
  newMessagesLabel,
  newMessagesSince,
  onFirstKnown,
  type ThreadAbsence,
} from "@t3tools/client-runtime/state/new-messages";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { createContext, useContext, useEffect, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { onAppStateChange } from "../../platform/deviceSignals.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadDetails, visitedThreadAtom } from "../../state/threads.ts";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

// Each return to the app starts one; only the last with something new matters.
const MAX_RETURNS = 20;

/** apps/mobile's useNewSinceVisit: what arrived while the person was away. */
export function useNewSinceVisit(
  ref: ScopedThreadRef,
  hasMoreHistory: boolean,
  isStarting: boolean,
): NewMessages | null {
  const [openedAt] = useState(() => Date.now());
  // Undefined until the thread is known, which on a cold start is after this screen opens.
  const [opening, setOpening] = useState<ThreadAbsence | null | undefined>(() => {
    // The person watches a thread they are starting; clocks that differ must not say otherwise.
    if (isStarting) return null;
    const thread = appAtomRegistry.get(visitedThreadAtom(ref));
    return thread ? absenceBefore(openedAt, thread) : undefined;
  });
  const [returns, setReturns] = useState<ReadonlyArray<ThreadAbsence>>([]);
  const isOpeningKnown = opening !== undefined;
  // The screen around this one records its visit on the same news, and effects run inside out.
  useEffect(() => {
    if (isOpeningKnown) return;
    return onFirstKnown(appAtomRegistry, visitedThreadAtom(ref), (thread) =>
      setOpening(absenceBefore(openedAt, thread)),
    );
  }, [isOpeningKnown, openedAt, ref]);
  const incoming = useAtomValue(environmentThreadDetails.incomingMessagesAtom(ref));
  useEffect(() => {
    let leftAt: number | null = null;
    return onAppStateChange((state) => {
      if (state === "background") leftAt = Date.now();
      if (state !== "active" || leftAt === null) return;
      const absence = { since: leftAt, until: Date.now() };
      leftAt = null;
      setReturns((current) => [...current.slice(1 - MAX_RETURNS), absence]);
    });
  }, []);
  const absences = opening ? [opening, ...returns] : returns;
  for (let index = absences.length - 1; index >= 0; index--) {
    const news = newMessagesSince(incoming, absences[index]!, hasMoreHistory);
    if (news) return news;
  }
  return null;
}

/** Hears that the line is on screen: the native list draws a row only when it comes near. */
export const NewMessagesReachedContext = createContext<() => void>(() => {});

/** Stands above the first message that arrived while the person was away. */
export function NewMessagesLine({ news }: { readonly news: NewMessages }) {
  const theme = useTheme();
  const m = useMessages();
  const reached = useContext(NewMessagesReachedContext);
  useEffect(() => reached(), [reached]);
  const rule = <View layout={{ flex: 1, height: 1 }} style={{ background: theme.primary }} />;
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingTop: 4,
        paddingBottom: 12,
      }}
    >
      {rule}
      <Text fontSize={12} fontWeight="medium" color={theme.primary}>
        {m(newMessagesLabel(news))}
      </Text>
      {rule}
    </View>
  );
}

/** The list's first rows can hold the line, so the offer waits until they had time to appear. */
const OFFER_DELAY_MS = 600;

export function JumpToNewButton(props: { readonly bottom: number; readonly onPress: () => void }) {
  const theme = useTheme();
  const m = useMessages();
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setOffered(true), OFFER_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!offered) return null;
  return (
    <View
      layout={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: props.bottom,
        alignItems: "center",
      }}
    >
      <Pressable onPress={props.onPress}>
        <GlassSurface
          cornerRadius={22}
          interactive
          layout={{
            height: 44,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingLeft: 16,
            paddingRight: 16,
          }}
        >
          <Icon name="arrow.down" size={13} color={theme.primary} />
          <Text fontSize={14} fontWeight="medium" color={theme.primary}>
            {m(msg("Jump to new"))}
          </Text>
        </GlassSurface>
      </Pressable>
    </View>
  );
}
