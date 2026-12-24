// Adapted from nostreka/nostreka@38e72c087a24fa47a1a8fa37fbd042459d69d940 (client/background-commands.mjs).
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";

// A provider's description can be the entire shell command, including credentials.
// Only display a known executable, never its path, arguments or environment.
const programs =
  /^(?:[\w./-]*\/)?(node|npm|npx|pnpm|yarn|bun|deno|vite|next|python3?|ruby|go|cargo|java|dotnet|sleep|bash|sh|zsh)(?=\s|$)/;

export const backgroundCommandName = (command: string) =>
  programs.exec(commandDisplayText(command))?.[1];
