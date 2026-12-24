import {
  previewStreamControlLabel,
  type PreviewStreamControl,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import type { PageView, Shown } from "./remotePages.mjs";
import { dispatchPages, useReturnedPage } from "./remotePagesStore";
import { focusNotificationHeading } from "./TetControls";

/** What the agent asked for, above the page until the person hands it back. */
export function PageHelpText({
  instruction,
  missing,
}: {
  readonly instruction: string;
  readonly missing?: boolean;
}) {
  const gt = useGT();
  return (
    <View className="gap-1">
      {missing ? (
        <AppText
          accessibilityLiveRegion="polite"
          className="font-t3-bold text-sm text-warning-foreground"
        >
          {gt`This page has changed`}
        </AppText>
      ) : null}
      <ScrollView nestedScrollEnabled style={{ flexGrow: 0, maxHeight: 88 }}>
        <AppText selectable className="text-sm text-foreground">
          {instruction}
        </AppText>
      </ScrollView>
    </View>
  );
}

/**
 * Who controls a tab of the owner's Browser. Private control also hides it from agents. A page that
 * an agent needs the person on has its request here, with one main button to hand it back.
 */
export function RemotePageBar({
  tab,
  control,
  page,
  sharing,
  onShare,
  onStay,
  onKeptSignIns,
  threadTitle,
  onInvite,
  onStopSharing,
}: {
  readonly tab: string;
  readonly control: PreviewStreamControl | null;
  readonly page: PageView;
  /** What was on screen when the question about sharing came up, while it is open. */
  readonly sharing: Shown | null;
  readonly onShare: (sharing: Shown | null) => void;
  readonly onStay: () => void;
  readonly onKeptSignIns: (() => void) | undefined;
  /** The thread that sees the page, if this phone knows it. */
  readonly threadTitle: string | null;
  readonly onInvite: (() => void) | undefined;
  readonly onStopSharing: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const returned = useReturnedPage(page.answered);
  const { pending, request, mine, shown } = page;
  const hidden = mine && page.holder?.private === true;
  const personal = control?.personal;
  // Nobody could take this page over from the person.
  const alone = mine && personal?.invited === false;
  const signIns = mine ? control?.signIns : undefined;
  const [stayed, setStayed] = useState<"first" | "again" | null>(null);
  if (stayed && control && !mine) setStayed(null);
  const stay = () => {
    // Turning the shared session on is the one moment to say who can use it.
    setStayed(signIns?.shared ? "again" : "first");
    onStay();
  };
  // Every action goes with what was on screen, so it does nothing once that has changed.
  const take = (hide: boolean) => dispatchPages({ type: "take", tab, shown, private: hide });
  const release = (decided: Shown) => dispatchPages({ type: "release", tab, shown: decided });
  const blocked = !page.live || !!pending;
  const arriving =
    !!request && !mine && (!page.live || pending === "take" || pending === "private");
  const status =
    pending === "release"
      ? gt`Handing back…`
      : pending
        ? gt`Taking over…`
        : hidden
          ? gt`Private sign-in`
          : previewStreamControlLabel(control, messages);
  return (
    // Large text and an open keyboard can leave less room than the bar needs.
    <ScrollView
      keyboardShouldPersistTaps="handled"
      className="border-b border-secondary-border"
      style={{ flexGrow: 0, flexShrink: 1, maxHeight: sharing ? "100%" : "60%" }}
      contentContainerClassName="gap-1 px-3 py-2"
    >
      {request && !sharing ? (
        <PageHelpText instruction={request.instruction} missing={page.missing} />
      ) : null}
      {returned === "answered" || returned === "confirm" ? (
        <AppText
          accessibilityLiveRegion="polite"
          className="font-t3-medium text-sm text-foreground"
        >
          {returned === "answered"
            ? gt`The page is back. The agent goes on.`
            : gt`The page is back. Confirm it in the conversation, so that the agent goes on.`}
        </AppText>
      ) : null}
      {sharing ? (
        <View accessibilityLiveRegion="polite" className="gap-2 py-1">
          <AppText
            ref={focusNotificationHeading}
            accessibilityRole="header"
            className="font-t3-bold text-sm text-foreground"
          >
            {gt`Share again?`}
          </AppText>
          <AppText className="text-sm text-foreground">
            {gt`Agents and your other devices will see this page again, including anything still on screen.`}
          </AppText>
          <View className="flex-row flex-wrap justify-end gap-2">
            <Button label={gt`Cancel`} tone="secondary" onPress={() => onShare(null)} />
            <Button
              label={gt`Share again`}
              tone="primary"
              disabled={blocked}
              onPress={() => {
                onShare(null);
                release(sharing);
              }}
            />
          </View>
        </View>
      ) : null}
      <View
        className="flex-row flex-wrap items-center justify-end gap-2"
        style={sharing ? { display: "none" } : undefined}
      >
        {/* Room for a whole word, or the buttons move to their own line together. */}
        <AppText
          accessibilityLiveRegion="polite"
          className="min-w-20 flex-1 text-xs text-foreground-muted"
        >
          {status}
        </AppText>
        {signIns ? (
          // Beside the buttons that change control, never between them.
          <View className="max-w-full">
            {signIns.kept ? (
              <Button
                label={gt`Kept sign-ins`}
                tone="secondary"
                onPress={() => onKeptSignIns?.()}
              />
            ) : (
              <Button
                label={gt`Stay signed in here`}
                accessibilityHint={gt`The page will reopen. Sign in after that.`}
                tone="secondary"
                disabled={blocked}
                onPress={stay}
              />
            )}
          </View>
        ) : null}
        {request ? (
          <View className="max-w-full flex-row flex-wrap justify-end gap-2">
            {mine && !hidden ? (
              <Button
                label={gt`Private sign-in`}
                tone="secondary"
                disabled={blocked}
                onPress={() => take(true)}
              />
            ) : null}
            <Button
              label={
                !mine && !arriving
                  ? gt`Take over page`
                  : hidden || (arriving && page.private)
                    ? gt`Share again`
                    : gt`Hand back`
              }
              tone="primary"
              disabled={blocked}
              onPress={() => {
                if (!mine) take(page.private);
                else if (hidden) onShare(shown);
                else release(shown);
              }}
            />
          </View>
        ) : control ? (
          <View className="max-w-full flex-row flex-wrap justify-end gap-2">
            {personal?.invited ? (
              <Button
                label={gt`Stop sharing`}
                accessibilityHint={gt`No agent sees the page any more. It stays open.`}
                tone="secondary"
                disabled={blocked}
                onPress={() => onStopSharing?.()}
              />
            ) : null}
            {hidden && alone ? (
              <Button
                label={gt`End private sign-in`}
                tone="secondary"
                disabled={blocked}
                onPress={() => take(false)}
              />
            ) : hidden ? (
              <Button
                label={gt`Share again`}
                tone="secondary"
                disabled={blocked}
                onPress={() => onShare(shown)}
              />
            ) : (
              <>
                <Button
                  label={gt`Private sign-in`}
                  tone="secondary"
                  disabled={blocked}
                  onPress={() => take(true)}
                />
                {alone ? (
                  <Button
                    label={gt`Invite agent`}
                    tone="secondary"
                    disabled={blocked}
                    onPress={() => onInvite?.()}
                  />
                ) : (
                  <Button
                    label={mine ? gt`Release control` : gt`Take control`}
                    tone="secondary"
                    disabled={blocked}
                    onPress={() => (mine ? release(shown) : take(false))}
                  />
                )}
              </>
            )}
          </View>
        ) : null}
      </View>
      {hidden || personal ? (
        <AppText className="text-xs text-foreground-muted">
          {hidden
            ? alone
              ? gt`Hidden from your other devices until you end the private sign-in.`
              : gt`Hidden from agents and your other devices until you share it again.`
            : !personal?.invited
              ? gt`No agent sees this page.`
              : threadTitle
                ? gt`The agent in “${{ title: threadTitle }}” sees this page.`
                : gt`An agent sees this page.`}
        </AppText>
      ) : null}
      {stayed && signIns?.kept ? (
        <AppText accessibilityLiveRegion="polite" className="text-xs text-foreground-muted">
          {stayed === "first"
            ? gt`Once you sign in here, you’ll stay signed in. All of Tet’s helpers can use logins kept here.`
            : gt`Once you sign in here, you’ll stay signed in.`}
        </AppText>
      ) : null}
    </ScrollView>
  );
}
