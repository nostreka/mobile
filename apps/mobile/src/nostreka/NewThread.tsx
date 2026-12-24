import { useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  EnvironmentId,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";
import { trimMessageText } from "@t3tools/shared/model";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, Pressable, Text, TextInput, View } from "react-native";
import {
  KeyboardStickyView,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import { useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ComposerEditorHandle } from "../components/ComposerEditor";
import * as Dialog from "../components/ui/Dialog";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { connectionTone } from "../features/connection/connectionTone";
import { useRetryEnvironment } from "../features/connection/useRetryEnvironment";
import { draftScreenDefaults } from "../features/threads/draft-screen-defaults";
import { draftThreadShell } from "../features/threads/draft-thread-shell";
import {
  type NewTaskDraftRouteParams,
  submittedThreadParams,
} from "../features/threads/thread-route-state";
import { useDraftModel } from "./useModelRouting";
import { ThreadScreenBinding, ThreadScreenFallback } from "../features/threads/ThreadScreenHost";
import { makeTurnCommandMetadata } from "../lib/commandMetadata";
import { abortComposerDraftOperations } from "../state/composerDraftOperations";
import { useEnvironmentServerConfig } from "../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { useAtomCommand } from "../state/use-atom-command";
import { projectlessDraftKey } from "../state/new-task-draft-key";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { enqueueThreadOutboxMessage } from "../state/thread-outbox";
import { useComposerAttachmentActions } from "../state/use-composer-attachment-actions";
import {
  clearComposerDraftContent,
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  retargetNewTaskDraft,
  scheduleUnusedComposerAttachmentCleanup,
  setComposerDraftText,
  updateComposerDraftSettings,
  useComposerDraft,
} from "../state/use-composer-drafts";
import { ComputerPicker } from "./ComputerPicker";
import { ConversationContext } from "./conversationContext";
import { ConversationHeader } from "./ConversationHeader";
import { useLandscapeColors } from "./Landscape";
import { DraftPermissions } from "./DraftPermissions";
import { inviteDraftThread, setDraftPage, useDraftPage } from "./pageInvites";
import { pickerStyle } from "./pickerStyle";
import { draftDestination } from "./shell";
import { Action } from "./TetControls";
import { nostrekaTetClient } from "./tetClient";
import { useReading, useThreadSpaces } from "./useReading";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function OfflineEditor({ draftKey, hostPicker }: { draftKey: string; hostPicker: ReactNode }) {
  const draft = useComposerDraft(draftKey);
  const gt = useGT();
  const colors = useLandscapeColors();
  const { bottom } = useSafeAreaInsets();
  const { height, progress } = useReanimatedKeyboardAnimation();
  const room = use(ConversationContext)?.panorama?.room;
  const editorTop = useSharedValue(0);
  useAnimatedReaction(
    () => editorTop.get() + height.get() + progress.get() * bottom,
    (available) => room?.set(available),
  );
  return (
    <View style={{ flex: 1, justifyContent: "flex-end" }}>
      <KeyboardStickyView
        offset={{ opened: bottom }}
        onLayout={(event) => editorTop.set(event.nativeEvent.layout.y)}
        style={{
          paddingHorizontal: 18,
          paddingBottom: bottom + 12,
          gap: 8,
        }}
      >
        {hostPicker}
        <TextInput
          autoFocus
          multiline
          placeholder={gt`Ask anything`}
          placeholderTextColor={colors.muted}
          style={{ color: colors.text, fontSize: 17, minHeight: 44, maxHeight: 120 }}
          value={draft.text}
          onChangeText={(value) => setComposerDraftText(draftKey, value)}
        />
      </KeyboardStickyView>
    </View>
  );
}

export function NewThread({ draft }: { draft: NewTaskDraftRouteParams }) {
  const [metadata] = useState(makeTurnCommandMetadata);
  const draftKey =
    first(draft.draftId) ?? projectlessDraftKey(draft.requestId ?? metadata.threadId);
  const { hosts, state } = useReading();
  const loaded = useAtomValue(composerDraftsLoadedAtom);
  const conversation = use(ConversationContext);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const lastComputer = AsyncResult.isSuccess(preferences)
    ? preferences.value.lastThreadComputer
    : undefined;
  const [target, setTarget] = useState(first(draft.environmentId));
  const { id, choices } = draftDestination(hosts, state, target, lastComputer);
  if (target === undefined && id) setTarget(id);
  const environmentId = id ? EnvironmentId.make(id) : null;
  const host = hosts.find((item) => item.environmentId === environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persist the destination even when the first edit is an attachment
  useEffect(() => {
    if (loaded && environmentId) retargetNewTaskDraft(draftKey, { environmentId, projectId: null });
  }, [draftKey, environmentId, loaded]);
  const config = useEnvironmentServerConfig(environmentId);
  const { model, mode, blocked, autoTier } = useDraftModel(draftKey, config, environmentId);
  const page = useDraftPage(draftKey);
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const reconnect = useRetryEnvironment();
  const editorRef = useRef<ComposerEditorHandle>(null);
  const [sending, setSending] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const live = environmentId !== null && state(environmentId) === "live";
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope) && live;
  const attachmentActions = useComposerAttachmentActions({
    draftKey,
    serverConfig: config,
    locked: sending || !loaded,
  });
  const header = <ConversationHeader />;
  const ready = Boolean(loaded && environmentId && host && config && model && mode);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus once the draft editor has mounted in the shared screen outlet
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => {
      if (navigation.isFocused()) editorRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [navigation, ready]);
  const { spaces, owningSpaceOf } = useThreadSpaces();
  const [spaceId, setSpaceId] = useState("personal");
  const space = spaces.find((item) => item.id === owningSpaceOf(spaceId));
  const selectedSpaceId = space?.id ?? "personal";
  const spacePicker =
    spaces.length > 1 ? (
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Space for this thread`}
        actions={spaces.map((item) => ({
          id: item.id,
          title: item.name ?? item.id,
          state: item.id === selectedSpaceId ? "on" : "off",
        }))}
        onPressAction={({ nativeEvent }) => {
          if (!sending) setSpaceId(nativeEvent.event);
        }}
      >
        <View style={[pickerStyle, { backgroundColor: colors.quiet, borderColor: colors.rim }]}>
          <SymbolView name="square.grid.2x2" size={17} tintColor={colors.muted} />
          <Text
            numberOfLines={1}
            style={{ color: colors.text, fontSize: 13.5, fontWeight: "500", flexShrink: 1 }}
          >
            {space?.name ?? gt`Personal`}
          </Text>
          <SymbolView name="chevron.down" size={13} tintColor={colors.muted} />
        </View>
      </Menu>
    ) : null;
  const pickComputer = async (next: EnvironmentId) => {
    if (sending || !loaded || next === environmentId) return;
    await editorRef.current?.flushPendingInput();
    retargetNewTaskDraft(draftKey, { environmentId: next, projectId: null });
    setTarget(next);
  };
  const computerPicker =
    choices.length && (hosts.length > 1 || !host || conversation?.pro) ? (
      <View style={{ flexShrink: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Computer`}
          accessibilityValue={host ? { text: host.environmentLabel } : undefined}
          onPress={() => {
            Keyboard.dismiss();
            setChoosing(true);
          }}
        >
          <View style={[pickerStyle, { backgroundColor: colors.quiet, borderColor: colors.rim }]}>
            <SymbolView name="desktopcomputer" size={17} tintColor={colors.muted} />
            <Text
              numberOfLines={1}
              style={{ color: colors.text, fontSize: 13.5, fontWeight: "500", flexShrink: 1 }}
            >
              {host?.environmentLabel ?? gt`Computer`}
            </Text>
            <SymbolView name="chevron.down" size={13} tintColor={colors.muted} />
          </View>
        </Pressable>
        {choosing ? (
          <ComputerPicker
            choices={choices}
            selected={environmentId}
            onClose={() => setChoosing(false)}
            onPick={(next) => {
              setChoosing(false);
              void pickComputer(next);
            }}
          />
        ) : null}
      </View>
    ) : host ? (
      <Text style={{ color: colors.text, flexShrink: 1 }}>{host.environmentLabel}</Text>
    ) : null;
  const pickers = (
    <View style={{ gap: 8, marginBottom: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {computerPicker}
        {spacePicker}
        {mode ? (
          <DraftPermissions
            mode={mode}
            model={model}
            config={config}
            disabled={sending || !loaded}
            onChange={(runtimeMode) => updateComposerDraftSettings(draftKey, { runtimeMode })}
          />
        ) : null}
      </View>
      {page ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <SymbolView name="globe" size={17} tintColor={colors.muted} />
          <Text style={{ color: colors.text, flexShrink: 1 }}>
            {page.site
              ? gt`The agent will see your page on ${{ site: page.site }}.`
              : gt`The agent will see your remote tab.`}
          </Text>
          <Action
            label={gt`Remove`}
            disabled={sending}
            onPress={() => setDraftPage(draftKey, null)}
          />
        </View>
      ) : null}
      {!hosts.length ? (
        <Pressable
          style={{ minHeight: 44, justifyContent: "center" }}
          onPress={() => navigation.navigate("ConnectOnboarding")}
        >
          <Text style={{ color: colors.accent }}>{gt`Connect a computer to send`}</Text>
        </Pressable>
      ) : !live ? (
        <Text style={{ color: colors.text }}>
          {choices.length
            ? gt`This computer is offline. Choose another to send.`
            : gt`No computers are online. You can send when one reconnects.`}
        </Text>
      ) : null}
    </View>
  );
  if (!loaded || !environmentId || !host || !config || !model || !mode)
    return (
      <ThreadScreenFallback header={header}>
        {loaded ? <OfflineEditor draftKey={draftKey} hostPicker={pickers} /> : null}
      </ThreadScreenFallback>
    );
  const draftThreadId = ThreadId.make(metadata.threadId);
  const creation = {
    environmentId,
    projectId: null,
    threadId: draftThreadId,
    modelSelection: model,
    runtimeMode: mode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    branch: null,
    worktreePath: null,
    createdAt: metadata.createdAt,
  };
  const thread = draftThreadShell(creation, m);
  const send = async () => {
    if (
      blocked ||
      sending ||
      !allowed ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return null;
    const current = getComposerDraftSnapshot(draftKey);
    const text = trimMessageText(current.text);
    if (!text && !current.attachments.length) return null;
    const messageId = MessageId.make(metadata.messageId);
    const routing = autoTier ? { routedComplexity: autoTier } : {};
    setSending(true);
    let threadId = draftThreadId;
    if (selectedSpaceId !== "personal") {
      try {
        threadId = ThreadId.make(
          await nostrekaTetClient.reserveThread(environmentId, selectedSpaceId),
        );
      } catch {
        setSending(false);
        Dialog.alert(
          gt`Could not start in this Space`,
          gt`Tet did not confirm the Space. Your draft is still here.`,
        );
        return null;
      }
    }
    if (!(await inviteDraftThread(draftKey, environmentId, threadId))) {
      setSending(false);
      Dialog.alert(
        gt`The agent can’t see your remote tab`,
        gt`Your draft is still here. Send it again to start without the tab.`,
      );
      return null;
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
          ...routing,
          projectId: null,
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
        createdAt: metadata.createdAt,
      });
    } catch {
      setSending(false);
      Dialog.alert(gt`Could not queue task`, gt`The task could not be saved to the outbox.`);
      return null;
    }
    void save({ lastThreadComputer: environmentId });
    editorRef.current?.blur();
    conversation?.settleDraft();
    navigation.dispatch(CommonActions.setParams(submittedThreadParams(environmentId, threadId)));
    abortComposerDraftOperations(draftKey);
    const latest = getComposerDraftSnapshot(draftKey);
    if (latest.text === current.text && latest.attachments === current.attachments) {
      clearComposerDraftContent(draftKey, {
        clearModelSelection: true,
        clearWorkspaceSelection: true,
        deferAttachmentCleanup: true,
      });
      scheduleUnusedComposerAttachmentCleanup(current.attachments);
    }
    return messageId;
  };
  return (
    <ThreadScreenBinding
      {...draftScreenDefaults}
      environmentId={environmentId}
      header={header}
      draftMode={{
        content: () => null,
        controls: () => pickers,
        editorRef,
        sendBlockedReason: blocked,
        modelMarker: autoTier
          ? [
              gt`Auto`,
              autoTier === "all_in"
                ? gt`All in`
                : autoTier === "complex"
                  ? gt`Complex`
                  : gt`Standard`,
            ].join(" · ")
          : undefined,
        interactionLocked: sending,
      }}
      canOperateThread={allowed}
      selectedThread={thread}
      screenTone={connectionTone(host.connectionState, false, m)}
      connectionError={null}
      environmentLabel={host.environmentLabel}
      connectionStateLabel={host.connectionState}
      composerDraftKey={draftKey}
      projectWorkspaceRoot={null}
      threadCwd={null}
      serverConfig={config}
      usesAutomaticContentInsets={false}
      onOpenConnectionEditor={() => navigation.navigate("ConnectOnboarding")}
      onChangeDraftMessage={(value) => setComposerDraftText(draftKey, value)}
      {...attachmentActions}
      onRemoveDraftImage={(imageId) => removeComposerDraftAttachment(draftKey, imageId)}
      onSendMessage={send}
      onReconnectEnvironment={() => reconnect(environmentId)}
      canSwitchThreadProvider
    />
  );
}
