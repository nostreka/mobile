import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isSameRewind,
  type RewindOutcome,
  type RewindTarget,
  rewindThread,
  sharesWorktree,
} from "@t3tools/client-runtime/state/own-messages";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  CommandId,
  type EnvironmentId,
  type MessageId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FitSheet } from "../../components/ui/FitSheet";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Notice } from "../../components/ui/Notice";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { useThreadAccess } from "../../nostreka/useReading";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  copySentMessage,
  discardCopies,
  restoreIntoEmptyDraft,
  threadDraftIsEmpty,
} from "../../state/restore-sent-message";
import {
  clearThreadComposerError,
  setThreadComposerError,
} from "../../state/thread-composer-error";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useComposerDraft } from "../../state/use-composer-drafts";
import { threadHasQueuedMessages } from "../../state/use-thread-outbox";

function readTarget(ref: ScopedThreadRef, messageId: MessageId): RewindTarget | undefined {
  if (threadHasQueuedMessages(scopedThreadKey(ref.environmentId, ref.threadId))) return undefined;
  return appAtomRegistry.get(environmentThreadDetails.rewindTargetsAtom(ref)).get(messageId);
}

/** Says what going back to before a message takes away, then does it. */
export function EditFromHereSheet({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
}>) {
  const { environmentId, threadId, messageId } = route.params;
  const threadRef = { environmentId, threadId };
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { canOperate } = useThreadAccess(environmentId);
  // What the person is looking at and confirms; the thread can move on under the open sheet.
  const [target] = useState(() => readTarget(threadRef, messageId));
  const canRestoreFiles = target?.files === true;
  // Keeps the targets current while the sheet is open.
  useAtomMount(environmentThreadDetails.rewindTargetsAtom(threadRef));
  const shared = useAtomValue(environmentThreadShells.threadShellsAtom, (threads) => {
    const thread = threads.find(
      (each) => each.environmentId === environmentId && each.id === threadId,
    );
    return thread === undefined || sharesWorktree(thread, threads);
  });
  const revertCheckpoint = useAtomCommand(threadEnvironment.revertCheckpoint, {
    reportFailure: false,
  });
  const [restoreFiles, setRestoreFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const draft = useComposerDraft(scopedThreadKey(environmentId, threadId));
  // While it goes back, the draft is the message itself.
  const occupied = !busy && (draft.text.trim() !== "" || draft.attachments.length > 0);
  const clearDraftFirst = gt`Clear the current draft first.`;

  /** What stops the edit before anything changed, or null once the thread was asked to go back. */
  const editFromHere = async (): Promise<string | null> => {
    const draftKey = scopedThreadKey(environmentId, threadId);
    const changed = gt`This thread changed. Close this and try again.`;
    if (!target || !isSameRewind(readTarget(threadRef, messageId), target)) return changed;
    if (!(await threadDraftIsEmpty(draftKey))) return clearDraftFirst;
    const copied = await settlePromise(() => copySentMessage(environmentId, target.message));
    if (copied._tag === "Failure") {
      return (
        errorDisplayMessage(squashAtomCommandFailure(copied), m) ??
        gt`A file of this message could not be read.`
      );
    }
    if (!isSameRewind(readTarget(threadRef, messageId), target)) {
      await discardCopies(copied.value.attachments);
      return changed;
    }
    // Saved before the history goes, so the words exist in at least one place throughout.
    const saved = await settlePromise(() => restoreIntoEmptyDraft(draftKey, copied.value));
    if (saved._tag === "Failure") return gt`Could not save the draft. The thread did not change.`;
    if (!saved.value) {
      await discardCopies(copied.value.attachments);
      return clearDraftFirst;
    }

    clearThreadComposerError(draftKey);
    const outcome: RewindOutcome = threadHasQueuedMessages(draftKey)
      ? { _tag: "Changed" }
      : await rewindThread({
          registry: appAtomRegistry,
          environmentId,
          threadId,
          threadAtom: environmentThreadDetails.quietThreadAtom(threadRef),
          target,
          restoreFiles: restoreFiles && canRestoreFiles && !shared,
          commandId: CommandId.make(uuidv4()),
          revertCheckpoint,
        });
    // The sheet may be gone by now; the message box is where the words are.
    if (outcome._tag === "Changed") {
      setThreadComposerError(
        draftKey,
        gt`The thread changed meanwhile, so it didn’t go back. The message is in your draft.`,
      );
    } else if (outcome._tag === "Failed") {
      const reason = errorDisplayMessage(outcome.error, m);
      setThreadComposerError(
        draftKey,
        reason
          ? gt`Couldn’t go back. The message is in your draft. ${{ reason }}`
          : gt`Couldn’t go back. The message is in your draft.`,
      );
    } else if (outcome._tag === "Unconfirmed") {
      setThreadComposerError(
        draftKey,
        gt`The computer didn’t confirm going back. Check the thread before you send.`,
      );
    } else if (outcome.unrestored.length > 0) {
      setThreadComposerError(
        draftKey,
        gt`Files stayed as they are in ${{ repositories: outcome.unrestored.join(", ") }}.`,
      );
    }
    return null;
  };

  const confirm = async () => {
    setBusy(true);
    setProblem(null);
    const stopped = await editFromHere();
    if (stopped === null && navigation.isFocused()) return navigation.goBack();
    setBusy(false);
    setProblem(stopped);
  };

  return (
    <FitSheet
      header={<SheetHeader title={gt`Edit from here`} onClose={() => navigation.goBack()} />}
      footer={
        <Button
          label={gt`Edit from here`}
          tone="danger"
          fullWidth
          loading={busy}
          disabled={busy || occupied || !canOperate}
          onPress={() => void confirm()}
        />
      }
    >
      <View className="gap-2 px-1">
        <Text textRole="body" className="text-foreground">
          {gt`This message and everything after it will disappear from the thread.`}
        </Text>
        <Text textRole="body" className="text-foreground-muted">
          {gt`Its text and attachments go back to the message box. Files on the computer stay as they are.`}
        </Text>
      </View>
      {canRestoreFiles && !shared ? (
        <ListSection>
          <ListToggleRow
            label={gt`Also restore files on the computer`}
            description={gt`Puts them back to how they were before this message. This undoes your own later edits too.`}
            value={restoreFiles}
            disabled={busy}
            onValueChange={setRestoreFiles}
          />
        </ListSection>
      ) : null}
      {problem !== null ? (
        <Notice tone="danger" message={problem} />
      ) : occupied ? (
        <Notice message={clearDraftFirst} />
      ) : null}
    </FitSheet>
  );
}
