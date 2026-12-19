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
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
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
import { resolveNewThreadRuntimeMode } from "../features/threads/thread-settings-options";
import { ThreadScreenBinding, ThreadScreenFallback } from "../features/threads/ThreadScreenHost";
import { makeTurnCommandMetadata } from "../lib/commandMetadata";
import {
  buildModelOptions,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
  resolveSelectableModelSelection,
} from "../lib/modelOptions";
import { abortComposerDraftOperations } from "../state/composerDraftOperations";
import { useEnvironmentServerConfig } from "../state/entities";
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
  useComposerDraftSettings,
  useComposerDraft,
} from "../state/use-composer-drafts";
import { ConversationContext } from "./conversationContext";
import { ConversationHeader } from "./ConversationHeader";
import { useLandscapeColors } from "./Landscape";
import { useReading } from "./useReading";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function OfflineEditor({ draftKey }: { draftKey: string }) {
  const draft = useComposerDraft(draftKey);
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  return (
    <View
      style={{
        flex: 1,
        justifyContent: "flex-end",
        paddingHorizontal: 18,
        paddingBottom: 52,
        gap: 20,
      }}
    >
      <Pressable onPress={() => navigation.navigate("ConnectOnboarding")}>
        <Text style={{ color: colors.accent }}>{gt`Connect a computer to send`}</Text>
      </Pressable>
      <TextInput
        multiline
        placeholder={gt`Ask anything`}
        placeholderTextColor={colors.muted}
        style={{ color: colors.text, fontSize: 17 }}
        value={draft.text}
        onChangeText={(value) => setComposerDraftText(draftKey, value)}
      />
    </View>
  );
}

export function NewThread({ draft }: { draft: NewTaskDraftRouteParams }) {
  const [metadata] = useState(makeTurnCommandMetadata);
  const draftKey =
    first(draft.draftId) ?? projectlessDraftKey(draft.requestId ?? metadata.threadId);
  const { hosts, state } = useReading();
  const loaded = useAtomValue(composerDraftsLoadedAtom);
  const connected = hosts.filter((host) => state(host.environmentId) === "live");
  const [target, setTarget] = useState(first(draft.environmentId));
  const id = target ?? connected[0]?.environmentId ?? hosts[0]?.environmentId;
  const environmentId = id ? EnvironmentId.make(id) : null;
  const host = hosts.find((item) => item.environmentId === environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persist the destination even when the first edit is an attachment
  useEffect(() => {
    if (loaded && environmentId) retargetNewTaskDraft(draftKey, { environmentId, projectId: null });
  }, [draftKey, environmentId, loaded]);
  const config = useEnvironmentServerConfig(environmentId);
  const { modelSelection, runtimeMode } = useComposerDraftSettings(draftKey);
  const selection = resolveSelectableModelSelection(config, modelSelection ?? null, null);
  const preferred = resolveDefaultableModelSelection(
    config,
    config?.settings.defaultModelSelection ?? null,
    null,
  );
  const model = resolveNewTaskModelSelection({
    draftSelection: selection,
    projectDefaultSelection: preferred,
    stickySelection: null,
    modelOptions: buildModelOptions(config, selection ?? preferred, undefined, null),
  });
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const reconnect = useRetryEnvironment();
  const editorRef = useRef<ComposerEditorHandle>(null);
  const [sending, setSending] = useState(false);
  const live = environmentId !== null && state(environmentId) === "live";
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope) && live;
  const attachmentActions = useComposerAttachmentActions({
    draftKey,
    serverConfig: config,
    locked: sending || !loaded,
  });
  const header = <ConversationHeader subtitle={live ? undefined : gt`Offline`} />;
  const conversation = use(ConversationContext);
  const hostPicker = conversation?.pro ? (
    <View style={{ alignSelf: "flex-start", marginBottom: 8 }}>
      <Menu
        actions={connected.map((item) => ({
          id: item.environmentId,
          title: item.environmentLabel,
          state: item.environmentId === environmentId ? "on" : "off",
        }))}
        onPressAction={async ({ nativeEvent }) => {
          const next = connected.find((item) => item.environmentId === nativeEvent.event);
          if (!next || sending || !loaded || next.environmentId === environmentId) return;
          await editorRef.current?.flushPendingInput();
          retargetNewTaskDraft(draftKey, { environmentId: next.environmentId, projectId: null });
          setTarget(next.environmentId);
        }}
      >
        <View
          style={{
            paddingHorizontal: 14,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            minHeight: 44,
            justifyContent: "center",
            borderRadius: 23,
            backgroundColor: colors.quiet,
            borderColor: colors.rim,
            borderWidth: 1,
          }}
        >
          <SymbolView name="desktopcomputer" size={17} tintColor={colors.muted} />
          <Text
            numberOfLines={1}
            style={{ color: colors.text, fontSize: 13.5, fontWeight: "500", flexShrink: 1 }}
          >
            {host?.environmentLabel ?? gt`Computer`}
          </Text>
          <SymbolView name="chevron.down" size={13} tintColor={colors.muted} />
        </View>
      </Menu>
    </View>
  ) : null;
  if (!loaded || !environmentId || !host || !config || !model)
    return (
      <ThreadScreenFallback header={header}>
        {loaded ? <OfflineEditor draftKey={draftKey} /> : null}
      </ThreadScreenFallback>
    );
  const mode = resolveNewThreadRuntimeMode(
    runtimeMode,
    config.settings.defaultRuntimeMode,
    config.managedPolicy,
  );
  const threadId = ThreadId.make(metadata.threadId);
  const creation = {
    environmentId,
    projectId: null,
    threadId,
    modelSelection: model,
    runtimeMode: mode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    branch: null,
    worktreePath: null,
    createdAt: metadata.createdAt,
  };
  const thread = draftThreadShell(creation, m);
  const send = async () => {
    if (sending || !allowed || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return null;
    const current = getComposerDraftSnapshot(draftKey);
    const text = trimMessageText(current.text);
    if (!text && !current.attachments.length) return null;
    const messageId = MessageId.make(metadata.messageId);
    setSending(true);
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
        creation: { projectId: null, workspaceMode: "local", branch: null, worktreePath: null },
        createdAt: metadata.createdAt,
      });
    } catch {
      setSending(false);
      Dialog.alert(gt`Could not queue task`, gt`The task could not be saved to the outbox.`);
      return null;
    }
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
        controls: () => hostPicker,
        editorRef,
        sendBlockedReason: null,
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
