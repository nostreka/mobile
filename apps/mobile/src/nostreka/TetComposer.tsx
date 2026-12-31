import { useAtomSet } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { useMessages, useGT } from "gt-react-native";
import { useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { chosenName, fileKey } from "./selectedFiles";
import { Action } from "./TetControls";
import { Platform, View, ScrollView } from "react-native";
import Animated from "react-native-reanimated";
import { ComposerAttachmentStrip } from "../components/ComposerAttachmentStrip";
import {
  ComposerEditor,
  type ComposerEditorHandle,
  type ComposerEditorSelection,
} from "../components/ComposerEditor";
import {
  COMPOSER_BOTTOM_GUTTER,
  ComposerSurface,
  useCompactComposerEditor,
  useComposerBottomInset,
  useComposerChrome,
  useComposerTextStyle,
} from "../components/ComposerSurface";
import { ComposerActionButton } from "../components/ComposerToolbar";
import { useComposerTextRole } from "../features/settings/appearance/useScaledTextRole";
import { ComposerAttachmentButton } from "../features/threads/ComposerAttachmentButton";
import { resolveComposerSendPresentation } from "../features/threads/composerSendPresentation";
import {
  ComposerDictationButton,
  ComposerDictationError,
  ComposerDictationLevelPill,
  ComposerDictationNotice,
} from "../features/voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../features/voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../features/voice-input/voiceInputPresentation";
import type { ComposerMediaSource } from "../lib/composerImages";
import { nostrekaTetClient as tet } from "./tetClient";
import { lastTetHostAtom } from "./dictation";
import { useConnectSession, useTetDictationHosts } from "./useConnectSession";

/** The thread composer's layout and controls, on Tet's own draft and queue. */
export function TetComposer({
  editorRef,
  running,
  waits,
  closed,
  onSend,
  onStop,
  onPickMedia,
  onPickFiles,
  onPasteImages,
}: {
  editorRef: RefObject<ComposerEditorHandle | null>;
  running: boolean;
  /** The message will wait on this phone. */
  waits: boolean;
  /** Nothing can be sent to this conversation. */
  closed: boolean;
  onSend: () => void;
  onStop: (() => void) | null;
  onPickMedia: (source: ComposerMediaSource) => Promise<void>;
  onPickFiles: () => Promise<void>;
  onPasteImages: (uris: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const {
    text,
    attachments = [],
    selected = [],
  } = useSyncExternalStore(tet.subscribeDrafts, tet.getDraft);
  const [focused, setFocused] = useState(false);
  // The draft also changes from outside, as when a message is taken back; the caret then goes last.
  const [caret, setCaret] = useState({ text: "", selection: { start: 0, end: 0 } });
  const selection =
    caret.text === text ? caret.selection : { start: text.length, end: text.length };
  const select = (next: ComposerEditorSelection) =>
    setCaret({ text: tet.getDraft().text, selection: next });
  const bodyText = useComposerTextRole();
  const textStyle = useComposerTextStyle(bodyText);
  const chrome = useComposerChrome();
  const bottomInset = useComposerBottomInset();
  const editor = useCompactComposerEditor(
    bodyText,
    text.length > 0,
    Platform.OS === "ios" && focused,
    true,
  );
  const name = "Tet";
  const home = useConnectSession().tetGrant?.homeEnvironmentId;
  const voice = useVoiceInputController({
    ownerKey: "tet",
    label: name,
    environmentId: home ? EnvironmentId.make(home) : null,
    otherComputers: useTetDictationHosts(home ?? null),
    onComputerChosen: useAtomSet(lastTetHostAtom),
    readDraftMessage: () => tet.getDraft().text,
    readResetGeneration: tet.draftResets,
    selection,
    readSelection: () => selection,
    disabled: closed,
    onChangeDraftMessage: (value) => tet.setText(value),
    onChangeSelection: select,
  });
  const recording = voice.state.phase === "recording";
  const flushing = useRef(false);
  const flushAndSend = async () => {
    if (await editorRef.current?.flushPendingInput()) onSend();
  };
  const send = () => {
    if (flushing.current) return;
    flushing.current = true;
    void flushAndSend().finally(() => {
      flushing.current = false;
    });
  };
  const canSend = recording
    ? !closed && !voice.sendPending
    : !closed &&
      !voice.blocksSubmission &&
      (text.trim().length > 0 || attachments.length > 0 || selected.length > 0);
  const submit = () => {
    if (!canSend) return;
    if (recording) voice.queueSend(send);
    else send();
  };
  const presentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: false,
      running: running && !waits,
      canSteer: false,
      followUpBehavior: "queue",
      deliveryDeferred: waits,
    },
    m,
  );
  return (
    <View
      className="px-[11px]"
      style={{ paddingTop: 6, paddingBottom: bottomInset + COMPOSER_BOTTOM_GUTTER }}
    >
      {recording || voice.state.phase === "transcribing" ? (
        <View pointerEvents="none" className="absolute inset-x-0 bottom-full z-10 pb-2">
          <ComposerDictationLevelPill
            audioLevels={voice.audioLevels}
            secondsLeft={voice.secondsLeft}
          />
        </View>
      ) : null}
      <ComposerSurface
        animateLayout={false}
        style={{
          borderRadius: chrome.usesLargeControls ? 31 : 24,
          borderCurve: "circular",
          overflow: "hidden",
          paddingVertical: chrome.paddingVertical,
        }}
      >
        <ComposerDictationError
          error={voice.state.phase === "error" ? voice.state.error : null}
          code={voice.state.errorCode}
          action={voice.errorAction}
          onDismiss={voice.cancel}
        />
        <ComposerDictationNotice notice={voice.notice} />
        {selected.length ? (
          <ScrollView horizontal className="px-3">
            {selected.map((file) => (
              <Action
                key={fileKey(file)}
                label={chosenName(file) + " ×"}
                accessibilityLabel={gt`Remove ${{ name: file.name }}`}
                onPress={() => tet.removeReference(fileKey(file))}
              />
            ))}
          </ScrollView>
        ) : null}
        {attachments.length ? (
          <View className="px-[14px] pb-2.5 pt-2">
            <ComposerAttachmentStrip
              attachments={attachments}
              onRemove={(id) => tet.removeAttachment(id)}
            />
          </View>
        ) : null}
        <View className="flex-row items-end" onLayout={editor.onRowLayout}>
          <ComposerAttachmentButton
            size={chrome.controlSize}
            supportsFiles
            library={{ spaceId: "personal" }}
            onPickMedia={onPickMedia}
            onPickFiles={onPickFiles}
          />
          <Animated.View style={[editor.containerStyle, { width: 0 }]} />
          {/* TalkBack orders siblings by position; outside this row the editor reads after Send. */}
          <Animated.View style={editor.editorStyle}>
            <ComposerEditor
              ref={editorRef}
              multiline
              value={text}
              readOnly={voice.freezesEditor}
              selection={selection}
              readResetGeneration={tet.draftResets}
              dictationEdit={voice.dictationEdit}
              onChangeText={(value) => tet.setText(value)}
              onSelectionChange={select}
              onPasteImages={onPasteImages}
              placeholder={closed ? gt`Read only` : gt`Message Tet`}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onSubmit={submit}
              submitTitle={presentation.label}
              {...editor.editorProps}
              textStyle={textStyle}
            />
          </Animated.View>
          <View className="min-w-0 flex-1 flex-row items-center justify-end">
            <ComposerDictationButton
              size={chrome.controlSize}
              state={voice.state}
              statusLabel={resolveVoiceComposerPresentation(voice.state, m).statusLabel}
              isAvailable={voice.isAvailable}
              disabled={closed}
              onStart={voice.start}
              onStop={voice.stop}
              onCancel={voice.cancel}
            />
            {onStop ? (
              <ComposerActionButton
                size={chrome.controlSize}
                accessibilityLabel={gt`Stop`}
                icon="stop.fill"
                variant="danger"
                onPress={onStop}
              />
            ) : null}
            <ComposerActionButton
              size={chrome.controlSize}
              accessibilityLabel={presentation.label}
              icon={presentation.icon}
              variant="primary"
              disabled={!canSend}
              onPress={submit}
            />
          </View>
        </View>
      </ComposerSurface>
    </View>
  );
}
