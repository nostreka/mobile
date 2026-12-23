import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isSameRewind,
  rewindThread,
  sharesWorktree,
} from "@t3tools/client-runtime/state/own-messages";
import {
  runAtomCommand,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, CommandId } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useState } from "react";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";
import { Text } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { randomUUID } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { impactHaptic, showAlert } from "../../ui/uikit.ts";
import { ToggleRow } from "../settings/controls.tsx";
import {
  copySentMessage,
  restoreIntoEmptyDraft,
  threadDraftIsEmpty,
} from "./restoreSentMessage.ts";
import { discardAttachmentFiles } from "../../state/composerAttachments.ts";
import { flushComposerDrafts, useHasComposerDraft } from "../../state/composerDrafts.ts";

/** apps/mobile's EditFromHereSheet: says what going back takes away, then does it. */
export function EditFromHereSheet() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { environmentId, threadId, messageId } = useRoute()
    .params as DetailRoutes["ThreadEditFrom"];
  const threadRef = { environmentId, threadId };
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const targetsAtom = environmentThreadDetails.rewindTargetsAtom(threadRef);
  // What the person is looking at and confirms; the thread can move on under the open sheet.
  const [target] = useState(() => appAtomRegistry.get(targetsAtom).get(messageId));
  const canRestoreFiles = target?.files === true;
  // Keeps the targets current while the sheet is open.
  useAtomMount(targetsAtom);
  const shared = useAtomValue(environmentThreadShells.threadShellsAtom, (threads) => {
    const thread = threads.find(
      (each) => each.environmentId === environmentId && each.id === threadId,
    );
    return thread === undefined || sharesWorktree(thread, threads);
  });
  const [restoreFiles, setRestoreFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const hasDraft = useHasComposerDraft(scopedThreadKey(threadRef));
  // While it goes back, the draft is the message itself.
  const occupied = !busy && hasDraft;
  const clearDraftFirst = msg("Clear the current draft first.");

  /** What stops the edit before anything changed, or null once the thread was asked to go back. */
  const editFromHere = async (): Promise<string | null> => {
    const changed = mNow(msg("This thread changed. Close this and try again."));
    if (!target || !isSameRewind(appAtomRegistry.get(targetsAtom).get(messageId), target))
      return changed;
    if (!(await threadDraftIsEmpty(threadRef))) return mNow(clearDraftFirst);
    const copied = await settlePromise(() => copySentMessage(threadRef, target.message));
    if (copied._tag === "Failure") {
      return (
        errorDisplayMessage(squashAtomCommandFailure(copied), mNow) ??
        mNow(msg("A file of this message could not be read."))
      );
    }
    if (!isSameRewind(appAtomRegistry.get(targetsAtom).get(messageId), target)) {
      discardAttachmentFiles(copied.value.attachments);
      return changed;
    }
    // Saved before the history goes, so the words exist in at least one place throughout.
    if (!(await restoreIntoEmptyDraft(threadRef, copied.value))) {
      discardAttachmentFiles(copied.value.attachments);
      return mNow(clearDraftFirst);
    }
    if ((await settlePromise(flushComposerDrafts))._tag === "Failure")
      return mNow(msg("Could not save the draft. The thread did not change."));

    const outcome = await rewindThread({
      registry: appAtomRegistry,
      environmentId,
      threadId,
      threadAtom: environmentThreadDetails.quietThreadAtom(threadRef),
      target,
      restoreFiles: restoreFiles && canRestoreFiles && !shared,
      commandId: CommandId.make(randomUUID()),
      revertCheckpoint: (request) =>
        runAtomCommand(appAtomRegistry, threadEnvironment.revertCheckpoint, request, {
          reportFailure: false,
        }),
    });
    const title = mNow(msg("Edit from here"));
    if (outcome._tag === "Changed") {
      await showAlert(
        title,
        mNow(
          msg("The thread changed meanwhile, so it didn’t go back. The message is in your draft."),
        ),
      );
    } else if (outcome._tag === "Failed") {
      const reason = errorDisplayMessage(outcome.error, mNow);
      await showAlert(
        title,
        reason
          ? mNow(msg`Couldn’t go back. The message is in your draft. ${{ reason }}`)
          : mNow(msg("Couldn’t go back. The message is in your draft.")),
      );
    } else if (outcome._tag === "Unconfirmed") {
      await showAlert(
        title,
        mNow(msg("The computer didn’t confirm going back. Check the thread before you send.")),
      );
    } else if (outcome.unrestored.length > 0) {
      await showAlert(
        title,
        mNow(msg`Files stayed as they are in ${{ repositories: outcome.unrestored.join(", ") }}.`),
      );
    }
    return null;
  };

  const confirm = async () => {
    impactHaptic();
    setBusy(true);
    setProblem(null);
    const stopped = await editFromHere();
    if (stopped === null && navigation.isFocused()) return navigation.goBack();
    setBusy(false);
    setProblem(stopped);
  };

  return (
    <ScrollPage
      gap={16}
      paddingTop={16}
      paddingBottom={24}
      paddingHorizontal={20}
      background={theme.sheet}
    >
      <Text key="gone" fontSize={16} color={theme.foreground} numberOfLines={0}>
        {m(msg("This message and everything after it will disappear from the thread."))}
      </Text>
      <Text key="kept" fontSize={16} color={theme.secondary} numberOfLines={0}>
        {m(
          msg(
            "Its text and attachments go back to the message box. Files on the computer stay as they are.",
          ),
        )}
      </Text>
      {canRestoreFiles && !shared ? (
        <GroupedSection key="files">
          <ToggleRow
            title={m(msg("Also restore files on the computer"))}
            description={m(
              msg(
                "Puts them back to how they were before this message. This undoes your own later edits too.",
              ),
            )}
            value={restoreFiles}
            disabled={busy}
            onChange={setRestoreFiles}
          />
        </GroupedSection>
      ) : null}
      {problem === null && !occupied ? null : (
        <Text key="problem" fontSize={14} color={theme.danger} numberOfLines={0}>
          {problem ?? m(clearDraftFirst)}
        </Text>
      )}
      <Button
        key="confirm"
        label={busy ? m(msg("Working…")) : m(msg("Edit from here"))}
        tone="primary"
        fullWidth
        disabled={busy || occupied || !canOperate}
        onPress={() => void confirm()}
      />
    </ScrollPage>
  );
}
