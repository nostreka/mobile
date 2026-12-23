import type { EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";

import { environmentCatalog } from "../connection/catalog";
import { useAtomCommand } from "../state/use-atom-command";
import { nostrekaConnectSession } from "./connectSession";

/** Retries Connect and the given computers now. `trying` lasts long enough for them to answer. */
export function useReconnect(offline: readonly EnvironmentId[]) {
  const retry = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const [trying, setTrying] = useState(false);
  const reconnect = async () => {
    setTrying(true);
    await Promise.all([
      nostrekaConnectSession.retryNow().catch(() => false),
      ...offline.map((id) => retry(id)),
      // A computer's own retry only starts here, so leave it time to answer.
      new Promise((resolve) => setTimeout(resolve, 3_000)),
    ]);
    setTrying(false);
  };
  return { trying, reconnect };
}
