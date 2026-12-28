import { useAtomValue } from "@effect/atom-react";
import { sendEntersTimeline } from "@t3tools/client-runtime/state/composer-dispatch";
import type { WaitingSteer } from "@t3tools/client-runtime/state/thread-workflows";
import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadAccess } from "../../nostreka/useReading";
import { acknowledgedThreadMessagesAtom } from "../../state/acknowledged-thread-messages";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { environmentThreadDetails } from "../../state/threads";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import {
  retryingQueuedMessageIdsAtom,
  useThreadOutboxMessages,
} from "../../state/use-thread-outbox";

const NO_STEERS_ATOM = Atom.make<ReadonlyArray<WaitingSteer>>([]);
const NO_WORKFLOW_ATOM = Atom.make(null);

/**
 * Messages that stay by the composer until the agent reads them: what the server holds unread,
 * then what is on its way there. Offline, unsent messages wait in the thread instead.
 */
export function useWaitingMessages(ref: ScopedThreadRef | null): {
  readonly steers: ReadonlyArray<WaitingSteer>;
  readonly sending: ReadonlyArray<QueuedThreadMessage>;
  readonly messageIds: ReadonlySet<MessageId>;
} {
  const steers = useAtomValue(
    ref === null ? NO_STEERS_ATOM : environmentThreadDetails.waitingSteersAtom(ref),
  );
  const workflow = useAtomValue(
    ref === null ? NO_WORKFLOW_ATOM : environmentThreadDetails.queueWorkflowAtom(ref),
  );
  const { live } = useThreadAccess(ref?.environmentId);
  const outbox = useThreadOutboxMessages();
  const retrying = useAtomValue(retryingQueuedMessageIdsAtom);
  const acknowledged = useAtomValue(acknowledgedThreadMessagesAtom);
  const projected = useQuietThreadStructure(ref)?.projection.messages;
  const key = ref === null ? null : scopedThreadKey(ref.environmentId, ref.threadId);
  const queued = key === null ? [] : (outbox[key] ?? []);
  const sending = [
    ...acknowledged.filter(
      (message) =>
        scopedThreadKey(message.environmentId, message.threadId) === key &&
        !queued.some(({ messageId }) => messageId === message.messageId),
    ),
    // One that failed goes back to the thread, where it can be edited.
    ...queued.filter((message) => !message.unconfirmed && !retrying[message.messageId]),
  ].filter(
    (message) =>
      message.creation === undefined &&
      !projected?.some(({ id }) => id === message.messageId) &&
      !sendEntersTimeline({
        running: workflow?.activeRun != null,
        dispatchMode: message.dispatchMode ?? "auto",
        isConnected: live,
        steersWaitUnread: workflow?.steersWaitUnread === true,
      }),
  );
  return {
    steers,
    sending,
    messageIds: new Set([...steers, ...sending].map(({ messageId }) => messageId)),
  };
}
