import { useNavigation } from "@react-navigation/native";
import { use } from "react";

import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { Timeline } from "../../nostreka/Timeline";
import { useWorkspaceState } from "../../state/workspace";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { openSettings } from "../settings/settings-navigation";

export function HomeRouteScreen() {
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const primary = use(NativePrimaryColumnContext);
  const navigation = useNavigation();
  const { state } = useWorkspaceState();
  if (layout.usesSplitView && !primary) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={state.hasConnections}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onStartNewTask={startNewTask}
      />
    );
  }
  return <Timeline selectedThreadKey={primary?.selectedThreadKey ?? null} />;
}
