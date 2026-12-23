import { StackActions, useFocusEffect, useRoute } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { use, useCallback, useEffect, useRef } from "react";
import { Linking } from "react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { isNewTaskDraftKey } from "../../state/new-task-draft-key";
import { selectedIssueKeyOf } from "../issues/issueParams";
import { appAtomRegistry } from "../../state/atom-registry";
import { createComputerVoice, serviceName } from "../../nostreka/dictation";
import { useDictationHost, type useTetDictationHosts } from "../../nostreka/useConnectSession";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import type { DictationNotice } from "./ComposerDictationControl";
import {
  computerDictationAllowedAtom,
  useGlobalVoiceInput,
  voiceInputAvailableAtom,
} from "./VoiceInputProvider";
import {
  decodeRecording,
  prewarmVoiceDestination,
  voiceGrantAtom,
  voicePrewarmConnectionAtom,
} from "./voiceDestination";
import { createVoiceInputTarget, type VoiceInputTarget } from "./voiceInputSession";

/** The last seconds before a computer's limit are worth showing. */
const COUNTDOWN_SECONDS = 30;
const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  /** The computer the text is for. It transcribes when its owner lets it. */
  readonly environmentId?: EnvironmentId | null | undefined;
  /** Computers that can transcribe in place of that one, best first. */
  readonly otherComputers?: ReturnType<typeof useTetDictationHosts>;
  readonly onComputerChosen?: (hostId: string) => void;
  readonly readDraftMessage: () => string | null;
  readonly waitForDraft?: VoiceInputTarget["waitForDraft"];
  readonly readResetGeneration?: () => number;
  readonly selection: ComposerEditorSelection;
  readonly readSelection?: () => ComposerEditorSelection;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly recordingHandler?: VoiceInputTarget["recordingHandler"];
  readonly onChangeDraftMessage: (value: string, selection: ComposerEditorSelection) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
}) {
  const global = useGlobalVoiceInput();
  const { session } = global;
  const route = useRoute();
  const gt = useGT();
  const closeInspectorSheet = use(InspectorSheetContext);
  const dictationHost = useDictationHost(input.environmentId ?? null);
  const computerAllowed = useAtomValue(computerDictationAllowedAtom);
  // A computer picked in the phone's voice settings is a choice about every conversation.
  const chosenElsewhere = useAtomValue(voiceGrantAtom) !== null;
  const [firstHost = dictationHost] = input.otherComputers ?? [];
  const host = computerAllowed && !chosenElsewhere ? firstHost : null;
  const hostId = host?.hostId ?? null;
  const latestHost = useRef(host);
  // oxlint-disable-next-line react/refs -- a renamed computer must not restart the callback below
  latestHost.current = host;
  const latestInput = useRef(input);
  // oxlint-disable-next-line react/refs -- Transcription finishes asynchronously and must reach the composer's current selection setter, not the one captured at start.
  latestInput.current = input;
  const mounted = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount so async transcription results skip a composer that has unmounted
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      const ownerKey = input.ownerKey;
      if (!ownerKey || input.hidden) return;
      session.setOwnerFocused(ownerKey, true);
      return () => session.setOwnerFocused(ownerKey, false);
    }, [input.hidden, input.ownerKey, session]),
  );

  const leaveSheet = useCallback(
    (open: () => void) => (closeInspectorSheet ? closeInspectorSheet(open) : open()),
    [closeInspectorSheet],
  );
  const start = useCallback(() => {
    const captured = latestInput.current;
    const { ownerKey } = captured;
    if (
      !mounted.current ||
      !ownerKey ||
      ownerKey !== input.ownerKey ||
      captured.disabled ||
      captured.hidden ||
      !session.getSnapshot().focusedOwners.has(ownerKey)
    )
      return;
    const ownsDraft = () => mounted.current && latestInput.current.ownerKey === ownerKey;
    const first = latestHost.current;
    const others = captured.otherComputers?.filter((row) => row.hostId !== first?.hostId) ?? [];
    void session.start({
      ...createVoiceInputTarget(
        ownerKey,
        captured.readDraftMessage,
        (text, selection) => {
          captured.onChangeDraftMessage(text, selection);
          if (ownsDraft()) {
            latestInput.current.onChangeSelection(selection);
          }
        },
        () =>
          (ownsDraft() ? latestInput.current : captured).readSelection?.() ?? captured.selection,
      ),
      readResetGeneration: captured.readResetGeneration,
      waitForDraft: captured.waitForDraft,
      label: captured.label,
      recordingHandler: captured.recordingHandler ?? null,
      computer:
        first === null
          ? null
          : createComputerVoice({
              hosts: [first, ...others],
              decode: decodeRecording,
              onChosen: captured.onComputerChosen,
              openSetup: (hostId) =>
                leaveSheet(() =>
                  rootNavigationRef.dispatch(
                    StackActions.push("SettingsComputer", { hostId, page: "dictation" }),
                  ),
                ),
            }),
      open: () => {
        // The inspector's private stack can still report its thread after the pane closes.
        const root = rootNavigationRef.getRootState();
        if (!root) return;
        const { routes, index } = root;
        // Reopening a recording creates a new route key. Sidebar selection can also reuse
        // the old key for another thread, so match the draft before popping to it.
        const at = routes.findLastIndex((entry) => {
          if (entry.key === route.key && (entry.params === route.params || ownsDraft()))
            return true;
          if (entry.name === "Issue" && route.name === "Issue") {
            const key = selectedIssueKeyOf(route.params);
            return key !== null && selectedIssueKeyOf(entry.params) === key;
          }
          if (entry.name !== "Thread" || route.name !== "Thread") return false;
          const current = entry.params as ReactNavigation.RootParamList["Thread"];
          const original = route.params as ReactNavigation.RootParamList["Thread"];
          if (isNewTaskDraftKey(ownerKey)) return current?.draft?.draftId === ownerKey;
          return (
            original?.threadId !== undefined &&
            current?.threadId === original.threadId &&
            current.environmentId === original.environmentId
          );
        });
        if (at !== -1) {
          if (at !== index) rootNavigationRef.dispatch(StackActions.pop(index - at));
          return;
        }
        // Project picker routes create a new draft unless we reopen the one they created.
        const params =
          route.name === "Thread" && isNewTaskDraftKey(ownerKey)
            ? { draft: { draftId: ownerKey } }
            : route.params;
        rootNavigationRef.dispatch(StackActions.push(route.name, params));
      },
    });
  }, [leaveSheet, input.ownerKey, route.key, route.name, route.params, session]);
  const owns = global.ownerKey === input.ownerKey;
  const globalNote = !global.ownerFocused && global.state.errorCode === "no-speech";
  const state = owns && !globalNote ? global.state : IDLE_STATE;
  const isBusy = voiceInputBlocksSubmission(state);
  const sendPending =
    global.pendingSendOwnerKey !== null && global.pendingSendOwnerKey === input.ownerKey;
  const isAvailable =
    isBusy ||
    ((hostId !== null || global.isAvailable || !!input.recordingHandler) && !global.isBusy);
  const micVisible =
    isAvailable &&
    !isBusy &&
    hostId === null &&
    input.ownerKey !== null &&
    !input.hidden &&
    !input.recordingHandler;
  const prewarmConnection = useAtomValue(voicePrewarmConnectionAtom);
  useFocusEffect(
    useCallback(() => {
      if (micVisible && prewarmConnection) {
        prewarmVoiceDestination(prewarmConnection, () =>
          appAtomRegistry.get(voiceInputAvailableAtom),
        );
      }
    }, [micVisible, prewarmConnection]),
  );
  const errorAction =
    state.phase !== "error"
      ? null
      : state.errorAction === "settings"
        ? {
            label: gt`Open Settings`,
            onPress: () => {
              global.cancel();
              void Linking.openSettings();
            },
          }
        : global.keepsRecording
          ? { label: gt`Try again`, onPress: start }
          : null;
  const service = global.notice && serviceName(global.notice.engine);
  const notice: DictationNotice | null =
    !owns || !global.notice || state.phase === "error"
      ? null
      : {
          text: service
            ? gt`${{ computer: global.notice.computer }} transcribes this with ${{ provider: service }}. Change it in Voice settings.`
            : gt`${{ computer: global.notice.computer }} transcribes this with its local model. Change it in Voice settings.`,
          onPress: () =>
            leaveSheet(() => rootNavigationRef.dispatch(StackActions.push("SettingsVoice"))),
          onDismiss: () => session.dismissNotice(),
        };
  return {
    errorAction,
    notice,
    secondsLeft:
      owns && global.secondsLeft !== null && global.secondsLeft <= COUNTDOWN_SECONDS
        ? global.secondsLeft
        : null,
    dictationEdit: session.dictationEditFor(input.ownerKey),
    isAvailable,
    state,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    draftHadText: owns && global.draftHadText,
    rawAudio: owns && global.rawAudio,
    isBusy,
    freezesEditor: isBusy && (!input.readResetGeneration || sendPending),
    canApplySuggestion: () =>
      !latestInput.current.disabled &&
      latestInput.current.ownerKey === input.ownerKey &&
      session.getSnapshot().pendingSendOwnerKey !== input.ownerKey,
    blocksSubmission: isBusy,
    start,
    stop: global.stop,
    cancel: global.cancel,
    discard: useCallback(() => session.cancel(input.ownerKey), [session, input.ownerKey]),
    sendPending,
    /** Finishes dictation and calls `send` once the transcript is in the draft. */
    queueSend: (send: () => void) =>
      input.ownerKey !== null && session.queueSend(input.ownerKey, send),
  };
}
