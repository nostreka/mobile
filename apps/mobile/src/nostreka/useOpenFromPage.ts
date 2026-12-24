import { StackActions, useNavigation } from "@react-navigation/native";
import { startOpeningDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import type { WorkspaceDetail } from "../features/layout/workspace/workspace-detail-selection";

/** Opens a thread or Tet on top of the page it was chosen on, so Back returns to that page. */
export function useOpenFromPage() {
  const navigation = useNavigation();
  return (detail: WorkspaceDetail) => {
    startOpeningDetail(detail);
    navigation.dispatch(StackActions.push(detail.name, detail.params));
  };
}
