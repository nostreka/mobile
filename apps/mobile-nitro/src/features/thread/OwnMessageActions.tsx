import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isUnconfirmedSend,
  resolveRetryTarget,
  retriedMessageId,
  retryTurn,
} from "@t3tools/client-runtime/state/own-messages";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type MessageId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import {
  composerSettingsAtom,
  environmentThreadDetails,
  followSentMessage,
  threadEnvironment,
} from "../../state/threads.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { impactHaptic, showAlert } from "../../ui/uikit.ts";

interface OwnMessageProps {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: MessageId;
}

/** apps/mobile's OwnMessageActions: what the person can do with their own sent message. */
export function OwnMessageActions(props: OwnMessageProps) {
  const canOperate = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthOrchestrationOperateScope,
  );
  const retryable = useAtomValue(
    environmentThreadDetails.retryMessageIdAtom(props.threadRef),
    (id) => id === props.messageId,
  );
  const editable = useAtomValue(
    environmentThreadDetails.rewindTargetsAtom(props.threadRef),
    (targets) => targets.has(props.messageId),
  );
  if (!canOperate) return null;
  return (
    <>
      {editable ? <EditFromHereButton {...props} /> : null}
      {retryable ? <TryAgainButton {...props} /> : null}
    </>
  );
}

function EditFromHereButton({ threadRef, messageId }: OwnMessageProps) {
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  return (
    <Pressable
      onPress={() => navigation.push("ThreadEditFrom", { ...threadRef, messageId })}
      layout={{ width: 30, height: 30, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name="pencil" size={13} color={theme.iconSubtle} />
    </Pressable>
  );
}

const quiet = { reportFailure: false } as const;

function TryAgainButton({ threadRef }: OwnMessageProps) {
  const theme = useTheme();
  const m = useMessages();
  const [busy, setBusy] = useState(false);

  const tryAgain = async () => {
    const projection = appAtomRegistry.get(
      environmentThreadDetails.quietThreadAtom(threadRef),
    )?.projection;
    const target = projection && resolveRetryTarget(projection);
    if (!target) return;
    const { thread } = projection;
    const settings = appAtomRegistry.get(composerSettingsAtom(threadRef));
    setBusy(true);
    impactHaptic();
    followSentMessage(threadRef, retriedMessageId(target));
    const result = await retryTurn({
      environmentId: threadRef.environmentId,
      thread,
      target,
      context: target.message.context,
      modelSelection: settings.modelSelection ?? thread.modelSelection,
      runtimeMode: settings.runtimeMode ?? thread.runtimeMode,
      createdAt: new Date().toISOString(),
      setRuntimeMode: (request) =>
        runAtomCommand(appAtomRegistry, threadEnvironment.setRuntimeMode, request, quiet),
      startTurn: (request) =>
        runAtomCommand(appAtomRegistry, threadEnvironment.startTurn, request, quiet),
    });
    setBusy(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    if (isUnconfirmedSend(error)) {
      void showAlert(
        mNow(msg("No confirmation received")),
        mNow(msg("If the message does not show up, try again. It will not arrive twice.")),
      );
      return;
    }
    void showAlert(
      mNow(msg("Could not send the message again")),
      errorDisplayMessage(error, mNow) ?? mNow(msg("Try again.")),
    );
  };

  return (
    <Pressable
      onPress={() => void tryAgain()}
      disabled={busy}
      layout={{ flexDirection: "row", alignItems: "center", gap: 4, height: 30, paddingLeft: 6 }}
    >
      <Icon name="arrow.clockwise" size={13} color={theme.iconSubtle} />
      <Text fontSize={12} fontWeight="medium" color={theme.secondary}>
        {m(msg({ context: "verb, sends the person's last message again" })`Try again`)}
      </Text>
    </Pressable>
  );
}
