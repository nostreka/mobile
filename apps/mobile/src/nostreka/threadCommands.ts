import {
  AuthFilesystemReadScope,
  AuthTerminalReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useMemo } from "react";

import type { HardwareKeyboardCommand } from "../features/keyboard/hardwareKeyboardCommands";
import { useEnvironmentScope } from "../state/session";

/** The palette and keyboard commands for an open thread whose screen its computer lets us read. */
export function useThreadCommands(
  environmentId: EnvironmentId | null,
): ReadonlySet<HardwareKeyboardCommand> {
  const files = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const terminal = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  return useMemo(
    () =>
      new Set<HardwareKeyboardCommand>([
        "agents",
        "copyThreadReference",
        ...(files ? (["files", "review"] as const) : []),
        ...(terminal ? (["terminal"] as const) : []),
      ]),
    [files, terminal],
  );
}
