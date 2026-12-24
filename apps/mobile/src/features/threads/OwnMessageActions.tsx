import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import {
  isUnconfirmedSend,
  resolveRetryTarget,
  retryTurn,
} from "@t3tools/client-runtime/state/own-messages";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { type ColorValue, Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveThreadModelSelection,
} from "../../lib/modelOptions";
import { withImplicitFastModeSelection } from "../../lib/providerOptions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { NO_TET_ACCESS, withSpaceGuidance } from "../../nostreka/spaceGuidance";
import { placedThread, refusesThread } from "../../nostreka/threadPlace";
import { useThreadAccess } from "../../nostreka/useReading";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";

interface OwnMessageProps {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: MessageId;
  readonly tintColor: ColorValue;
  /** The message went out once more and shows up at the end. */
  readonly onSent: () => void;
}

/** What the person can do with their own sent message, under its bubble. */
export function OwnMessageActions(props: OwnMessageProps) {
  const retryable = useAtomValue(
    environmentThreadDetails.retryMessageIdAtom(props.threadRef),
    (id) => id === props.messageId,
  );
  const editable = useAtomValue(
    environmentThreadDetails.rewindTargetsAtom(props.threadRef),
    (targets) => targets.has(props.messageId),
  );
  return (
    <>
      {editable ? <EditFromHereButton {...props} /> : null}
      {retryable ? <TryAgainButton {...props} /> : null}
    </>
  );
}

function EditFromHereButton({ threadRef, messageId, tintColor }: OwnMessageProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const { canOperate } = useThreadAccess(threadRef.environmentId);
  if (!canOperate) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Edit from here`}
      hitSlop={8}
      className="size-7 items-center justify-center active:opacity-60"
      onPress={() => navigation.navigate("ThreadEditFrom", { ...threadRef, messageId })}
    >
      <SymbolView name="pencil" size={14} tintColor={tintColor} type="monochrome" />
    </Pressable>
  );
}

/** Sends the message again as it was, with the model and permissions chosen now. */
function TryAgainButton({ threadRef, tintColor, onSent }: OwnMessageProps) {
  const gt = useGT();
  const m = useMessages();
  const { canOperate } = useThreadAccess(threadRef.environmentId);
  const setRuntimeMode = useAtomCommand(threadEnvironment.setRuntimeMode, { reportFailure: false });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  if (!canOperate) return null;

  const tryAgain = async () => {
    const { environmentId, threadId } = threadRef;
    const thread = appAtomRegistry.get(environmentThreadShells.threadShellAtom(threadRef));
    const projection = appAtomRegistry.get(
      environmentThreadDetails.quietThreadAtom(threadRef),
    )?.projection;
    const target = projection && resolveRetryTarget(projection);
    if (!thread || !target) return;
    const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    const draft = getComposerDraftSnapshot(scopedThreadKey(environmentId, threadId));
    const modelSelection = draft.modelSelection ?? resolveThreadModelSelection(config, thread);
    if (isModelSelectionUnavailable(config, modelSelection, thread.projectId)) {
      const { title, detail } = describeUnavailableModelSelection(
        config,
        modelSelection,
        thread.projectId,
        m,
      );
      Dialog.alert(title, detail);
      return;
    }
    const runtimeMode = draft.runtimeMode ?? thread.runtimeMode;
    const denial = managedRuntimeModeDenial(config?.managedPolicy, runtimeMode, m);
    if (denial !== undefined) {
      Dialog.alert(gt`Could not send the message again`, denial);
      return;
    }
    const refuse = () => Dialog.alert(gt`Could not send the message again`, m(NO_TET_ACCESS));
    if (refusesThread(thread)) return refuse();
    const last = { refused: false };
    setBusy(true);
    void Haptics.selectionAsync();
    const result = await retryTurn({
      environmentId,
      thread: projection.thread,
      target,
      context: withSpaceGuidance(placedThread(thread), target.message.context),
      modelSelection: withImplicitFastModeSelection(modelSelection, config?.providers ?? []),
      runtimeMode,
      createdAt: new Date().toISOString(),
      setRuntimeMode,
      // Access to Tet can end while the permissions are saved.
      startTurn: async (request) => {
        last.refused = refusesThread(thread);
        return last.refused ? AsyncResult.failure(Cause.interrupt()) : startTurn(request);
      },
    });
    setBusy(false);
    if (last.refused) return refuse();
    if (result._tag === "Success") onSent();
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    if (isUnconfirmedSend(error)) {
      Dialog.alert(
        gt`No confirmation received`,
        gt`If the message does not show up, try again. It will not arrive twice.`,
      );
      return;
    }
    Dialog.alert(
      gt`Could not send the message again`,
      errorDisplayMessage(error, m) ?? gt`Try again.`,
    );
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      hitSlop={8}
      onPress={() => void tryAgain()}
      className="min-h-7 flex-row items-center gap-1 px-1.5 active:opacity-60 disabled:opacity-40"
    >
      <SymbolView name="arrow.clockwise" size={13} tintColor={tintColor} type="monochrome" />
      <Text className="font-t3-medium text-xs text-foreground-secondary">
        {gt({ context: "verb, sends the person's last message again" })`Try again`}
      </Text>
    </Pressable>
  );
}
