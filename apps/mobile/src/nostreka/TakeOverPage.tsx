import { useNavigation } from "@react-navigation/native";
import type { PageRequest } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useSyncExternalStore } from "react";

import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { type AskedRequest, follow, returnedPages } from "./pageRequest";

/** Whether this phone has already handed back the page of a request. */
export const useReturnedPage = (request: AskedRequest | undefined) =>
  useSyncExternalStore(returnedPages.subscribe, () =>
    request === undefined ? undefined : returnedPages.get(request),
  );

/** Following a request is a fresh choice each time. The route only names it. */
export function pageRoute(input: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly page: PageRequest;
  readonly instruction: string;
  readonly request: AskedRequest;
}) {
  const { environmentId, threadId, page } = input;
  const help = follow(page, input.instruction, input.request);
  return { environmentId, threadId, tabId: page.tabId, help: help.id };
}

/** Leads the person to the page an agent needs them on, already in control. */
export function TakeOverPage({
  disabled,
  onOpen,
  ...target
}: Parameters<typeof pageRoute>[0] & {
  readonly disabled?: boolean;
  /** Closes what would stay in front of the page. */
  readonly onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const returned = useReturnedPage(target.request);
  if (returned)
    return (
      <AppText accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
        {returned === "answered"
          ? gt`The page is back. The agent goes on.`
          : gt`The page is back. Confirm it here, so that the agent goes on.`}
      </AppText>
    );
  return (
    <Button
      tone="primary"
      icon="globe"
      label={gt`Take over page`}
      disabled={disabled}
      onPress={() => {
        onOpen?.();
        navigation.navigate("ThreadBrowserPreview", pageRoute(target));
      }}
    />
  );
}
