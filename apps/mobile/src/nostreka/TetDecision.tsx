import { useGT } from "gt-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { brandHeading } from "../components/brandAssets";
import { Button } from "../components/ui/Button";
import { Sheet } from "../components/ui/Sheet";
import { useLandscapeColors } from "./Landscape";
import { boardTaskOf, isClosed, stageOf } from "./taskBoard";
import { StageMark, TaskState } from "./TaskState";
import { Action, styles } from "./TetControls";
import { TetCard, TetMarkdown } from "./TetMessage";
import { LeaveSheetContext } from "./useOpenTetLink";
import { readTask, useEditedTask } from "./useTaskBoard";
import { isTetConflict, nostrekaTetClient as tet, type TetTask } from "./tetClient";

/** A task that waits for the person, who answers it here when their home can take the answer. */
export function TetDecision({
  spaceId,
  issue,
  onClose,
}: {
  spaceId: string;
  issue: string;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [task, setTask] = useState<(TetTask & { readAt: number }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<"stale" | "failed" | null>(null);
  const open = useRef<AbortSignal | null>(null);
  const deciding = useRef(false);
  const load = useCallback(
    (signal: AbortSignal) =>
      void readTask(spaceId, issue, signal).then(setTask, () => {
        if (!signal.aborted) setFailed(true);
      }),
    [spaceId, issue],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the task from Tet's home while the sheet is open
  useEffect(() => {
    const request = new AbortController();
    open.current = request.signal;
    load(request.signal);
    return () => request.abort();
  }, [load]);
  const proposal = task?.proposal;
  const asked = useEditedTask(boardTaskOf(task, spaceId, issue), task?.readAt ?? 0);
  const body = asked?.body ?? task?.body;
  const resolve = async (id: string, action: "keep" | "close") => {
    const sheet = open.current;
    if (deciding.current || !sheet) return;
    deciding.current = true;
    setSending(true);
    setError(null);
    try {
      await tet.resolveTaskProposal(spaceId, id, action);
      // Closed meanwhile: the list may already show another task.
      if (!sheet.aborted) onClose();
    } catch (cause) {
      deciding.current = false;
      setError(isTetConflict(cause) ? "stale" : "failed");
      setSending(false);
    }
  };
  const blocked = sending || error === "stale";
  return (
    <Sheet title={`#${issue}`} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        // On iOS a sheet reports each touch twice. With "handled", the second one takes the tap away
        // from the button while the keyboard is open.
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16 }}
      >
        {task ? (
          <>
            <Text
              selectable
              accessibilityRole="header"
              style={[brandHeading, { color: colors.text, fontSize: 18, marginBottom: 14 }]}
            >
              {task.title}
            </Text>
            {proposal ? (
              <TetCard accent={colors.question}>
                <Text style={{ color: colors.question, fontSize: 15, fontWeight: "600" }}>
                  {proposal.duplicate
                    ? gt`Close as a duplicate of #${{ issue: proposal.duplicate }}?`
                    : proposal.reason === "done"
                      ? gt`Close as completed?`
                      : gt`Close as obsolete?`}
                </Text>
                <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 21 }}>
                  {proposal.evidence}
                </Text>
                {error ? (
                  <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                    {error === "stale"
                      ? gt`This proposal is out of date. Reopen the task.`
                      : gt`Couldn’t save your decision. Check the task.`}
                  </Text>
                ) : null}
                <View style={styles.buttons}>
                  <Button
                    tone="primary"
                    label={gt`Close task`}
                    disabled={blocked}
                    onPress={() => void resolve(proposal.id, "close")}
                  />
                  <Button
                    tone="outline"
                    label={gt`Keep open`}
                    disabled={blocked}
                    onPress={() => void resolve(proposal.id, "keep")}
                  />
                </View>
              </TetCard>
            ) : asked ? (
              <View style={{ marginBottom: 14, gap: 10, alignItems: "stretch" }}>
                <StageMark stage={stageOf(asked)} size={15} />
                <LeaveSheetContext value={onClose}>
                  <TaskState
                    task={asked}
                    onAnswered={(answered) => {
                      // An answered task stays, because it can go to an agent from here.
                      if (isClosed(answered) && !open.current?.aborted) onClose();
                    }}
                  />
                </LeaveSheetContext>
              </View>
            ) : (
              <Text style={{ color: colors.muted, lineHeight: 20, marginBottom: 14 }}>
                {gt`Settle this one with Tet, or in the task on a computer.`}
              </Text>
            )}
            {body ? (
              <LeaveSheetContext value={onClose}>
                <TetMarkdown text={body} spaceId={spaceId} />
              </LeaveSheetContext>
            ) : null}
          </>
        ) : failed ? (
          <View style={{ alignItems: "center" }}>
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {gt`Couldn’t open this task.`}
            </Text>
            <Action
              label={gt`Try again`}
              onPress={() => {
                setFailed(false);
                if (open.current) load(open.current);
              }}
            />
          </View>
        ) : (
          <Text style={{ color: colors.muted, textAlign: "center", padding: 24 }}>
            {gt`Loading…`}
          </Text>
        )}
      </ScrollView>
    </Sheet>
  );
}
