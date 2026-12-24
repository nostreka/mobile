import {
  previewStreamControlLabel,
  type PreviewStreamControl,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import { getMessages, msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import {
  isPrivateHelp,
  type PageControlProblem,
  type PageControlState,
  type PageHelp,
} from "./pageRequest";
import { useReturnedPage } from "./TakeOverPage";

/** Says why a page did not go back, also when its screen is closed by now. */
export async function reportPageProblem(problem: PageControlProblem) {
  const m = await getMessages();
  if (problem === "unknown")
    return Dialog.alert(
      m(msg("Could not confirm that the page went back")),
      m(msg("Open the page and check who has control.")),
    );
  Dialog.alert(
    m(msg("The page was not handed back")),
    problem === "unsent"
      ? m(
          msg(
            "Your last input did not arrive. Check the page. If you hand it back again, it goes back as it is.",
          ),
        )
      : problem === "kept"
        ? m(msg("You still have it. Try again."))
        : m(msg("Its control changed in the meantime. Check the page and try again.")),
  );
}

/** What the agent asked for, above the page until the person hands it back. */
export function PageHelpText({
  help,
  missing,
}: {
  readonly help: PageHelp;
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
      <ScrollView style={{ flexGrow: 0, maxHeight: 88 }}>
        <AppText selectable className="text-sm text-foreground">
          {help.instruction}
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
  control,
  page,
  onTake,
  onRelease,
  onStay,
  onKeptSignIns,
}: {
  readonly control: PreviewStreamControl | null;
  readonly page: PageControlState;
  readonly onTake: (hidden: boolean) => void;
  /** Takes the control period that was on screen when the person decided. */
  readonly onRelease: (shown: number) => void;
  readonly onStay: () => void;
  readonly onKeptSignIns: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const returned = useReturnedPage(page.answered ?? undefined);
  const { pending, help } = page;
  const mine = help ? page.mine : control?.controller === "you";
  const hidden = mine && control?.private === true;
  const signIns = mine ? control?.signIns : undefined;
  const [stayed, setStayed] = useState<"first" | "again" | null>(null);
  if (stayed && control && !mine) setStayed(null);
  const stay = () => {
    // Turning the shared session on is the one moment to say who can use it.
    setStayed(signIns?.shared ? "again" : "first");
    onStay();
  };
  // The answer belongs to the control period and the request for which the question came up.
  const [sharing, setSharing] = useState<{ period: number; help: string | undefined } | null>(null);
  if (sharing && (control?.generation !== sharing.period || help?.id !== sharing.help || !hidden))
    setSharing(null);
  const share = () => control && setSharing({ period: control.generation, help: help?.id });
  const release = () => control && onRelease(control.generation);
  const arriving = !!help && !mine && (!control || pending === "take" || pending === "private");
  const status =
    pending === "release"
      ? gt`Handing back…`
      : pending
        ? gt`Taking over…`
        : hidden
          ? gt`Private sign-in`
          : previewStreamControlLabel(control, messages);
  return (
    <View className="gap-1 border-b border-secondary-border px-3 py-2">
      {help ? <PageHelpText help={help} missing={page.missing} /> : null}
      {returned ? (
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
          <AppText accessibilityRole="header" className="font-t3-bold text-sm text-foreground">
            {gt`Share again?`}
          </AppText>
          <AppText className="text-sm text-foreground">
            {gt`Agents and your other devices will see this page again, including anything still on screen.`}
          </AppText>
          <View className="flex-row flex-wrap justify-end gap-2">
            <Button label={gt`Cancel`} tone="secondary" onPress={() => setSharing(null)} />
            <Button
              label={gt`Share again`}
              tone="primary"
              disabled={!!pending}
              onPress={() => {
                setSharing(null);
                onRelease(sharing.period);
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
                disabled={!!pending}
                onPress={stay}
              />
            )}
          </View>
        ) : null}
        {help ? (
          <View className="max-w-full flex-row flex-wrap justify-end gap-2">
            {mine && !hidden ? (
              <Button
                label={gt`Private sign-in`}
                tone="secondary"
                disabled={!!pending}
                onPress={() => onTake(true)}
              />
            ) : null}
            <Button
              label={
                !mine && !arriving
                  ? gt`Take over page`
                  : hidden || (arriving && isPrivateHelp(help))
                    ? gt`Share again`
                    : gt`Hand back`
              }
              tone="primary"
              disabled={!control || !!pending}
              onPress={() => {
                if (!mine) onTake(isPrivateHelp(help));
                else if (hidden) share();
                else release();
              }}
            />
          </View>
        ) : control ? (
          <View className="max-w-full flex-row flex-wrap justify-end gap-2">
            {hidden ? (
              <Button
                label={gt`Share again`}
                tone="secondary"
                disabled={!!pending}
                onPress={share}
              />
            ) : (
              <>
                <Button
                  label={gt`Private sign-in`}
                  tone="secondary"
                  disabled={!!pending}
                  onPress={() => onTake(true)}
                />
                <Button
                  label={mine ? gt`Release control` : gt`Take control`}
                  tone="secondary"
                  disabled={!!pending}
                  onPress={mine ? release : () => onTake(false)}
                />
              </>
            )}
          </View>
        ) : null}
      </View>
      {hidden ? (
        <AppText className="text-xs text-foreground-muted">
          {gt`Hidden from agents and your other devices until you share it again.`}
        </AppText>
      ) : null}
      {stayed && signIns?.kept ? (
        <AppText accessibilityLiveRegion="polite" className="text-xs text-foreground-muted">
          {stayed === "first"
            ? gt`Once you sign in here, you’ll stay signed in. All of Tet’s helpers can use logins kept here.`
            : gt`Once you sign in here, you’ll stay signed in.`}
        </AppText>
      ) : null}
    </View>
  );
}
