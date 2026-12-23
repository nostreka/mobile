import { useNavigationState } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { Timeline } from "../../../nostreka/Timeline";

type Route = { readonly name: string; readonly params?: object };

function selectedThreadKey(state: { readonly index: number; readonly routes: readonly Route[] }) {
  const params = state.routes
    .slice(0, state.index + 1)
    .findLast((route) => route.name.startsWith("Thread"))?.params;
  if (
    !params ||
    !("environmentId" in params) ||
    !("threadId" in params) ||
    typeof params.environmentId !== "string" ||
    typeof params.threadId !== "string"
  ) {
    return null;
  }
  try {
    return scopedThreadKey(
      EnvironmentId.make(params.environmentId),
      ThreadId.make(params.threadId),
    );
  } catch {
    return null;
  }
}

/** The thread list in the workspace's sidebar column. */
export function WorkspaceThreadSidebar() {
  return <Timeline sidebar selectedThreadKey={useNavigationState(selectedThreadKey)} />;
}
