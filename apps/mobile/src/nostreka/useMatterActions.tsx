import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { Button } from "../components/ui/Button";
import { uuidv4 } from "../lib/uuid";
import { useLandscapeColors } from "./Landscape";
import { styles } from "./TetControls";
import {
  isTetRejection,
  matterDraftKey,
  nostrekaTetClient as tet,
  type MatterAction,
  type TetMatter,
} from "./tetClient";

/** Sends to a helper. `delivery` shows an action that Tet has not confirmed yet, with its Retry. */
export function useMatterActions({
  threadId,
  matter,
  disabled,
  onSent,
}: {
  threadId: string;
  matter: TetMatter;
  disabled: boolean;
  onSent?: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const key = matterDraftKey(threadId, matter);
  const draft = useSyncExternalStore(tet.subscribeDrafts, () => tet.getDraft(key));
  const sending = useSyncExternalStore(tet.subscribeDrafts, () => tet.isSending(key));
  const [error, setError] = useState<string | null>(null);
  const pending = draft.pendingMatter;
  const action = pending?.action;
  const message =
    !action || (!matter.thread && !("stop" in action))
      ? null
      : "text" in action
        ? action.text
        : "stop" in action
          ? gt`Stop`
          : "addToChats" in action
            ? gt`Add to Threads`
            : "dismiss" in action
              ? gt`Dismiss question`
              : action.decision === "accept"
                ? gt`Yes`
                : gt`No`;
  const send = async (action: MatterAction) => {
    if (disabled || sending) return;
    setError(null);
    try {
      await tet.writeMatter(threadId, matter, action, uuidv4);
    } catch (cause) {
      setError(
        isTetRejection(cause)
          ? gt`Tet rejected this request.`
          : gt`Could not confirm the action. Try again.`,
      );
      return;
    }
    onSent?.();
  };
  const unconfirmed = pending && !sending;
  const delivery =
    unconfirmed || error ? (
      <View style={{ gap: 8 }}>
        {unconfirmed ? (
          <>
            {message !== null ? (
              <Text
                style={{ color: colors.muted }}
              >{gt`Delivery unconfirmed · ${{ message }}`}</Text>
            ) : null}
            <View style={styles.buttons}>
              {message !== null ? (
                <Button
                  tone="primary"
                  label={gt`Retry`}
                  disabled={disabled}
                  onPress={() => void send(pending.action)}
                />
              ) : null}
              <Button
                tone="outline"
                label={gt({ context: "verb, discards a draft" })`Discard`}
                onPress={() => {
                  setError(null);
                  void tet
                    .discardMatterAction(key, pending)
                    .catch(() => setError(gt`Could not save the draft.`));
                }}
              />
            </View>
          </>
        ) : null}
        {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      </View>
    ) : null;
  return { key, draft, sending, blocked: disabled || sending || !!pending, send, delivery };
}
