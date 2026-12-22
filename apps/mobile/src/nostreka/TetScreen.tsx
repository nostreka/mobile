import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSharedValue } from "react-native-reanimated";
import { brandHeading } from "../components/brandAssets";
import * as Dialog from "../components/ui/Dialog";
import { SymbolView } from "../components/ui/AppSymbol";
import { useWorkspaceBackNavigation } from "../features/layout/workspace/useAndroidWorkspaceNavigation";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "../state/atom-registry";
import { notificationRequestAtom } from "../state/threads";
import { Landscape, TRAVEL, useLandscapeColors } from "./Landscape";
import { TetAvatar } from "./TetAvatar";
import {
  conversationRows,
  isTetRejection,
  nostrekaTetClient as tet,
  type TetContactFollow,
  type TetContactQuestion,
} from "./tetClient";
import { Action, QuestionFields, useQuestionDraft, styles } from "./TetControls";
import { TetMatterCard } from "./TetMatterCard";
import { TetAttachment } from "./TetAttachment";
import { TET_CONTACT_KEY } from "./offlineWindow";
import { useCacheLabel, useOfflineWindow } from "./useReading";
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
  const { fields, setFields, answers } = useQuestionDraft(request);
  const submit = async () => {
    if (!answers || sending || disabled) return;
    setSending(true);
    setFailed(false);
    try {
      await tet.respondTet({ targetThreadId: threadId, requestId: request.id, answers });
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
          borderColor: focused ? colors.accent : colors.rim,
          borderWidth: 1,
        },
      ]}
    >
      <QuestionFields
        request={request}
        focused={focused}
        fields={fields}
        setFields={setFields}
        disabled={disabled || sending}
      />
      {failed ? (
        <Text style={{ color: colors.danger }}>{gt`Could not send your answer.`}</Text>
      ) : null}
      <View style={styles.actions}>
        <Action label={gt`Hide`} onPress={() => setHidden(true)} />
        <Action
          label={gt`Answer`}
          disabled={disabled || sending || !answers}
          onPress={() => void submit()}
        />
      </View>
    </View>
  );
}

export function TetScreen() {
  const { contact, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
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
      const subscription = tet.followContact("personal");
      follow.current = subscription;
      return () => {
        follow.current = null;
        subscription.stop();
        if (appAtomRegistry.get(notificationRequestAtom)?.kind.startsWith("tet-")) {
          appAtomRegistry.set(notificationRequestAtom, null);
        }
      };
    }, [linked]),
  );
  const gt = useGT();
  const colors = useLandscapeColors();
  const { bottom, left, right } = useSafeAreaInsets();
  const scroll = useSharedValue(0);
  const { text, pending } = useSyncExternalStore(tet.subscribeDrafts, tet.getDraft);
  const draftsReady = useSyncExternalStore(tet.subscribeDrafts, tet.draftsReady);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const denied = contact.status === "denied";
  const live = connected && grant === "online" && contact.status === "live";
  const expired = !verified || verified.expired;
  const page = linked && !denied && !expired ? contact.page : null;
  const disabled = !live || busy || !page || page.readOnly || page.archived === true;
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
  const send = () => run(() => tet.sendDraft(page?.running === true, uuidv4));
  const status = !linked
    ? gt`Connect to give this device access to Tet.`
    : denied
      ? gt`Access denied`
      : contact.status === "connecting" && grant === "online"
        ? gt`Connecting…`
        : expired
          ? gt`Reconnect to refresh`
          : !live
            ? cacheLabel
            : page?.readOnly || page?.archived
              ? gt`Read only`
              : page?.running
                ? gt`Working`
                : gt`Live`;
  const name = "Tet";
  const targetRun = page?.running ? page.steerRunId : null;
  const threadId = page?.ref?.threadId;
  const target = useAtomValue(notificationRequestAtom);
  const requestId =
    live &&
    target?.kind.startsWith("tet-") &&
    target.environmentId === page?.ref?.environmentId &&
    target.threadId === threadId
      ? target.requestId
      : undefined;
  const rows = page ? conversationRows(page, contact.matters) : [];
  const cardIndex =
    requestId && contact.workReady
      ? rows.findIndex((row) => "matter" in row && row.matter.request?.id === requestId)
      : -1;
  const list = useRef<LegendListRef>(null);
  const questions = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const opened = useRef<typeof target>(null);
  useFocusEffect(
    useCallback(() => {
      if (cardIndex < 0 || !target || opened.current === target) return;
      const frame = requestAnimationFrame(() => {
        if (!list.current) return;
        opened.current = target;
        void list.current.scrollToIndex({ index: cardIndex, viewOffset: 14, animated: false });
      });
      return () => cancelAnimationFrame(frame);
    }, [cardIndex, target]),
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
          page={page}
          matters={page ? contact.matters : undefined}
          typing={text.trim().length > 0}
          offline={linked && !denied && (grant === "offline" || contact.status === "offline")}
          size={34}
        />
        <View style={{ flex: 1 }}>
          <Text
            style={[brandHeading, { color: colors.text, fontSize: 16.25, letterSpacing: -0.52 }]}
          >
            {name}
          </Text>
          <Text
            numberOfLines={1}
            style={{ color: colors.night ? "#f3f6ff" : "#243d61", fontSize: 11.75, marginTop: 3 }}
          >
            {status}
          </Text>
        </View>
      </Landscape>
      {!linked || denied ? (
        <View style={{ paddingTop: TRAVEL }}>
          <Action
            label={gt`Nostreka Connect`}
            onPress={() => navigation.navigate("ConnectOnboarding")}
          />
        </View>
      ) : null}
      <AnimatedLegendList
        renderScrollComponent={NativeScrollView}
        key={page ? "contact" : "connecting"}
        ref={list}
        initialScrollAtEnd={cardIndex < 0}
        initialScrollIndex={cardIndex < 0 ? undefined : { index: cardIndex, viewOffset: 14 }}
        maintainScrollAtEnd
        maintainVisibleContentPosition
        extraData={{ disabled, colors, cardIndex }}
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
        renderItem={({ item, index }) =>
          "matter" in item ? (
            <TetMatterCard
              key={item.id}
              matter={item.matter}
              focused={index === cardIndex}
              threadId={threadId ?? ""}
              disabled={disabled || !contact.workReady || !draftsReady || !threadId}
            />
          ) : (
            <View
              style={[
                styles.message,
                item.role === "user" && {
                  backgroundColor: colors.bubble,
                  alignSelf: "flex-end",
                  borderRadius: 19,
                  borderBottomRightRadius: 4,
                  paddingVertical: 11,
                  paddingHorizontal: 14,
                  marginBottom: 18,
                  maxWidth: "92%",
                },
              ]}
            >
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                {item.author} · {new Date(item.createdAt).toLocaleString()}
              </Text>
              <Text
                selectable
                style={{
                  color: colors.text,
                  fontSize: item.role === "user" ? 14.5 : 15,
                  lineHeight: item.role === "user" ? 21 : 22,
                  letterSpacing: -0.25,
                }}
              >
                {item.text}
                {item.streaming ? " ▍" : ""}
              </Text>
              {item.files.map((file) => (
                <TetAttachment key={file.id} file={file} messageId={item.id} disabled={!live} />
              ))}
              {item.queuedRunId ? (
                <Action
                  label={gt`Cancel queued message`}
                  disabled={disabled}
                  onPress={() => void run(() => tet.cancelQueuedTet(item.queuedRunId!, item.id))}
                />
              ) : null}
            </View>
          )
        }
      />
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
      {error ? <Text style={{ color: colors.danger, paddingHorizontal: 16 }}>{error}</Text> : null}
      {linked && !denied && pending && !busy ? (
        <View style={{ paddingHorizontal: 16 }}>
          <Text numberOfLines={2} style={{ color: colors.muted }}>
            {gt`Delivery unconfirmed · ${{ message: pending.text }}`}
          </Text>
          <View style={[styles.actions, { flexWrap: "wrap" }]}>
            <Action
              label={gt`Check delivery`}
              disabled={disabled}
              onPress={() =>
                void run(async () => {
                  if (!(await tet.checkDelivery())) setError(gt`No delivery confirmation yet.`);
                })
              }
            />
            <Action
              label={gt`Keep draft`}
              onPress={() =>
                void Dialog.confirm({
                  title: gt`Stop retrying this message?`,
                  message: gt`Your current draft will stay here. Tet may already have received the message. Sending it again could create a duplicate.`,
                  confirmText: gt`Keep draft`,
                  onConfirm: () => {
                    setError(null);
                    void tet
                      .dismissPending(pending)
                      .catch(() => setError(gt`Could not save the draft.`));
                  },
                })
              }
            />
          </View>
        </View>
      ) : null}
      {draftsReady && linked && !denied ? (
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
            label={pending && !busy ? gt`Retry` : page?.running ? gt`Queue` : gt`Send`}
            disabled={disabled || (!pending && !text.trim())}
            onPress={() => void send()}
          />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
