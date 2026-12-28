import { NOSTREKA_NAME } from "../../components/brandAssets";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import {
  makeQueuedRunsAtom,
  queuedRunEditBlockedReason,
} from "@t3tools/client-runtime/queued-run-edit";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { isOwnMessage, withdrawQueuedMessage } from "@t3tools/client-runtime/state/own-messages";
import { queuedRunMoves, type WaitingSteer } from "@t3tools/client-runtime/state/thread-workflows";
import {
  resolveUserMessagePresentation,
  withoutVoiceReferences,
} from "@t3tools/client-runtime/user-message";
import {
  type ChatAttachment,
  type EnvironmentId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { Image } from "expo-image";
import * as Haptics from "expo-haptics";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useAssetUrl } from "../../state/assets";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import { useMissingWorkspace } from "./useThreadWorkspace";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useThreadAccess } from "../../nostreka/useReading";
import { assetImageSource } from "../../lib/assetImageSource";
import { appAtomRegistry } from "../../state/atom-registry";
import { beginQueuedRunEdit, useQueuedRunEdit } from "../../state/queued-run-edit";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { copySentMessage, discardCopies } from "../../state/restore-sent-message";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { offerWithdrawnMessage } from "../../state/withdrawn-message";
import {
  REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL,
  buildCancelQueuedRunCommand,
  resolveThreadQueueRowControls,
} from "./threadQueueControlPresentation";
import { useWaitingMessages } from "./useWaitingMessages";
import { WithdrawnMessageNotice } from "./WithdrawnMessageNotice";

const REMOVE_ACTION_WIDTH = 76;
const THUMBNAIL_LIMIT = 3;
const EMPTY_QUEUED_COUNT_ATOM = Atom.make(0).pipe(
  Atom.withLabel("mobile-thread-queue-count:empty"),
);

type QueueTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
type QueueAction = "steer" | "edit" | "moveUp" | "moveDown" | "remove";

function useThreadQueueWorkflow(target: QueueTarget) {
  return useAtomValue(environmentThreadDetails.queueWorkflowAtom(target));
}

export function useThreadQueuedCount(target: QueueTarget | null) {
  return useAtomValue(
    target === null ? EMPTY_QUEUED_COUNT_ATOM : environmentThreadDetails.queuedCountAtom(target),
  );
}

type QueuedRunMessage = NonNullable<
  NonNullable<ReturnType<typeof useThreadQueueWorkflow>>["queuedRuns"][number]["message"]
>;

/** Who sent a queued message, as its sent form shows it in the thread. */
function QueuedRunSender(props: {
  readonly environmentId: EnvironmentId;
  readonly message: QueuedRunMessage;
}) {
  const gt = useGT();
  const { attribution, scheduledTaskId } = resolveUserMessagePresentation(props.message);
  const senderThreadId = attribution === "agent" ? props.message.senderThreadId : undefined;
  // A linked environment's agent sent it from a thread there.
  const linkedSender = attribution === "agent" ? props.message.linkedSender : undefined;
  const senderShell = useQuietThreadShell(
    linkedSender ?? (senderThreadId ? scopeThreadRef(props.environmentId, senderThreadId) : null),
  );
  const tasks = useEnvironmentQuery(
    scheduledTaskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const sender =
    attribution === "automation"
      ? {
          icon: "calendar.badge.clock" as const,
          label:
            tasks.data?.tasks.find((task) => task.id === scheduledTaskId)?.title ?? gt`Automation`,
        }
      : attribution === "agent"
        ? {
            icon: "bubble.left.and.bubble.right" as const,
            label: senderShell?.title.trim() || linkedSender?.title.trim() || gt`Agent`,
          }
        : attribution === "t3code"
          ? { icon: null, label: gt`Sent by Nostreka AI` }
          : null;
  if (sender === null) return null;
  return (
    <View className="flex-row items-center gap-1">
      {sender.icon ? (
        <SymbolView
          name={sender.icon}
          size={11}
          weight="medium"
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      ) : null}
      <Text
        numberOfLines={1}
        className="min-w-0 shrink font-t3-medium text-2xs text-foreground-muted"
      >
        {sender.label}
      </Text>
    </View>
  );
}

/** The agent may already have these, so they offer nothing to edit or take back. */
function WaitingMessageRows({ target }: { readonly target: QueueTarget }) {
  const gt = useGT();
  const { steers, sending } = useWaitingMessages(target);
  const row = (message: WaitingSteer | QueuedThreadMessage, state: string) => {
    const { displayText } = resolveThreadQueueRowControls({
      busy: true,
      canPromoteToSteer: false,
      canSendNow: false,
      text: message.text,
    });
    const title = displayText || (message.attachments.length > 0 ? gt`Attachments` : "");
    return (
      <View
        key={message.messageId}
        accessible
        className="mx-5 min-h-14 justify-center gap-0.5 border-b border-border py-2.5"
      >
        <Text numberOfLines={1} className="font-t3-medium text-2xs text-foreground-muted">
          {state}
        </Text>
        <Text numberOfLines={1} className="text-sm text-foreground">
          {title}
        </Text>
      </View>
    );
  };
  return (
    <>
      {steers.map((steer) =>
        row(
          { ...steer, text: withoutVoiceReferences(steer.text, steer.context, steer.attachments) },
          gt`Waiting for the agent`,
        ),
      )}
      {sending.map((message) => row(message, gt`Sending…`))}
    </>
  );
}

export function ThreadQueueSheet({ route }: StaticScreenProps<QueueTarget>) {
  const { live, canOperate } = useThreadAccess(route.params.environmentId);
  const waitingCount = useWaitingMessages(route.params).messageIds.size;
  const navigation = useNavigation();
  const gt = useGT();
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader
          title={gt({ context: "title of the queued messages sheet" })`Queued`}
          onClose={() => navigation.goBack()}
        />
        {live ? (
          <LiveQueue target={route.params} canOperate={canOperate} waitingCount={waitingCount} />
        ) : waitingCount > 0 ? (
          <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1">
            <WaitingMessageRows target={route.params} />
          </ScrollView>
        ) : (
          <View className="flex-1 items-center justify-center">
            <Text className="text-foreground-muted">{gt`Reconnect to refresh`}</Text>
          </View>
        )}
      </View>
    </GestureHandlerRootView>
  );
}

function LiveQueue({
  target,
  canOperate,
  waitingCount,
}: {
  target: QueueTarget;
  canOperate: boolean;
  waitingCount: number;
}) {
  const theme = useUniwindTheme();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const workflow = useThreadQueueWorkflow(target);
  const threadShell = useQuietThreadShell(target);
  const workspaceMissing = useMissingWorkspace(threadShell) !== null;
  const threadKey = scopedThreadKey(target.environmentId, target.threadId);
  const editing = useQueuedRunEdit(threadKey);
  const pendingRequests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(target));
  const editBlockedReason = queuedRunEditBlockedReason(
    {
      openQuestionCount: pendingRequests?.userInputs.length ?? 0,
    },
    m,
  );
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun, "promote queued message");
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun, "remove queued message");
  const reorder = useAtomCommand(threadEnvironment.reorderQueuedRun, "reorder queued message");
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue, "resume queue");
  const resumeHeldQueue = useAtomCommand(threadEnvironment.resumeThreadQueue, {
    label: "resume queue",
    reportFailure: false,
  });
  const [resuming, setResuming] = useState(false);
  const [busyRunId, setBusyRunId] = useState<RunId | null>(null);
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const busyRef = useRef(false);
  const queuedRuns = workflow?.queuedRuns ?? [];
  const movesFor = (index: number) => (canOperate ? queuedRunMoves(queuedRuns, index, m) : []);

  const messageCount = waitingCount + queuedRuns.length;
  const hadQueuedRuns = useRef(messageCount > 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops the navigator once the server-side queue empties after it had runs
  useEffect(() => {
    if (messageCount > 0) {
      hadQueuedRuns.current = true;
      return;
    }
    if (hadQueuedRuns.current) navigation.goBack();
  }, [navigation, messageCount]);

  const act = async (runId: RunId, action: QueueAction, withoutUndo = false) => {
    if (!canOperate || busyRef.current) return;
    const index = queuedRuns.findIndex(({ run }) => run.id === runId);
    if (index < 0) return;
    if (action === "edit") {
      if (editBlockedReason !== null) return;
      const entry = queuedRuns[index]!;
      void Haptics.selectionAsync();
      beginQueuedRunEdit(
        threadKey,
        {
          runId,
          messageId: entry.messageId,
          originalText: entry.text,
          modelSelection: entry.message?.followsThreadSelection
            ? (appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(target))?.projection
                .thread.modelSelection ?? entry.run.modelSelection)
            : entry.run.modelSelection,
          followsThreadSelection: entry.message?.followsThreadSelection === true,
          existingAttachments: entry.attachments,
          ...(entry.context ? { context: entry.context } : {}),
        },
        makeQueuedRunsAtom({
          threadId: target.threadId,
          snapshot: threadEnvironment.snapshotAtom(target.environmentId),
          detailStatus: environmentThreadDetails.statusAtom(target),
          runs: Atom.make(
            (get) => get(environmentThreadDetails.quietThreadAtom(target))?.projection.runs ?? null,
          ),
        }),
      );
      navigation.goBack();
      return;
    }
    const beforeRunId = movesFor(index).find(({ id }) => id === action)?.beforeRunId;
    if (action !== "steer" && action !== "remove" && beforeRunId === undefined) return;
    if (action === "steer" && workspaceMissing) return;
    busyRef.current = true;
    setBusyRunId(runId);
    void Haptics.selectionAsync();
    if (action === "remove") {
      const { message, text, context, attachments } = queuedRuns[index]!;
      // Someone else's words are not the person's to send.
      const isOffered = !withoutUndo && message !== undefined && isOwnMessage(message);
      const outcome = await withdrawQueuedMessage({
        copy: isOffered
          ? () => copySentMessage(target.environmentId, { text, context, attachments })
          : null,
        cancel: () => cancel(buildCancelQueuedRunCommand({ ...target, runId })),
        offer: (copy) => offerWithdrawnMessage(threadKey, copy),
        discard: (copy) => void discardCopies(copy.attachments),
      });
      busyRef.current = false;
      setBusyRunId(null);
      if (outcome._tag === "Unreadable") {
        const reason =
          errorDisplayMessage(outcome.error, m) ?? gt`A file of this message could not be read.`;
        void Dialog.confirm({
          title: gt`Remove without Undo?`,
          message: `${reason}\n\n${gt`If you remove the message now, you can’t bring it back.`}`,
          confirmText: gt({ context: "verb, menu action" })`Remove`,
          destructive: true,
          onConfirm: () => void act(runId, "remove", true),
        });
      }
      return;
    }
    const result =
      beforeRunId !== undefined
        ? await reorder({
            ...target,
            input: { threadId: target.threadId, runId, beforeRunId },
          })
        : workflow?.canSendNow
          ? await resume({ ...target, input: { threadId: target.threadId, runId } })
          : workflow?.activeRun && workflow.canPromoteQueuedRun
            ? await promote({
                ...target,
                input: {
                  threadId: target.threadId,
                  queuedRunId: runId,
                  targetRunId: workflow.activeRun.id,
                },
              })
            : null;
    busyRef.current = false;
    setBusyRunId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        beforeRunId !== undefined
          ? m(msg("Could not save the queued message"))
          : m(msg("Could not send queued message")),
        errorDisplayMessage(error, m) ?? m(msg("Try again.")),
      );
    }
  };

  const content = (
    <ScrollView
      nestedScrollEnabled
      className="flex-1"
      // UIKit must inset content beneath the floating translucent iOS header.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="pb-6"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      <WaitingMessageRows target={target} />
      {workflow?.isHeld && queuedRuns.length > 0 ? (
        <View className="gap-2 px-5 py-3">
          <Text className="text-sm text-foreground-muted">
            <T>Queue paused</T>
          </Text>
          <Button
            label={gt`Resume queue`}
            disabled={!canOperate || workspaceMissing || resuming || busyRunId !== null}
            onPress={async () => {
              if (!canOperate || workspaceMissing || busyRef.current) return;
              busyRef.current = true;
              setResuming(true);
              const result = await resumeHeldQueue({
                ...target,
                input: { threadId: target.threadId },
              });
              busyRef.current = false;
              setResuming(false);
              // A usage limit holds the queue until the composer's Resume thread continues the run.
              if (result._tag === "Failure") {
                if (!isAtomCommandInterrupted(result)) {
                  const error = squashAtomCommandFailure(result);
                  Dialog.alert(
                    gt`Could not resume queue`,
                    errorDisplayMessage(error, m) ?? gt`Try again.`,
                  );
                }
                return;
              }
              armAgentAwarenessLiveActivityForLocalWork({
                environmentId: target.environmentId,
                threadTitle: threadShell?.title ?? "",
                projectTitle:
                  appAtomRegistry.get(environmentServerConfigsAtom).get(target.environmentId)
                    ?.environment.label ?? NOSTREKA_NAME,
              });
            }}
          />
        </View>
      ) : null}
      {editBlockedReason !== null && queuedRuns.length > 0 ? (
        <Text className="px-5 py-3 text-sm text-foreground-muted">{editBlockedReason}</Text>
      ) : null}
      {messageCount === 0 ? (
        <Text className="px-5 pt-6 text-center text-sm text-foreground-muted">
          <T>No messages waiting in this queue.</T>
        </Text>
      ) : null}
      {queuedRuns.map(({ run, text, attachments, context, message }, index) => {
        const controls = resolveThreadQueueRowControls({
          busy: !canOperate || busyRunId !== null,
          canPromoteToSteer:
            !workspaceMissing &&
            (workflow?.canPromoteQueuedRun ?? false) &&
            !queuedRuns[index]!.stopBlocksPromotion &&
            !queuedRuns[index]!.startsOwnTurn,
          canSendNow: !workspaceMissing && workflow?.canSendNow === true,
          editBlocked: editBlockedReason !== null,
          isEditing: editing?.runId === run.id,
          isGuestMessage: context?.guest !== undefined,
          text: withoutVoiceReferences(text, context, attachments),
        });
        const title =
          controls.displayText || (attachments.length > 0 ? gt`Attachments` : gt`Queued message`);
        return (
          <View key={run.id} className="flex-row items-center bg-sheet">
            <QueueRowSwipeable
              enabled={canOperate && busyRunId === null && controls.canDismiss}
              background={theme["--color-sheet"]}
              onRemove={() => void act(run.id, "remove")}
            >
              <View className="mx-5 flex-row items-center border-b border-border">
                <Menu
                  accessibilityLabel={gt`Actions for queued message ${{ number: index + 1 }}`}
                  shouldOpenOnLongPress
                  style={{ flex: 1 }}
                  actions={[
                    ...(workflow?.canPromoteQueuedRun || workflow?.canSendNow
                      ? [
                          {
                            id: "steer",
                            title: gt`Send now`,
                            attributes: { disabled: !controls.canSend },
                            image: "arrow.up",
                          },
                        ]
                      : []),
                    ...movesFor(index).map(({ id, title, beforeRunId }) => ({
                      id,
                      title,
                      image: id === "moveUp" ? "chevron.up" : "chevron.down",
                      attributes: {
                        disabled: resuming || busyRunId !== null || beforeRunId === undefined,
                      },
                    })),
                    {
                      id: "edit",
                      title: gt({ context: "verb, menu action" })`Edit`,
                      attributes: { disabled: !controls.canEdit },
                      image: "pencil",
                    },
                    {
                      id: "remove",
                      title: gt({ context: "verb, menu action" })`Remove`,
                      attributes: { disabled: !controls.canDismiss, destructive: true },
                    },
                  ]}
                  onPressAction={({ nativeEvent }) =>
                    void act(run.id, nativeEvent.event as QueueAction)
                  }
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={title}
                    accessibilityHint={
                      controls.canEdit
                        ? gt`Opens this message in the composer for editing`
                        : (editBlockedReason ?? undefined)
                    }
                    disabled={!controls.canEdit}
                    onPress={() => void act(run.id, "edit")}
                    className="min-h-14 flex-row items-center gap-2.5 py-2.5 active:opacity-70"
                  >
                    <QueueAttachmentThumbnails
                      environmentId={target.environmentId}
                      attachments={attachments}
                      onPressPreview={setPreviewFile}
                    />
                    <View className="min-w-0 flex-1 gap-0.5">
                      {message ? (
                        <QueuedRunSender environmentId={target.environmentId} message={message} />
                      ) : null}
                      <Text
                        className={
                          controls.isEditing
                            ? "text-sm text-foreground-muted"
                            : "text-sm text-foreground"
                        }
                        numberOfLines={1}
                      >
                        {context?.guest === undefined ? null : (
                          <Text className="font-t3-medium text-adaptive-fuchsia-600-300">
                            {`${context.guest.name}  `}
                          </Text>
                        )}
                        {title}
                      </Text>
                    </View>
                    {controls.isEditing ? (
                      <Text className="shrink-0 text-2xs uppercase tracking-wide text-primary">
                        {gt({
                          context: "status badge on the queued message being edited",
                        })`Editing`}
                      </Text>
                    ) : null}
                  </Pressable>
                </Menu>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={m(REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL)}
                  disabled={!controls.canDismiss}
                  onPress={() => void act(run.id, "remove")}
                  className="w-11 shrink-0 items-center justify-center self-stretch active:opacity-70 disabled:opacity-40"
                >
                  <SymbolView name="trash" size={16} tintColorClassName="accent-foreground-muted" />
                </Pressable>
                {workflow?.canPromoteQueuedRun || workflow?.canSendNow ? (
                  // Outside the edit row and full row height, so a near miss never opens the editor.
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Send now, queued message ${{ number: index + 1 }}`}
                    disabled={!controls.canSend}
                    onPress={() => void act(run.id, "steer")}
                    className="shrink-0 justify-center self-stretch pl-1 active:opacity-70 disabled:opacity-40"
                  >
                    <View className="min-h-9 flex-row items-center gap-1.5 rounded-full bg-primary px-4">
                      <SymbolView
                        name="arrow.up"
                        size={13}
                        tintColorClassName="accent-primary-foreground"
                      />
                      <Text className="font-t3-medium text-sm text-primary-foreground">
                        <T>Send now</T>
                      </Text>
                    </View>
                  </Pressable>
                ) : null}
              </View>
            </QueueRowSwipeable>
          </View>
        );
      })}
    </ScrollView>
  );

  return (
    <>
      <ScreenContent>{content}</ScreenContent>
      <WithdrawnMessageNotice
        {...target}
        bottomInset={Math.max(insets.bottom, 16)}
        onUndone={() => navigation.goBack()}
      />
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </>
  );
}

function QueueRowSwipeable(props: {
  readonly enabled: boolean;
  readonly background: string;
  readonly onRemove: () => void;
  readonly children: React.ReactNode;
}) {
  const swipeableRef = useRef<SwipeableMethods | null>(null);
  const gt = useGT();
  return (
    <ReanimatedSwipeable
      ref={swipeableRef}
      enabled={props.enabled}
      friction={2}
      rightThreshold={40}
      overshootRight={false}
      // Require a clearly sideways swipe to avoid competing with sheet scroll.
      failOffsetY={[-12, 12]}
      containerStyle={{ backgroundColor: props.background, flex: 1 }}
      childrenContainerStyle={{ backgroundColor: props.background }}
      onSwipeableOpen={(direction) => {
        // oxlint-disable-next-line typescript/no-unsafe-enum-comparison -- SwipeDirection.RIGHT is the string "right" at runtime, and comparing the literal avoids a runtime import of the enum from the library's internal props module
        if (direction !== "right") return;
        swipeableRef.current?.close();
        props.onRemove();
      }}
      renderRightActions={() => (
        // Screen readers have the row's own button for this.
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ width: REMOVE_ACTION_WIDTH }}
        >
          <Pressable
            disabled={!props.enabled}
            onPress={() => {
              swipeableRef.current?.close();
              props.onRemove();
            }}
            className="flex-1 items-center justify-center bg-danger active:opacity-70 disabled:opacity-40"
          >
            <SymbolView name="trash" size={16} tintColorClassName="accent-danger-foreground" />
            <Text className="pt-1 text-2xs font-t3-medium text-danger-foreground">
              {gt({ context: "verb, menu action" })`Remove`}
            </Text>
          </Pressable>
        </View>
      )}
    >
      {props.children}
    </ReanimatedSwipeable>
  );
}

function QueueAttachmentThumbnails(props: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const images = props.attachments.filter((attachment) => attachment.mimeType.startsWith("image/"));
  const gallery = images.map((attachment) => queueImagePreview(props.environmentId, attachment));
  const shown = images.slice(0, THUMBNAIL_LIMIT);
  const overflow = props.attachments.length - shown.length;
  if (props.attachments.length === 0) return null;
  return (
    <View className="shrink-0 flex-row items-center gap-1">
      {shown.map((attachment) => (
        <QueueAttachmentThumbnail
          key={attachment.id}
          environmentId={props.environmentId}
          attachment={attachment}
          onPress={() =>
            props.onPressPreview({
              ...queueImagePreview(props.environmentId, attachment),
              gallery,
            })
          }
        />
      ))}
      {overflow > 0 ? (
        <View className="h-6 min-w-6 items-center justify-center rounded bg-subtle px-1">
          <Text className="text-2xs tabular-nums text-foreground-muted">
            {shown.length === 0 ? `${overflow}` : `+${overflow}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function queueAttachmentResource(attachment: ChatAttachment) {
  return {
    _tag: "attachment",
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
    disposition: "inline",
  } as const;
}

function queueImagePreview(environmentId: EnvironmentId, attachment: ChatAttachment) {
  const resource = queueAttachmentResource(attachment);
  return {
    kind: "image",
    environmentId,
    resource,
    name: attachment.name,
    mimeType: attachment.mimeType,
    actionsSource: {
      name: attachment.name,
      mimeType: attachment.mimeType,
      environmentId,
      resource,
    },
  } as const;
}

function QueueAttachmentThumbnail(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
  readonly onPress: () => void;
}) {
  const resource = queueAttachmentResource(props.attachment);
  const { uri: url } = useAssetUrl(props.environmentId, resource);
  const gt = useGT();
  return (
    // Its own press target, so tapping an image previews it instead of editing the message.
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={gt`Open ${{ name: props.attachment.name }}`}
      hitSlop={6}
      onPress={props.onPress}
      className="active:opacity-70"
    >
      {url === null ? (
        <View className="h-6 w-6 rounded bg-subtle" />
      ) : (
        <Image
          source={assetImageSource(props.environmentId, resource, url)}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ width: 24, height: 24, borderRadius: 4 }}
          accessibilityIgnoresInvertColors
        />
      )}
    </Pressable>
  );
}
