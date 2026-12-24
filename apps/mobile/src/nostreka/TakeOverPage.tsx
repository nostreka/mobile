import { useNavigation } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import type { Asked } from "./remotePages.mjs";
import { followPage, useIsOver, useReturnedPage } from "./remotePagesStore";

/** Leads the person to the page an agent needs them on, already in control. */
export function TakeOverPage({
  environmentId,
  threadId,
  asked,
  disabled,
  onOpen,
}: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly asked: Asked;
  readonly disabled?: boolean;
  /** Closes what would stay in front of the page. */
  readonly onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const returned = useReturnedPage(asked.id);
  const over = useIsOver(asked.id);
  if (returned === "changed") return null;
  if (returned)
    return (
      <AppText accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
        {returned === "answered"
          ? gt`The page is back. The agent goes on when its computer answers.`
          : gt`The page is back. Confirm it here, so that the agent goes on.`}
      </AppText>
    );
  return (
    <Button
      tone="primary"
      icon="globe"
      label={gt`Take over page`}
      disabled={disabled || over}
      onPress={() => {
        onOpen?.();
        navigation.navigate(
          "ThreadBrowserPreview",
          followPage(EnvironmentId.make(environmentId), threadId, asked),
        );
      }}
    />
  );
}
