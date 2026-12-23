import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSharedValue } from "react-native-reanimated";
import { brandHeading } from "../components/brandAssets";
import { ComposerAttachmentStrip } from "../components/ComposerAttachmentStrip";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { SymbolView } from "../components/ui/AppSymbol";
import { ComposerAttachmentButton } from "../features/threads/ComposerAttachmentButton";
import { useOpenLinkedThread } from "../features/threads/useOpenLinkedThread";
import {
  pickComposerFiles,
  pickComposerMedia,
  type ComposerMediaSource,
  type DraftComposerAttachment,
} from "../lib/composerImages";
import { loadResizeImageAttachments } from "../state/preferences";
import { useWorkspaceBackNavigation } from "../features/layout/workspace/useAndroidWorkspaceNavigation";
import { useDelayedStatus } from "../lib/useDelayedStatus";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "../state/atom-registry";
import { notificationRequestAtom, tetHelperRequestAtom } from "../state/threads";
import { Landscape, TRAVEL, useLandscapeColors } from "./Landscape";
import { TetAvatar, workingTopic } from "./TetAvatar";
import {
  backgroundConsultations,
  conversationRows,
  isTetOutage,
  isTetRejection,
  leavesByItself,
  matterNeedsReply,
  nostrekaTetClient as tet,
  type TetContactFollow,
  type TetContactQuestion,
  type TetMatter,
  type TetThreadRef,
} from "./tetClient";
import { QuestionForm, useQuestionDraft } from "./QuestionForm";
import { Action, styles } from "./TetControls";
import { TetFollowUp } from "./TetFollowUp";
import { TetConsultation, TetHelperReply } from "./TetHelperReply";
import { TetHelpers } from "./TetHelpers";
import { TetIntegrationCard } from "./TetIntegrationCard";
import { useGuidanceCards } from "./GuidanceCards";
import { TetMessage } from "./TetMessage";
import { TET_CONTACT_KEY } from "./offlineWindow";
import { OFFLINE_SHOW_DELAY_MS, useCacheLabel, useOfflineWindow } from "./useReading";
import { useConnectSession } from "./useConnectSession";

function TetQuestion({
  request,
  focused,
  threadId,
  disabled,
}: {
  request: TetContactQuestion;
  focused: boolean;
  threadId: string;
  disabled: boolean;
}) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const [hidden, setHidden] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const draft = useQuestionDraft(request);
  const respond = async (
    response: { answers: NonNullable<typeof draft.answers> } | { dismiss: true },
  ) => {
    if (sending || disabled) return;
    setSending(true);
    setFailed(false);
    try {
      await tet.respondTet({ targetThreadId: threadId, requestId: request.id, ...response });
      tet.setAnswer(request.id, null);
      setHidden(true);
    } catch {
      setSending(false);
      setFailed(true);
    }
  };
  if (hidden) return <Action label={gt`Show question`} onPress={() => setHidden(false)} />;
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.quiet,
          borderColor: colors.question,
          borderWidth: 1,
        },
      ]}
    >
      {dismissing ? (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.text, fontWeight: "600" }}>
            {draft.questions.length > 1
              ? gt`Dismiss all questions?`
              : gt`Dismiss without answering?`}
          </Text>
          <View style={styles.buttons}>
            <Button
              tone="primary"
              label={gt({ context: "returns to the question instead of dismissing it" })`Back`}
              onPress={() => setDismissing(false)}
            />
            <Button
              tone="outline"
              label={gt({ context: "dismisses a question without an answer" })`Dismiss`}
              disabled={disabled || sending}
              onPress={() => void respond({ dismiss: true })}
            />
          </View>
        </>
      ) : (
        <QuestionForm
          request={request}
          draft={draft}
          focused={focused}
          disabled={disabled || sending}
          ready={!!draft.answers}
          sendLabel={gt`Send answer`}
          onSend={(answers) => void respond({ answers })}
        >
          {request.dismissible ? (
            <Button
              tone="outline"
              label={gt`Dismiss question`}
              disabled={disabled || sending}
              onPress={() => setDismissing(true)}
            />
          ) : null}
          <Action label={gt`Hide`} onPress={() => setHidden(true)} />
        </QuestionForm>
      )}
      {failed ? (
        <Text style={{ color: colors.danger }}>{gt`Could not send your answer.`}</Text>
      ) : null}
    </View>
  );
}

function useActivityLabel(activity: string | undefined) {
  const gt = useGT();
  const labels: Record<string, string> = {
    queued: gt`Queued…`,
    starting: gt`Starting…`,
    preparing: gt`Preparing…`,
    sending: gt`Sending to Tet…`,
    replying: gt`Preparing a reply…`,
    web_search: gt`Searching the web…`,
    ask_memory: gt`Checking memory…`,
    start_work: gt`Starting a job…`,
    checking: gt`Checking details…`,
    waiting: gt`Waiting…`,
  };
  const working = gt`Working`;
  return !activity || activity === "running" ? working : (labels[activity] ?? activity);
}

const matterOf = (matters: readonly TetMatter[], { environmentId, threadId }: TetThreadRef) =>
  matters.find(
    ({ thread }) => thread?.environmentId === environmentId && thread.threadId === threadId,
  );

export function TetScreen({
  route,
}: StaticScreenProps<{ messageId: string; request: string } | undefined>) {
  const jump = route.params;
  const { catalog, contact, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const verified = useOfflineWindow().environments.get(TET_CONTACT_KEY);
  const connected = useConnectSession().phase === "connected";
  const cacheLabel = useCacheLabel(verified?.lastVerifiedAtMs);
  const navigation = useNavigation();
  const back = useWorkspaceBackNavigation();
  const follow = useRef<TetContactFollow | null>(null);
  const linked = grant !== "none";
  useFocusEffect(
    useCallback(() => {
      if (!linked) return;
      const subscription = tet.followContact("personal", jump?.messageId);
      follow.current = subscription;
      return () => {
        follow.current = null;
        subscription.stop();
      };
    }, [linked, jump]),
  );
  // Only leaving the screen drops a request; a new jump inside it must not.
  useFocusEffect(
    useCallback(
      () => () => {
        appAtomRegistry.set(tetHelperRequestAtom, null);
        if (appAtomRegistry.get(notificationRequestAtom)?.kind.startsWith("tet-")) {
          appAtomRegistry.set(notificationRequestAtom, null);
        }
      },
      [],
    ),
  );
  const gt = useGT();
  const colors = useLandscapeColors();
  const { bottom, left, right } = useSafeAreaInsets();
  const scroll = useSharedValue(0);
  const draft = useSyncExternalStore(tet.subscribeDrafts, tet.getDraft);
  const { text, attachments = [], pending, rejected } = draft;
  const sending = useSyncExternalStore(tet.subscribeDrafts, tet.isSending);
  const draftsReady = useSyncExternalStore(tet.subscribeDrafts, tet.draftsReady);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const denied = contact.status === "denied";
  const live = connected && grant === "online" && contact.status === "live";
  const expired = !verified || verified.expired;
  const page = linked && !denied && !expired ? contact.page : null;
  const lost = useDelayedStatus("tet", live ? null : true, OFFLINE_SHOW_DELAY_MS) === true && !live;
  const closed = !page || page.readOnly || page.archived === true;
  const disabled = !live || busy || closed;
  const run = async (operation: () => Promise<unknown>) => {
    if (disabled) return;
    setBusy(true);
    setError(null);
    try {
      await operation();
    } catch (error) {
      setError(
        isTetRejection(error)
          ? gt`Tet rejected this request.`
          : gt`Could not confirm the action. Try again.`,
      );
    }
    setBusy(false);
  };
  const list = useRef<LegendListRef>(null);
  const activity = useActivityLabel(page?.activity);
  const openLinkedThread = useOpenLinkedThread();
  const [helpers, setHelpers] = useState<{
    target?: string;
    focused?: boolean;
    background?: ReadonlySet<string>;
  } | null>(null);
  const [followUp, setFollowUp] = useState<TetMatter | null>(null);
  const openThread = (thread: TetThreadRef) => {
    setHelpers(null);
    openLinkedThread(thread);
  };
  const attach = async (
    pick: (options: { existingCount: number; resizeImages: boolean }) => Promise<{
      attachments: ReadonlyArray<DraftComposerAttachment>;
      error: string | null;
    }>,
  ) => {
    const resizeImages = await loadResizeImageAttachments();
    const existingCount = tet.getDraft().attachments?.length ?? 0;
    const { attachments: added, error } = await pick({ existingCount, resizeImages });
    if (added.length) {
      await tet.addAttachments(added).catch(() => setError(gt`Could not save the draft.`));
    }
    if (error) Dialog.alert(gt`Could not attach file`, error);
  };
  const pickMedia = (source: ComposerMediaSource) =>
    attach((options) =>
      pickComposerMedia({ ...options, source, maxVideoBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES }),
    );
  const pickFiles = () =>
    attach(async (options) => {
      const { files, error } = await pickComposerFiles({
        ...options,
        maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
      });
      return { attachments: files, error };
    });
  const send = () => {
    void list.current?.scrollToEnd({ animated: true });
    if (!live) {
      setError(null);
      return tet.queueDraft(uuidv4).catch(() => setError(gt`Could not save the draft.`));
    }
    return run(() =>
      tet.sendDraft(page?.running === true, uuidv4).catch((error) => {
        // The message stays below the conversation and leaves by itself.
        if (!isTetOutage(error)) throw error;
      }),
    );
  };
  const keepDraft = () => {
    setError(null);
    setFollowUp(null);
    if (pending)
      void tet.dismissPending(pending).catch(() => setError(gt`Could not save the draft.`));
  };
  const status = !linked
    ? gt`Connect to give this device access to Tet.`
    : denied
      ? gt`Access denied`
      : !live && (!lost || (contact.status === "connecting" && grant === "online"))
        ? gt`Connecting…`
        : expired
          ? gt`Reconnect to refresh`
          : !live
            ? cacheLabel
            : page?.readOnly || page?.archived
              ? gt`Read only`
              : page?.running
                ? activity
                : gt`Live`;
  const name = "Tet";
  const targetRun = page?.running ? page.steerRunId : null;
  const threadId = page?.ref?.threadId;
  const helpersDisabled = disabled || !contact.workReady || !draftsReady;
  const answering = threadId && followUp ? { threadId, matter: followUp } : null;
  const target = useAtomValue(notificationRequestAtom);
  const requestId =
    live &&
    target?.kind.startsWith("tet-") &&
    target.environmentId === page?.ref?.environmentId &&
    target.threadId === threadId
      ? target.requestId
      : undefined;
  const guidance = useGuidanceCards({ page, live: live && !closed });
  const rows = page ? conversationRows(page, contact.matters, catalog?.integrationActions) : [];
  const background =
    live && page && contact.workReady ? backgroundConsultations(page, contact.matters) : [];
  const topic = (background.length === 1 && background[0]?.title) || String(background.length);
  const jumpIndex = jump ? rows.findIndex((row) => row.id === jump.messageId) : -1;
  const jumping = jump && live && jumpIndex >= 0;
  const waiting = page ? contact.matters.filter(matterNeedsReply).length : 0;
  const working = page
    ? contact.matters.filter(
        (matter) => !matter.consultation && matter.state === "working" && !matter.stopping,
      ).length
    : 0;
  const card =
    requestId && contact.workReady
      ? contact.matters.find((matter) => matter.request?.id === requestId)?.id
      : undefined;
  const questions = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const opened = useRef<typeof target>(null);
  useFocusEffect(
    useCallback(() => {
      if (!card || !target || opened.current === target) return;
      opened.current = target;
      setHelpers({ target: card, focused: true });
    }, [card, target]),
  );
  const helperRequest = useAtomValue(tetHelperRequestAtom);
  const { workReady, matters } = contact;
  useFocusEffect(
    useCallback(() => {
      if (!helperRequest || !workReady) return;
      const { thread } = helperRequest;
      appAtomRegistry.set(tetHelperRequestAtom, null);
      setHelpers({ target: thread && matterOf(matters, thread)?.id, focused: true });
    }, [helperRequest, workReady, matters]),
  );
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, backgroundColor: colors.paper, paddingLeft: left, paddingRight: right }}
    >
      <Landscape scroll={scroll}>
        <Pressable
          style={styles.action}
          accessibilityLabel={gt`Threads`}
          accessibilityRole="button"
          onPress={back}
        >
          <SymbolView name="sidebar.left" size={20} tintColor={colors.text} />
        </Pressable>
        <TetAvatar
          waiting={!!page?.requests.length}
          running={page?.running}
          topic={page?.presence?.topic}
          job={page ? workingTopic(contact.matters) : undefined}
          failed={!!page?.presence?.failed}
          typing={text.trim().length > 0}
          offline={linked && !denied && lost}
          size={34}
        />
        <Pressable
          style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
          disabled={!background.length}
          accessibilityRole={background.length ? "button" : "header"}
          onPress={() =>
            setHelpers(
              background.length === 1
                ? { target: background[0]!.id }
                : { background: new Set(background.map((matter) => matter.id)) },
            )
          }
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text
              style={[brandHeading, { color: colors.text, fontSize: 16.25, letterSpacing: -0.52 }]}
            >
              {name}
            </Text>
            {background.length && (page?.running || page?.readOnly || page?.archived) ? (
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 12, flexShrink: 1 }}>
                {status}
              </Text>
            ) : null}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 3 }}>
            <Text
              numberOfLines={1}
              style={{
                color: colors.night ? "#f3f6ff" : "#243d61",
                fontSize: 11.75,
                flexShrink: 1,
              }}
            >
              {background.length ? gt`In the background · ${{ topic }}` : status}
            </Text>
            {background.length ? (
              <SymbolView name="chevron.down" size={11} tintColor={colors.text} />
            ) : null}
          </View>
        </Pressable>
        {linked ? (
          <Pressable
            style={styles.action}
            accessibilityLabel={gt`Memory`}
            accessibilityRole="button"
            onPress={() => navigation.navigate("TetMemory")}
          >
            <SymbolView name="brain" size={20} tintColor={colors.text} />
          </Pressable>
        ) : null}
        {linked ? (
          <Pressable
            style={styles.action}
            accessibilityLabel={gt`Reminders`}
            accessibilityRole="button"
            onPress={() => navigation.navigate("TetReminders")}
          >
            <SymbolView name="calendar.badge.clock" size={20} tintColor={colors.text} />
          </Pressable>
        ) : null}
      </Landscape>
      {!linked || denied ? (
        <View style={{ paddingTop: TRAVEL }}>
          <Action
            label={gt`Nostreka Connect`}
            onPress={() => navigation.navigate("ConnectOnboarding")}
          />
        </View>
      ) : null}
      {jump && live && jumpIndex < 0 ? (
        <Text
          style={{ paddingTop: TRAVEL, color: colors.danger }}
        >{gt`Source temporarily unavailable.`}</Text>
      ) : null}
      <AnimatedLegendList
        renderScrollComponent={NativeScrollView}
        key={jumping ? jump.request : page ? "contact" : "connecting"}
        ref={list}
        initialScrollAtEnd={!jumping}
        initialScrollIndex={jumping ? { index: jumpIndex, viewOffset: TRAVEL + 12 } : undefined}
        maintainScrollAtEnd
        maintainVisibleContentPosition
        ListFooterComponent={guidance.proposals ? <>{guidance.proposals}</> : null}
        extraData={{
          disabled,
          helpersDisabled,
          live,
          colors,
          guidance,
          eventFiles: contact.eventFiles,
        }}
        keyExtractor={(item) => item.id}
        data={rows}
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: TRAVEL + 14,
          paddingBottom: 12,
        }}
        sharedValues={{ scrollOffset: scroll }}
        ListHeaderComponent={
          page?.hasOlder ? (
            <Action
              label={gt`Load older messages`}
              disabled={!live || contact.loadingOlder}
              onPress={() => follow.current?.older()}
            />
          ) : undefined
        }
        renderItem={({ item }) =>
          "consultation" in item ? (
            <TetConsultation
              matter={item.consultation}
              disabled={!live}
              openThread={() => item.consultation.thread && openThread(item.consultation.thread)}
              showHelper={() => setHelpers({ target: item.consultation.id })}
            />
          ) : "reply" in item ? (
            <TetHelperReply
              row={item}
              threadId={threadId ?? ""}
              offline={!live}
              disabled={helpersDisabled}
              followUp={() => setFollowUp(item.matter)}
              openThread={() => item.matter.thread && openThread(item.matter.thread)}
              showHelper={() => setHelpers({ target: item.matter.id })}
            />
          ) : "action" in item ? (
            <TetIntegrationCard action={item.action} disabled={disabled} />
          ) : (
            <View
              style={
                item.id === jump?.messageId
                  ? { backgroundColor: colors.surface, borderRadius: 12, padding: 8 }
                  : undefined
              }
            >
              {item.guidance ? null : (
                <TetMessage
                  openThread={openThread}
                  message={item}
                  files={item.eventId ? contact.eventFiles[item.eventId] : undefined}
                  live={live}
                >
                  {item.queuedRunId ? (
                    <Action
                      label={gt`Cancel queued message`}
                      disabled={disabled}
                      onPress={() =>
                        void run(() => tet.cancelQueuedTet(item.queuedRunId!, item.id))
                      }
                    />
                  ) : null}
                </TetMessage>
              )}
              {guidance.cards.get(item.id)}
            </View>
          )
        }
      />
      {helpers && threadId ? (
        <TetHelpers
          matters={
            helpers.background
              ? contact.matters.filter(
                  (matter) => helpers.background?.has(matter.id) && matter.thread,
                )
              : contact.matters
          }
          target={helpers.target}
          focused={helpers.focused === true}
          threadId={threadId}
          disabled={helpersDisabled}
          openThread={openThread}
          onClose={() => setHelpers(null)}
        />
      ) : null}
      {page && contact.matters.length ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setHelpers({})}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            minHeight: 44,
            paddingHorizontal: 20,
          }}
        >
          <Text style={{ color: colors.text, fontWeight: "600" }}>{gt`Helpers`}</Text>
          {waiting ? (
            <Text style={{ color: colors.question, fontWeight: "600" }}>
              {gt`Waiting for you · ${{ count: waiting }}`}
            </Text>
          ) : null}
          {working ? (
            <Text style={{ color: colors.accent }}>{gt`In progress · ${{ count: working }}`}</Text>
          ) : null}
        </Pressable>
      ) : null}
      {draftsReady && threadId && page?.requests.length ? (
        <ScrollView
          ref={questions}
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: "42%", flexGrow: 0 }}
        >
          {page.requests.map((request) => {
            const focused = request.id === requestId;
            return (
              <View
                key={JSON.stringify([threadId, request, focused])}
                onLayout={
                  focused
                    ? (event) => {
                        if (opened.current === target) return;
                        opened.current = target;
                        questions.current?.scrollTo({
                          y: event.nativeEvent.layout.y,
                          animated: false,
                        });
                      }
                    : undefined
                }
              >
                <TetQuestion
                  threadId={threadId}
                  request={request}
                  focused={focused}
                  disabled={disabled}
                />
              </View>
            );
          })}
        </ScrollView>
      ) : null}
      {error || rejected ? (
        <Text style={{ color: colors.danger, paddingHorizontal: 16 }}>
          {error ?? gt`Tet rejected this request.`}
        </Text>
      ) : null}
      {linked && !denied && pending && !busy && !sending ? (
        <View style={{ paddingHorizontal: 16 }}>
          <Text numberOfLines={2} style={{ color: colors.muted }}>
            {live || !leavesByItself(draft)
              ? gt`Delivery unconfirmed · ${{ message: pending.text }}`
              : gt`Waiting to send · ${{ message: pending.text }}`}
          </Text>
          <View style={[styles.actions, { flexWrap: "wrap" }]}>
            {live ? (
              <Action
                label={gt`Check delivery`}
                disabled={disabled}
                onPress={() =>
                  void run(async () => {
                    if (!(await tet.checkDelivery())) setError(gt`No delivery confirmation yet.`);
                  })
                }
              />
            ) : null}
            {pending.offline === "waiting" ? (
              <Action label={gt`Edit`} onPress={keepDraft} />
            ) : (
              <Action
                label={gt`Keep draft`}
                onPress={() =>
                  void Dialog.confirm({
                    title: gt`Stop retrying this message?`,
                    message: gt`Your current draft will stay here. Tet may already have received the message. Sending it again could create a duplicate.`,
                    confirmText: gt`Keep draft`,
                    onConfirm: keepDraft,
                  })
                }
              />
            )}
          </View>
        </View>
      ) : null}
      {draftsReady && linked && !denied && !answering && attachments.length ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 6 }}>
          <ComposerAttachmentStrip
            attachments={attachments}
            onRemove={(id) => tet.removeAttachment(id)}
          />
        </View>
      ) : null}
      {draftsReady && linked && !denied && answering ? (
        <TetFollowUp
          key={answering.matter.id}
          matter={answering.matter}
          current={contact.matters.find((matter) => matter.id === answering.matter.id)}
          threadId={answering.threadId}
          disabled={helpersDisabled}
          // The person may have opened another helper while this one was sending.
          onClose={() => setFollowUp((open) => (open === answering.matter ? null : open))}
        />
      ) : draftsReady && linked && !denied ? (
        <View
          style={[
            styles.actions,
            {
              marginBottom: Math.max(bottom, 8),
              marginHorizontal: 11,
              marginTop: 7,
              backgroundColor: colors.quiet,
              borderWidth: 1,
              borderRadius: 24,
              borderColor: colors.rim,
              paddingRight: 10,
              boxShadow: "0 3px 15px #1b30520c",
            },
          ]}
        >
          <ComposerAttachmentButton supportsFiles onPickMedia={pickMedia} onPickFiles={pickFiles} />
          <TextInput
            multiline
            placeholder={gt`Message Tet`}
            placeholderTextColor={colors.muted}
            value={text}
            onChangeText={(value) => tet.setText(value)}
            style={[styles.input, { flex: 1, color: colors.text }]}
          />
          {targetRun ? (
            <Action
              label={gt`Stop`}
              disabled={disabled}
              onPress={() => void run(() => tet.stopTet(targetRun))}
            />
          ) : null}
          <Action
            label={
              live && pending && !busy && !sending
                ? gt`Retry`
                : live && page?.running
                  ? gt`Queue`
                  : gt`Send`
            }
            disabled={
              busy || sending || closed || (pending ? !live : !text.trim() && !attachments.length)
            }
            onPress={() => void send()}
          />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
