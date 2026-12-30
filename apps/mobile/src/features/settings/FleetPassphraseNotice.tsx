import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { useConnectSession } from "../../nostreka/useConnectSession";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { FleetConfirmation } from "./FleetConfirmation";

/** Asks for the Fleet passphrase when access can't be completed without it, for example after an update. */
export function FleetPassphraseNotice() {
  const gt = useGT();
  const { phraseNeeds } = useConnectSession();
  const needs = phraseNeeds?.join() ?? "";
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [asking, setAsking] = useState(false);
  const postponed = AsyncResult.isSuccess(preferences)
    ? (preferences.value.postponedPhraseNeeds ?? "")
    : null;
  const due = needs !== "" && postponed !== null && postponed !== needs;
  // The next time something is missing, it is a new request.
  const settled = phraseNeeds?.length === 0 && !!postponed;

  const title = gt`Enter your Fleet passphrase`;
  const reason = gt`Your computers offer something new. Enter your Fleet passphrase once to use it here.`;
  const postpone = () => void savePreferences({ postponedPhraseNeeds: needs });
  const announce = useEffectEvent(() =>
    Dialog.alert(title, reason, [
      { text: gt`Later`, style: "cancel", onPress: postpone },
      { text: gt`Enter passphrase`, onPress: () => setAsking(true) },
    ]),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens a native alert when Connect reports a new reason
  useEffect(() => {
    if (due) announce();
  }, [due]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forgets a postponed request once Connect reports that nothing is missing
  useEffect(() => {
    if (settled) savePreferences({ postponedPhraseNeeds: "" });
  }, [settled, savePreferences]);

  return asking ? (
    <FleetConfirmation
      title={title}
      description={reason}
      confirmLabel={gt`Confirm`}
      onSuccess={() => setAsking(false)}
      onCancel={() => {
        setAsking(false);
        postpone();
      }}
    />
  ) : null;
}
