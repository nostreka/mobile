import { useAtomValue } from "@effect/atom-react";
import type { DevLinksSnapshot, EnvironmentId, ThreadId } from "@t3tools/contracts";

import { useNowMinuteMs } from "../lib/clock";
import { useEnvironmentQuery } from "../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../state/server";

/** A thread's public links, or null where they cannot be used. Older servers are never asked. */
export function useDevLinks(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): Pick<DevLinksSnapshot, "online" | "links"> | null {
  const served = useAtomValue(
    environmentServerConfigsAtom,
    (configs) => configs.get(environmentId)?.environment.capabilities.devLinks === true,
  );
  const permitted = useAtomValue(serverEnvironment.createDevLink.permissionAtom(environmentId));
  const { data } = useEnvironmentQuery(
    served && permitted && threadId !== null
      ? serverEnvironment.devLinks({ environmentId, input: {} })
      : null,
  );
  const now = useNowMinuteMs(data !== null && data.links.length > 0);
  if (!data?.available) return null;
  return {
    online: data.online,
    links: data.links.filter(
      (link) => link.threadId === threadId && Date.parse(link.expiresAt) > now,
    ),
  };
}
