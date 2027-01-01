import { labeledSpaceName } from "../i18n/spaceName";
import { useNowMinuteMs } from "../lib/clock";
import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import { Pressable, ScrollView, Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSharedValue } from "react-native-reanimated";
import { brandHeading } from "../components/brandAssets";
import type { ComposerEditorHandle } from "../components/ComposerEditor";
import { useComposerBottomInset } from "../components/ComposerSurface";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { SymbolView } from "../components/ui/AppSymbol";
import { useOpenLinkedThread } from "../features/threads/useOpenLinkedThread";
import {
  convertPastedImagesToAttachments,
  pickComposerFiles,
  pickComposerMedia,
  type ComposerMediaSource,
  type DraftComposerAttachment,
} from "../lib/composerImages";
import { loadResizeImageAttachments } from "../state/preferences";
import { useWorkspaceBackNavigation } from "../features/layout/workspace/useAndroidWorkspaceNavigation";
import { useAppActive } from "../lib/appState";
import { useDelayedStatus } from "../lib/useDelayedStatus";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "../state/atom-registry";
import { notificationRequestAtom, tetHelperRequestAtom } from "../state/threads";
import { Landscape, TRAVEL, useLandscapeColors } from "./Landscape";
import { TetAvatar, workingTopic } from "./TetAvatar";
import {
  backgroundConsultations,
  conversationRows,
  isTetRejection,
  matterNeedsReply,
  nostrekaTetClient as tet,
  type TetContactFollow,
  type TetContactMessage,
  type TetContactPage,
  type TetContactQuestion,
  type TetMatter,
  type TetOutgoing,
  type TetThreadRef,
  tetWaiting,
} from "./tetClient";
import { QuestionForm, useQuestionDraft } from "./QuestionForm";
import { SettledRequestNotice } from "./SettledRequestNotice";
import { TetWaitingRow } from "./TetWaiting";
import { sendAgain, withdrawQueued } from "./TetAttachment";
import { TetComposer } from "./TetComposer";
import { Action, styles } from "./TetControls";
import { TetFollowUp } from "./TetFollowUp";
import { TetConsultation, TetHelperReply } from "./TetHelperReply";
import { TetHelpers } from "./TetHelpers";
import { TetCollectionCard } from "./TetCollectionCard";
import { TetIntegrationCard } from "./TetIntegrationCard";
import { useGuidanceCards } from "./GuidanceCards";
import { TetMessage } from "./TetMessage";
import { TetOutboxMessage } from "./TetOutbox";
import { TET_CONTACT_KEY } from "./offlineWindow";
import { OFFLINE_SHOW_DELAY_MS, useCacheLabel, useOfflineWindow } from "./useReading";

function TetQuestion({
  request,
  focused,
  thread,
  disabled,
}: {
  request: TetContactQuestion;
  focused: boolean;
  thread: TetThreadRef;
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
      await tet.respondTet({ targetThreadId: thread.threadId, requestId: request.id, ...response });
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
          thread={thread}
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

/** A conversation without messages. An example only fills the draft. */
function TetGreeting({ examples, onPick }: { examples: boolean; onPick: (text: string) => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const suggestions = [
    gt`What is waiting for me today?`,
    gt`Remind me tomorrow at 9 to call the dentist`,
    gt`Find a restaurant for four on Saturday`,
  ];
  return (
    <View style={{ gap: 14, paddingVertical: 12 }}>
      <Text style={{ color: colors.text, fontSize: 17, lineHeight: 24 }}>
        {gt`Hi, I’m Tet. What can I help you with?`}
      </Text>
      {examples
        ? suggestions.map((suggestion) => (
            <Pressable
              key={suggestion}
              accessibilityRole="button"
              accessibilityHint={gt`Puts this text in your message`}
              onPress={() => onPick(suggestion)}
              style={{
                alignSelf: "flex-start",
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 16,
                paddingVertical: 10,
                borderRadius: 22,
                borderWidth: 1,
                borderColor: colors.rim,
                backgroundColor: colors.quiet,
              }}
            >
              <Text style={{ color: colors.accent, fontSize: 15 }}>{suggestion}</Text>
            </Pressable>
          ))
        : null}
    </View>
  );
}

export function TetScreen({
  route,
}: StaticScreenProps<{ messageId: string; request: string } | undefined>) {
  // A link to /tet, such as a tapped notification, arrives with empty params instead of none.
  const jump = route.params?.messageId ? route.params : undefined;
  const { catalog, contact, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const verified = useOfflineWindow().environments.get(TET_CONTACT_KEY);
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
  const { left, right } = useSafeAreaInsets();
  const bottomInset = useComposerBottomInset();
  const scroll = useSharedValue(0);
  const {
    text,
    attachments = [],
    outbox,
  } = useSyncExternalStore(tet.subscribeDrafts, tet.getDraft);
  const sending = useSyncExternalStore(tet.subscribeDrafts, tet.isSending);
  const draftsReady = useSyncExternalStore(tet.subscribeDrafts, tet.draftsReady);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Offers Try again once: the next page from the home says whether it still makes sense.
  const [retriedOn, setRetriedOn] = useState<TetContactPage | null>(null);
  const denied = contact.status === "denied";
  const live = grant === "online" && contact.status === "live";
  const expired = !verified || verified.expired;
  const page = linked && !denied && !expired ? contact.page : null;
  const lost = useDelayedStatus("tet", live ? null : true, OFFLINE_SHOW_DELAY_MS) === true && !live;
  const closed = contact.page?.readOnly === true || contact.page?.archived === true;
  const disabled = !live || busy || !page || closed;
  const appActive = useAppActive();
  // The home also reads what came before this message.
  const readThrough =
    live && appActive
      ? catalog?.unreadEvents?.findLast(
          ({ eventId, message }) =>
            message && page?.messages.some((row) => row.eventId === eventId),
        )?.id
      : undefined;
  useFocusEffect(
    useCallback(() => {
      if (!readThrough) return;
      let left = false;
      let retry: ReturnType<typeof setTimeout> | undefined;
      const read = () =>
        void tet.readNotification(readThrough).catch(() => {
          if (!left) retry = setTimeout(read, 5_000);
        });
      read();
      return () => {
        left = true;
        clearTimeout(retry);
      };
    }, [readThrough]),
  );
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
  const editor = useRef<ComposerEditorHandle>(null);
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
    const session = tet.draftSession();
    const resizeImages = await loadResizeImageAttachments();
    const existingCount = tet.getDraft().attachments?.length ?? 0;
    const { attachments: added, error } = await pick({ existingCount, resizeImages });
    if (added.length) {
      await tet.addAttachments(added, session).catch(() => setError(gt`Could not save the draft.`));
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
  const pasteImages = (uris: ReadonlyArray<string>) =>
    attach((options) => convertPastedImagesToAttachments({ ...options, uris }));
  const saving = (saved: Promise<void>) => {
    setError(null);
    return saved.catch(() => setError(gt`Could not save the draft.`));
  };
  const send = () => {
    void saving(tet.queueDraft(uuidv4));
    requestAnimationFrame(() => void list.current?.scrollToEnd({ animated: true }));
  };
  const editDraft = () => {
    setFollowUp(null);
    editor.current?.focus();
  };
  const withdraw = async ({ commandId, tried }: TetOutgoing, edit: boolean) => {
    const take = () => {
      if (edit) editDraft();
      setRetriedOn(null);
      return saving(tet.withdrawMessage(commandId, edit));
    };
    if (!tried) return take();
    if (live && (await tet.checkDelivery(commandId).catch(() => false))) return;
    void Dialog.confirm({
      title: gt`Stop sending this message?`,
      message: gt`Tet may already have it. If you send it again, Tet could get it twice.`,
      confirmText: edit ? gt`Edit` : gt`Remove`,
      onConfirm: () => void take(),
    });
  };
  const retry = (message: TetContactMessage) =>
    run(async () => {
      await sendAgain(message);
      setRetriedOn(page);
    });
  const withdrawFromTet = (message: TetContactMessage, runId: string, edit: boolean) =>
    run(async () => {
      const outcome = await withdrawQueued(message, runId, edit);
      if (outcome === "started") return setError(gt`Tet has already started on this message.`);
      if (edit) editDraft();
      if (outcome === "unconfirmed")
        setError(gt`Withdrawal not confirmed. Check the conversation before sending again.`);
    });
  const now = useNowMinuteMs(true);
  const waitsForPerson =
    !!page?.requests.length ||
    page?.presence?.waiting === true ||
    tetWaiting({ grant, catalog, contact }, now).some(({ kind }) => kind === "action");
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
              : waitsForPerson
                ? gt`Waiting for your answer`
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
  const stoppedAt = outbox.findIndex((message) => message.stopped);
  const retryable = (item: TetContactMessage) =>
    closed || outbox.length || page === retriedOn
      ? undefined
      : page?.messages.find(({ id }) => id === item.error?.retryMessageId);
  const rows = [
    ...(page ? conversationRows(page, contact.matters, catalog?.integrationActions) : []),
    ...(linked && !denied
      ? outbox.map((outgoing, index) => ({ id: outgoing.commandId, outgoing, index }))
      : []),
  ];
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
  const asking =
    requestId && contact.workReady
      ? contact.matters.find((matter) => matter.request?.id === requestId)
      : undefined;
  const card = asking?.id;
  const cardHasPage = asking?.request?.kind === "question" && !!asking.request.page;
  const questions = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const opened = useRef<typeof target>(null);
  useFocusEffect(
    useCallback(() => {
      if (!card || !target || opened.current === target) return;
      opened.current = target;
      // The notification leads on to the page, and a sheet would stay in front of it.
      if (!cardHasPage) setHelpers({ target: card, focused: true });
    }, [card, cardHasPage, target]),
  );
  const approval = catalog?.integrationActions?.find(({ id }) => id === requestId);
  const approvalRow =
    approval && !target?.settled
      ? rows.find((row) => row.id === `integration/${approval.id}`)?.id
      : undefined;
  // The list opens again at the card of a tapped approval and then stays where the person takes it.
  const [place, setPlace] = useState<{ key: string; row: string; jump: typeof jump } | null>(null);
  const placed = place?.jump === jump ? place : null;
  const dragged = useRef<typeof target>(null);
  useFocusEffect(
    useCallback(() => {
      if (!approvalRow || !target || opened.current === target) return;
      opened.current = target;
      if (dragged.current !== target) setPlace({ key: uuidv4(), row: approvalRow, jump });
    }, [approvalRow, target, jump]),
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
      // The composer already keeps this distance from the bottom of the screen.
      keyboardVerticalOffset={-bottomInset}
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
          waiting={waitsForPerson}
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
            {background.length &&
            (waitsForPerson || page?.running || page?.readOnly || page?.archived) ? (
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
        key={placed?.key ?? (jumping ? jump.request : page ? "contact" : "connecting")}
        ref={list}
        initialScrollAtEnd={!placed && !jumping}
        initialScrollIndex={
          placed || jumping
            ? {
                index: placed
                  ? Math.max(
                      0,
                      rows.findIndex((row) => row.id === placed.row),
                    )
                  : jumpIndex,
                viewOffset: TRAVEL + 12,
              }
            : undefined
        }
        onScrollBeginDrag={() => {
          dragged.current = target;
        }}
        maintainScrollAtEnd
        maintainVisibleContentPosition
        ListFooterComponent={guidance.proposals ? <>{guidance.proposals}</> : null}
        extraData={{
          disabled,
          helpersDisabled,
          live,
          sending,
          stoppedAt,
          retriedOn,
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
          ) : !page && lost && linked && !denied ? (
            <Text style={{ color: colors.muted, fontSize: 15, lineHeight: 21, marginBottom: 14 }}>
              {gt`This conversation is not available on the phone right now. You can still write. Your messages will leave once Tet can be reached.`}
            </Text>
          ) : undefined
        }
        ListEmptyComponent={
          page && !closed && !page.hasOlder ? (
            <TetGreeting
              examples={!text.trim() && !attachments.length}
              onPick={(example) => {
                tet.setText(example);
                editDraft();
              }}
            />
          ) : undefined
        }
        renderItem={({ item }) => {
          const failed = "error" in item ? retryable(item) : undefined;
          return "outgoing" in item ? (
            <TetOutboxMessage
              message={item.outgoing}
              sending={
                item.index === 0 &&
                !item.outgoing.stopped &&
                (sending || (live && !item.outgoing.tried))
              }
              held={stoppedAt >= 0 && item.index > stoppedAt}
              live={live}
              onRetry={() => void saving(tet.retryMessage(item.outgoing.commandId))}
              onWithdraw={(edit) => void withdraw(item.outgoing, edit)}
            />
          ) : "consultation" in item ? (
            <TetConsultation
              matter={item.consultation}
              disabled={!live}
              openThread={() => item.consultation.thread && openThread(item.consultation.thread)}
              showHelper={() => setHelpers({ target: item.consultation.id })}
            />
          ) : "matter" in item ? (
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
            <TetIntegrationCard
              action={item.action}
              disabled={disabled}
              space={
                item.action.spaceId === "personal"
                  ? undefined
                  : labeledSpaceName(
                      catalog?.spaces.find(({ id }) => id === item.action.spaceId),
                      gt,
                    )
              }
            />
          ) : (
            <View
              style={
                item.id === jump?.messageId
                  ? { backgroundColor: colors.surface, borderRadius: 12, padding: 8 }
                  : undefined
              }
            >
              {item.guidance ? null : item.eventId?.startsWith("collection/") ? (
                <TetCollectionCard
                  id={item.eventId.slice("collection/".length)}
                  text={item.text}
                  createdAt={item.createdAt}
                  live={live}
                />
              ) : (
                <TetMessage
                  openThread={openThread}
                  message={item}
                  files={item.eventId ? contact.eventFiles[item.eventId] : undefined}
                  live={live}
                  onRetry={failed ? () => void retry(failed) : null}
                >
                  {item.queuedRunId ? (
                    <View style={[styles.buttons, { marginEnd: -8 }]}>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>{gt`Queued`}</Text>
                      {item.reply || item.quote ? null : (
                        <Action
                          label={gt`Withdraw and edit`}
                          disabled={disabled}
                          onPress={() => void withdrawFromTet(item, item.queuedRunId!, true)}
                        />
                      )}
                      <Action
                        label={gt`Withdraw`}
                        disabled={disabled}
                        onPress={() => void withdrawFromTet(item, item.queuedRunId!, false)}
                      />
                    </View>
                  ) : null}
                </TetMessage>
              )}
              {guidance.cards.get(item.id)}
            </View>
          );
        }}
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
      {page?.ref ? <SettledRequestNotice {...page.ref} /> : null}
      {approval?.status === "pending" && !("summary" in approval) ? (
        <TetWaitingRow
          item={{ kind: "action", id: approval.id, spaceId: approval.spaceId, masked: true }}
          space={undefined}
          onOpen={() => {}}
        />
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
                  thread={page.ref!}
                  request={request}
                  focused={focused}
                  disabled={disabled}
                />
              </View>
            );
          })}
        </ScrollView>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, paddingHorizontal: 16 }}>
          {error}
        </Text>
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
        <TetComposer
          editorRef={editor}
          running={page?.running === true}
          waits={!live || stoppedAt >= 0}
          closed={closed}
          onSend={send}
          onStop={targetRun && live ? () => void run(() => tet.stopTet(targetRun)) : null}
          onPickMedia={pickMedia}
          onPickFiles={pickFiles}
          onPasteImages={(uris) => void pasteImages(uris)}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}
