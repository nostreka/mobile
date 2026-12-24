// Adapted from nostreka/nostreka@38e72c087a24fa47a1a8fa37fbd042459d69d940 (client/background-commands.mjs).
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import type { OrchestrationV2PendingBackgroundTask } from "@t3tools/contracts";
import { isPullRequestWatchTask } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

// A provider's description can be the entire shell command, including credentials.
// Only display a known executable, never its path, arguments or environment.
const programs =
  /^(?:[\w./-]*\/)?(node|npm|npx|pnpm|yarn|bun|deno|vite|next|python3?|ruby|go|cargo|java|dotnet|sleep|bash|sh|zsh)(?=\s|$)/;

export const backgroundCommandName = (command: string) =>
  programs.exec(commandDisplayText(command))?.[1];

/** Replaces each command's description with its safe name, or `unknown`. */
export const withCommandNames = (
  tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
  unknown: string,
) =>
  tasks.map((task) =>
    (task.kind === "command" || task.kind === "monitor" || task.command !== undefined) &&
    !isPullRequestWatchTask(task)
      ? {
          ...task,
          description: backgroundCommandName(task.command || task.description || "") ?? unknown,
        }
      : task,
  );
