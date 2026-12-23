import { useAtomValue } from "@effect/atom-react";
import type {
  BackgroundCommandResult,
  EnvironmentId,
  OrchestrationV2PendingBackgroundTask,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { appAtomRegistry } from "../state/atom-registry";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQuery } from "../state/query";
import { environmentServerConfigsAtom } from "../state/server";
import { environmentShell } from "../state/shell";
import { useAtomCommand } from "../state/use-atom-command";

/** A command this thread left running, not one of a subagent's. */
export const isOwnBackgroundCommand = (
  task: OrchestrationV2PendingBackgroundTask,
  threadId: ThreadId,
) => task.kind === "command" && (task.sourceThreadId ?? threadId) === threadId;

function inspectAtom(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  { runId, taskId }: OrchestrationV2PendingBackgroundTask,
) {
  return runId === undefined
    ? null
    : orchestrationEnvironment.backgroundCommandState({
        environmentId,
        input: { threadId, runId, taskId },
      });
}

/** Asks the computer about these commands again. */
export function refreshBackgroundCommands(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  tasks: readonly OrchestrationV2PendingBackgroundTask[],
) {
  for (const task of tasks) {
    const atom = isOwnBackgroundCommand(task, threadId)
      ? inspectAtom(environmentId, threadId, task)
      : null;
    if (atom !== null) appAtomRegistry.refresh(atom);
  }
}

/** Whether one background command still runs, and a way to stop only that one. */
export function StopBackgroundCommand({
  environmentId,
  threadId,
  task,
  ambiguous,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly task: OrchestrationV2PendingBackgroundTask;
  /** Another command has the same IDs, so a stop could end the wrong one. */
  readonly ambiguous: boolean;
}) {
  const gt = useGT();
  const command = useAtomCommand(orchestrationEnvironment.backgroundCommand, {
    reportFailure: false,
  });
  const permitted = useAtomValue(
    orchestrationEnvironment.backgroundCommand.permissionAtom(environmentId),
  );
  const live = useAtomValue(environmentShell.statusAtom(environmentId)) === "live";
  const offered = useAtomValue(
    environmentServerConfigsAtom,
    (configs) => configs.get(environmentId)?.environment.capabilities.backgroundCommand === true,
  );
  const { runId, taskId, awaited } = task;
  const separate = runId !== undefined && !ambiguous;
  const available = live && permitted && offered && separate && !awaited;
  const checked = useEnvironmentQuery(
    available ? inspectAtom(environmentId, threadId, task) : null,
  );
  const [stop, setStop] = useState<BackgroundCommandResult["status"] | "stopping" | null>(null);
  const status =
    stop ??
    (checked.isPending ? "checking" : checked.error !== null ? "failed" : checked.data?.status);
  const ports = checked.data?.ports;

  const stopCommand = async () => {
    if (runId === undefined) return;
    setStop("stopping");
    const result = await command({
      environmentId,
      input: { threadId, runId, taskId, action: "stop" },
    });
    setStop(result._tag === "Success" ? result.value.status : "failed");
  };

  const text = () => {
    if (awaited) return gt`The agent is waiting for this command`;
    if (!live) return gt`Computer offline. Reconnect to check or stop commands.`;
    if (!permitted) return null;
    if (!offered) return gt`Update Nostreka AI on this computer to stop commands.`;
    if (!separate || status === "unsupported")
      return gt`Can’t stop separately. To stop all commands, settle the thread from its desktop tab menu.`;
    switch (status) {
      case "stopping":
        return gt`Stopping…`;
      case "stopped":
        return gt({ context: "background command state" })`Stopped`;
      case "finished":
        return gt`Already finished`;
      case "failed":
        return stop !== null
          ? gt`Stop wasn’t confirmed. Pull down to check.`
          : gt`Command unavailable. Pull down to retry.`;
      case "running":
        return ports?.length
          ? gt`Ports ${{ ports: ports.join(", ") }}`
          : gt({ context: "background command state" })`Running`;
      default:
        return gt`Checking…`;
    }
  };
  const label = text();
  if (label === null) return null;
  return (
    <View className="min-h-9 flex-row items-center gap-3">
      <Text accessibilityLiveRegion="polite" className="flex-1 text-xs text-foreground-muted">
        {label}
      </Text>
      {available && status === "running" ? (
        <Button
          label={gt({ context: "verb, stops one background command" })`Stop`}
          tone="danger"
          onPress={() => void stopCommand()}
        />
      ) : null}
    </View>
  );
}
