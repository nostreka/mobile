import type { ThreadHandoffNewProject } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { AppText as Text } from "../components/ui/AppText";

/** What a move will add on the other computer, shown before the person agrees. */
export function AddedProject(props: {
  readonly project: ThreadHandoffNewProject;
  readonly machine: string;
}) {
  const gt = useGT();
  const { title, repository } = props.project;
  return (
    <Text className="py-3 text-sm text-foreground-secondary">
      {repository === undefined
        ? gt`“${{ project: title }}” will be added on ${{ machine: props.machine }}.`
        : gt`“${{ project: title }}” (${{ repository }}) will be added on ${{ machine: props.machine }}.`}
    </Text>
  );
}
