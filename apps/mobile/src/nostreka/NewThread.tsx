import { useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useRef, useState, type ReactNode, useSyncExternalStore } from "react";
import { Keyboard, Pressable, Text, TextInput, useWindowDimensions, View } from "react-native";
import {
  KeyboardStickyView,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import { useAnimatedReaction, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ComposerEditor, type ComposerEditorHandle } from "../components/ComposerEditor";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { useComposerTextRole } from "../features/settings/appearance/useScaledTextRole";
import { connectionTone } from "../features/connection/connectionTone";
import { useRetryEnvironment } from "../features/connection/useRetryEnvironment";
import { draftScreenDefaults } from "../features/threads/draft-screen-defaults";
import { draftThreadShell } from "../features/threads/draft-thread-shell";
import {
  type NewTaskDraftRouteParams,
  submittedThreadParams,
} from "../features/threads/thread-route-state";
import { useDraftModel } from "./useModelRouting";
import { UnconfirmedMessageNotice } from "../features/threads/UnconfirmedMessageNotice";
import { ThreadScreenBinding, ThreadScreenFallback } from "../features/threads/ThreadScreenHost";
import { labeledSpaceName } from "../i18n/spaceName";
import { makeTurnCommandMetadata } from "../lib/commandMetadata";
import { useEnvironmentServerConfig } from "../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { useAtomCommand } from "../state/use-atom-command";
import { projectlessDraftKey } from "../state/new-task-draft-key";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useComposerAttachmentActions } from "../state/use-composer-attachment-actions";
import {
  composerDraftsAtom,
  composerDraftsLoadedAtom,
  removeComposerDraftAttachment,
  retargetNewTaskDraft,
  setComposerDraftText,
  updateComposerDraftSettings,
  useComposerDraft,
} from "../state/use-composer-drafts";
import { ComputerPicker } from "./ComputerPicker";
import { ConversationContext } from "./conversationContext";
import { ConversationHeader } from "./ConversationHeader";
import { useLandscapeColors } from "./Landscape";
import { DraftPermissions } from "./DraftPermissions";
import { setDraftPage, useDraftPage } from "./pageInvites";
import { pickerStyle } from "./pickerStyle";
import { draftDestination } from "./shell";
import { Action } from "./TetControls";
import { startingDraftsAtom } from "./startingDrafts";
import { startDraftThread } from "./startThread";
import { nostrekaTetClient as tet, type TetSpace } from "./tetClient";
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
  const [contentHeight, setContentHeight] = useState(0);
  const text = useComposerTextRole();
  const { height: screenHeight } = useWindowDimensions();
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
        <View style={{ marginHorizontal: -16 }}>
          <UnconfirmedMessageNotice threadRef={null} newThreadDraftKey={draftKey} />
        </View>
        {hostPicker}
        {draft.context ? (
          <ComposerEditor
            draftKey={draftKey}
            autoFocus
            multiline
            value={draft.text}
            placeholder={gt`Ask anything`}
            onChangeText={(value) => setComposerDraftText(draftKey, value)}
            onContentSizeChange={(size) => setContentHeight(size.height)}
            textStyle={{ color: colors.text, ...text }}
            style={{
              minHeight: 44,
              height: Math.ceil(contentHeight),
              maxHeight: screenHeight * 0.4,
            }}
          />
        ) : (
          <TextInput
            autoFocus
            multiline
            placeholder={gt`Ask anything`}
            placeholderTextColor={colors.muted}
            style={{ color: colors.text, fontSize: 17, minHeight: 44, maxHeight: 120 }}
            value={draft.text}
            onChangeText={(value) => setComposerDraftText(draftKey, value)}
          />
        )}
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
  const [submitting, setSubmitting] = useState(false);
  const starting = useAtomValue(startingDraftsAtom).has(draftKey);
  const sending = submitting || starting;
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
  const { spaces, archivedSpaces, findSpace, owningSpaceOf, projectsOf, projectsVersion } =
    useThreadSpaces();
  // Kept with the text, so that a restart does not turn it into a message for Personal.
  const spaceId =
    useAtomValue(composerDraftsAtom, (drafts) => drafts[draftKey]?.spaceId) ?? "personal";
  const rawProjectId = useAtomValue(
    composerDraftsAtom,
    (drafts) => drafts[draftKey]?.spaceProjectId,
  );
  const space = findSpace(owningSpaceOf(spaceId));
  // A chosen Space that is gone never turns into Personal by itself. The person picks again.
  const selectedSpaceId = space?.id ?? spaceId;
  // A draft can outlive the home's switch for projects. Offline nobody knows, so the choice stays.
  const withoutProjects = useSyncExternalStore(tet.subscribe, () => {
    const { catalog } = tet.getSnapshot();
    return !!catalog && catalog.projectsVersion !== 1;
  });
  const projectEntry = rawProjectId && !withoutProjects ? findSpace(rawProjectId) : undefined;
  const selectedProjectId =
    projectEntry && projectEntry.parentId === selectedSpaceId ? projectEntry.id : null;
  const lostSpace = !space && spaceId !== "personal";
  const spaceChoices = (of: readonly TetSpace[]) =>
    of.map((item) => ({
      id: item.id,
      title: item.name ?? item.id,
      state: item.id === selectedSpaceId ? ("on" as const) : ("off" as const),
    }));
  const spacePicker =
    spaces.length > 1 || archivedSpaces.length || lostSpace ? (
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Space for this thread`}
        actions={[
          ...spaceChoices(spaces.length ? spaces : [{ id: "personal", name: gt`Personal` }]),
          ...(archivedSpaces.length
            ? [
                {
                  id: "archived",
                  title: gt`Archived Spaces`,
                  image: "archivebox",
                  subactions: spaceChoices(archivedSpaces),
                },
              ]
            : []),
        ]}
        onPressAction={({ nativeEvent }) => {
          if (sending || !loaded) return;
          const { event } = nativeEvent;
          updateComposerDraftSettings(draftKey, {
            spaceId: event === "personal" ? undefined : event,
            ...(event === selectedSpaceId ? {} : { spaceProjectId: undefined }),
          });
        }}
      >
        <View style={[pickerStyle, { backgroundColor: colors.quiet, borderColor: colors.rim }]}>
          <SymbolView name="square.grid.2x2" size={17} tintColor={colors.muted} />
          <Text
            numberOfLines={1}
            style={{ color: colors.text, fontSize: 13.5, fontWeight: "500", flexShrink: 1 }}
          >
            {labeledSpaceName(space, gt) ?? (lostSpace ? gt`Choose a Space` : gt`Personal`)}
          </Text>
          <SymbolView name="chevron.down" size={13} tintColor={colors.muted} />
        </View>
      </Menu>
    ) : null;
  const projects =
    projectsVersion === 1 ? projectsOf(selectedSpaceId).filter((item) => !item.archived) : [];
  const projectPicker =
    projects.length || selectedProjectId ? (
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Project for this thread`}
        actions={[
          {
            id: "none",
            title: gt({ context: "projects inside a Space" })`No project`,
            state: selectedProjectId ? ("off" as const) : ("on" as const),
          },
          ...projects.map((item) => ({
            id: `project:${item.id}`,
            title: item.name ?? item.id,
            state: item.id === selectedProjectId ? ("on" as const) : ("off" as const),
          })),
        ]}
        onPressAction={({ nativeEvent: { event } }) => {
          if (sending || !loaded) return;
          updateComposerDraftSettings(draftKey, {
            spaceProjectId: event === "none" ? undefined : event.slice("project:".length),
          });
        }}
      >
        <View style={[pickerStyle, { backgroundColor: colors.quiet, borderColor: colors.rim }]}>
          <SymbolView name="folder" size={17} tintColor={colors.muted} />
          <Text
            numberOfLines={1}
            style={{ color: colors.text, fontSize: 13.5, fontWeight: "500", flexShrink: 1 }}
          >
            {selectedProjectId
              ? (projectEntry?.name ?? selectedProjectId)
              : gt({ context: "projects inside a Space" })`No project`}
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
        {projectPicker}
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
    setSubmitting(true);
    const started = await startDraftThread(
      {
        draftKey,
        environmentId,
        spaceId: selectedSpaceId,
        ...(selectedProjectId ? { projectId: selectedProjectId } : {}),
        metadata,
        model,
        mode,
        ...(autoTier ? { autoTier } : {}),
      },
      gt,
    );
    if (!started) {
      setSubmitting(false);
      return null;
    }
    void save({ lastThreadComputer: environmentId });
    editorRef.current?.blur();
    conversation?.settleDraft();
    navigation.dispatch(
      CommonActions.setParams(submittedThreadParams(environmentId, started.threadId)),
    );
    started.clearDraft();
    return started.messageId;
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
