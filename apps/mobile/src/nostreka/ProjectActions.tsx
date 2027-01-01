import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import * as Dialog from "../components/ui/Dialog";
import { IconMenu } from "./SpaceFileRows";
import { PageRow } from "./SpaceLists";
import { nostrekaTetClient as tet, type TetSpace } from "./tetClient";

export function useEditProject() {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const edit = async (
    project: TetSpace,
    change: Pick<TetSpace, "pinned" | "archived" | "pinnedFiles">,
  ) => {
    if (busy) return;
    setBusy(true);
    const scope = project.parentId ?? project.id;
    const title = project.name ?? project.id;
    try {
      await tet.call("editSpace", scope, { id: project.id, ...change });
      await tet.refreshCatalog();
    } catch {
      Dialog.alert(title, gt`Could not confirm the action. Try again.`);
    }
    setBusy(false);
  };
  return { busy, edit };
}

export function ProjectItem({
  title,
  subtitle,
  trailing,
  onPress,
  actions,
}: {
  title: string;
  subtitle?: string | undefined;
  trailing?: string | undefined;
  onPress: () => void;
  actions: readonly AppBarMenuItem[];
}) {
  const gt = useGT();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 8 }}>
      <View style={{ flex: 1 }}>
        <PageRow title={title} subtitle={subtitle} trailing={trailing} onPress={onPress} />
      </View>
      {actions.length ? (
        <IconMenu label={[gt`More`, title].join(", ")} icon="ellipsis" items={actions} />
      ) : null}
    </View>
  );
}

export function usePinAction() {
  const gt = useGT();
  return (pinned: boolean, disabled: boolean, onPress: () => void) => ({
    id: "pin",
    title: pinned
      ? gt({ context: "verb, thread action" })`Unpin`
      : gt({ context: "verb, thread action" })`Pin`,
    icon: pinned ? "pin.slash" : "pin",
    disabled,
    onPress,
  });
}
