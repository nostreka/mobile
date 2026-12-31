import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Keyboard, Pressable, Text, TextInput, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { makeTurnCommandMetadata } from "../lib/commandMetadata";
import { appAtomRegistry } from "../state/atom-registry";
import { useEnvironmentServerConfig } from "../state/entities";
import { spaceFieldDraftKey } from "../state/new-task-draft-key";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import {
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
  useComposerDraft,
} from "../state/use-composer-drafts";
import { useLandscapeColors } from "./Landscape";
import { draftDestination } from "./shell";
import { startingDraftsAtom, writeDraftText } from "./startingDrafts";
import { startDraftThread } from "./startThread";
import { Action } from "./TetControls";
import { useDraftModel } from "./useModelRouting";
import { useOpenFromPage } from "./useOpenFromPage";
import { useReading } from "./useReading";

/** Starts a thread in this Space at once, on the computer that started the last one. */
export function StartThreadField({
  home,
  spaceId,
  projectId = null,
  field = spaceId,
  lostSpace = false,
  statusQuestion,
  children,
}: {
  home: string;
  spaceId: string;
  projectId?: string | null;
  /** Names the draft, when the field stays while the Space changes. */
  field?: string;
  /** The chosen Space is gone, so the person picks again before this can go out. */
  lostSpace?: boolean;
  /** Asked with one tap. */
  statusQuestion: string | null;
  /** Stands before the button that sends. */
  children?: ReactNode;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const open = useOpenFromPage();
  const draftKey = spaceFieldDraftKey(home, field);
  const draft = useComposerDraft(draftKey);
  const loaded = useAtomValue(composerDraftsLoadedAtom);
  const { hosts, state } = useReading();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const { id } = draftDestination(
    hosts,
    state,
    undefined,
    AsyncResult.isSuccess(preferences) ? preferences.value.lastThreadComputer : undefined,
  );
  const environmentId = id ? EnvironmentId.make(id) : null;
  const live = environmentId !== null && state(environmentId) === "live";
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const config = useEnvironmentServerConfig(environmentId);
  const { model, mode, blocked, autoTier } = useDraftModel(draftKey, config, environmentId);
  const [metadata, setMetadata] = useState(makeTurnCommandMetadata);
  const sending = useAtomValue(startingDraftsAtom).has(draftKey);
  const written = draft.text.trim() !== "";
  const problem = lostSpace
    ? gt`Choose a Space`
    : !live
      ? gt`No computers are online. You can send when one reconnects.`
      : !config || !model || !mode
        ? gt`Connecting…`
        : !operate
          ? gt`This connection cannot change threads.`
          : blocked;
  const start = async () => {
    if (problem || !environmentId || !model || !mode) return;
    const started = await startDraftThread(
      {
        draftKey,
        environmentId,
        spaceId,
        ...(projectId ? { projectId } : {}),
        metadata,
        model,
        mode,
        ...(autoTier ? { autoTier } : {}),
      },
      gt,
    );
    if (!started) return;
    setMetadata(makeTurnCommandMetadata());
    void save({ lastThreadComputer: environmentId });
    started.clearDraft();
    // Gone to another page while it was starting: the thread must not open over that one.
    if (!navigation.isFocused()) {
      Dialog.alert(gt`Thread started`, gt`You will find it in Threads.`);
      return;
    }
    Keyboard.dismiss();
    open({ name: "Thread", params: { environmentId, threadId: started.threadId } });
  };
  const ask = (question: string) => {
    if (!loaded || problem || !environmentId || !model || !mode) return;
    if (appAtomRegistry.get(startingDraftsAtom).has(draftKey)) return;
    if (getComposerDraftSnapshot(draftKey).text !== "") return;
    writeDraftText(draftKey, question);
    void start();
  };
  const label = gt`Ask, decide or hand something over`;
  const statusQuestionLabel = gt`How do things stand?`;
  const showStatusQuestion =
    loaded && statusQuestion !== null && !sending && draft.text === "" && !problem;
  const disabled = !loaded || sending || !written || problem !== null;
  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          borderRadius: 24,
          borderWidth: 1,
          borderColor: colors.rim,
          backgroundColor: colors.quiet,
        }}
      >
        <TextInput
          accessibilityLabel={label}
          placeholder={label}
          placeholderTextColor={colors.muted}
          multiline
          editable={loaded && !sending}
          submitBehavior="submit"
          returnKeyType="send"
          onSubmitEditing={() => void start()}
          value={draft.text}
          onChangeText={(text) => writeDraftText(draftKey, text)}
          style={{
            flex: 1,
            minHeight: 48,
            maxHeight: 140,
            paddingLeft: 16,
            paddingRight: 4,
            paddingTop: 13,
            paddingBottom: 13,
            fontSize: 16,
            color: colors.text,
          }}
        />
        {children}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt({ context: "verb, sends a message" })`Send`}
          accessibilityState={{ disabled, busy: sending }}
          disabled={disabled}
          onPress={() => void start()}
          style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
        >
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: disabled ? colors.surface : colors.night ? "#c9dcff" : colors.accent,
            }}
          >
            <SymbolView
              name="arrow.up"
              size={16}
              weight="semibold"
              tintColor={disabled ? colors.muted : colors.night ? "#13284e" : "#fff"}
            />
          </View>
        </Pressable>
      </View>
      {!hosts.length ? (
        <View style={{ alignItems: "flex-start", paddingHorizontal: 8 }}>
          <Action
            label={gt`Connect a computer to send`}
            onPress={() => navigation.navigate("ConnectOnboarding")}
          />
        </View>
      ) : sending || (written && problem) ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: colors.muted, fontSize: 13, paddingHorizontal: 16 }}
        >
          {sending ? gt`Starting…` : problem}
        </Text>
      ) : showStatusQuestion && statusQuestion ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => ask(statusQuestion)}
          style={({ pressed }) => ({
            alignSelf: "flex-start",
            minHeight: 44,
            maxWidth: "100%",
            justifyContent: "center",
            paddingHorizontal: 14,
            paddingVertical: 9,
            borderRadius: 22,
            borderWidth: 1,
            borderColor: colors.rim,
            backgroundColor: pressed ? colors.surface : colors.quiet,
          })}
        >
          <Text style={{ color: colors.text, fontSize: 14, fontWeight: "600" }}>
            {statusQuestionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
