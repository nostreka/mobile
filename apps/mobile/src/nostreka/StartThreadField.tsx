import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, Pressable, Text, TextInput, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { makeTurnCommandMetadata } from "../lib/commandMetadata";
import { useEnvironmentServerConfig } from "../state/entities";
import { spaceDraftKey } from "../state/new-task-draft-key";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import {
  composerDraftsLoadedAtom,
  setComposerDraftText,
  useComposerDraft,
} from "../state/use-composer-drafts";
import { useLandscapeColors } from "./Landscape";
import { draftDestination } from "./shell";
import { startDraftThread } from "./startThread";
import { Action } from "./TetControls";
import { useDraftModel } from "./useModelRouting";
import { useReading } from "./useReading";

/** Starts a thread in this Space at once, on the computer that started the last one. */
export function StartThreadField({ spaceId, spaceName }: { spaceId: string; spaceName: string }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const select = useSelectWorkspaceDetail();
  const draftKey = spaceDraftKey(spaceId);
  const draft = useComposerDraft(draftKey);
  const loaded = useAtomValue(composerDraftsLoadedAtom);
  const { hosts, state } = useReading();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  // The draft names a computer once the full composer has opened it.
  const chosen = draft.project?.environmentId;
  const { id } = draftDestination(
    hosts,
    state,
    chosen && state(chosen) === "live" ? chosen : undefined,
    AsyncResult.isSuccess(preferences) ? preferences.value.lastThreadComputer : undefined,
  );
  const environmentId = id ? EnvironmentId.make(id) : null;
  const live = environmentId !== null && state(environmentId) === "live";
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const config = useEnvironmentServerConfig(environmentId);
  const { model, mode, blocked, autoTier } = useDraftModel(draftKey, config, environmentId);
  const [metadata, setMetadata] = useState(makeTurnCommandMetadata);
  const [sending, setSending] = useState(false);
  const starting = useRef(false);
  const written = draft.text.trim() !== "" || draft.attachments.length > 0;
  const problem = !live
    ? gt`No computers are online. You can send when one reconnects.`
    : !config || !model || !mode
      ? gt`Connecting…`
      : !operate
        ? gt`This connection cannot change threads.`
        : blocked;
  const start = async () => {
    if (starting.current || problem || !environmentId || !model || !mode) return;
    starting.current = true;
    setSending(true);
    const started = await startDraftThread(
      {
        draftKey,
        environmentId,
        spaceId,
        metadata,
        model,
        mode,
        ...(autoTier ? { autoTier } : {}),
      },
      gt,
    );
    starting.current = false;
    setSending(false);
    if (!started) return;
    setMetadata(makeTurnCommandMetadata());
    void save({ lastThreadComputer: environmentId });
    Keyboard.dismiss();
    select({ name: "Thread", params: { environmentId, threadId: started.threadId } });
    started.clearDraft();
  };
  const label = gt`Start a thread in ${{ space: spaceName }}`;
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
          onChangeText={(text) => setComposerDraftText(draftKey, text)}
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
      {draft.attachments.length ? (
        <Text style={{ color: colors.muted, fontSize: 13, paddingHorizontal: 16 }}>
          {gt`Attachments: ${{ count: draft.attachments.length }}`}
        </Text>
      ) : null}
      {!hosts.length ? (
        <View style={{ alignItems: "flex-start", paddingHorizontal: 8 }}>
          <Action
            label={gt`Connect a computer to send`}
            onPress={() => navigation.navigate("ConnectOnboarding")}
          />
        </View>
      ) : written && !sending && problem ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: colors.muted, fontSize: 13, paddingHorizontal: 16 }}
        >
          {problem}
        </Text>
      ) : null}
    </View>
  );
}
