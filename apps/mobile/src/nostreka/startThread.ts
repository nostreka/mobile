import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  ThreadId,
  type EnvironmentId,
  type ModelSelection,
  type RuntimeMode,
  type TaskComplexity,
} from "@t3tools/contracts";
import { trimMessageText } from "@t3tools/shared/model";
import type { useGT } from "gt-react-native";
import * as Dialog from "../components/ui/Dialog";
import type { TurnCommandMetadata } from "../lib/commandMetadata";
import { abortComposerDraftOperations } from "../state/composerDraftOperations";
import { enqueueThreadOutboxMessage } from "../state/thread-outbox";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  scheduleUnusedComposerAttachmentCleanup,
} from "../state/use-composer-drafts";
import { nostrekaTetClient } from "./tetClient";

/**
 * Starts a thread in a Space with the draft's message. Null, with the draft untouched, when it is
 * empty or could not start. `clearDraft` empties it once the caller shows the thread.
 */
export async function startDraftThread(
  {
    draftKey,
    environmentId,
    spaceId,
    metadata,
    model,
    mode,
    autoTier,
  }: {
    readonly draftKey: string;
    readonly environmentId: EnvironmentId;
    readonly spaceId: string;
    readonly metadata: TurnCommandMetadata;
    readonly model: ModelSelection;
    readonly mode: RuntimeMode;
    readonly autoTier?: TaskComplexity;
  },
  gt: ReturnType<typeof useGT>,
) {
  const current = getComposerDraftSnapshot(draftKey);
  const text = trimMessageText(current.text);
  if (!text && !current.attachments.length) return null;
  const messageId = MessageId.make(metadata.messageId);
  let threadId = ThreadId.make(metadata.threadId);
  if (spaceId !== "personal") {
    try {
      threadId = ThreadId.make(await nostrekaTetClient.reserveThread(environmentId, spaceId));
    } catch {
      Dialog.alert(
        gt`Could not start in this Space`,
        gt`Tet did not confirm the Space. Your draft is still here.`,
      );
      return null;
    }
  }
  try {
    await enqueueThreadOutboxMessage({
      environmentId,
      threadId,
      messageId,
      commandId: CommandId.make(metadata.commandId),
      text,
      attachments: current.attachments,
      context: current.context,
      modelSelection: model,
      runtimeMode: mode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      creation: {
        ...(autoTier ? { routedComplexity: autoTier } : {}),
        projectId: null,
        workspaceMode: "local",
        branch: null,
        worktreePath: null,
      },
      createdAt: metadata.createdAt,
    });
  } catch {
    Dialog.alert(gt`Could not queue task`, gt`The task could not be saved to the outbox.`);
    return null;
  }
  const clearDraft = () => {
    abortComposerDraftOperations(draftKey);
    const latest = getComposerDraftSnapshot(draftKey);
    if (latest.text !== current.text || latest.attachments !== current.attachments) return;
    clearComposerDraftContent(draftKey, {
      clearModelSelection: true,
      clearWorkspaceSelection: true,
      deferAttachmentCleanup: true,
    });
    scheduleUnusedComposerAttachmentCleanup(current.attachments);
  };
  return { threadId, messageId, clearDraft };
}
