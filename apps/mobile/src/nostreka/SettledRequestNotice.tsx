import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback } from "react";
import { View } from "react-native";

import { Notice } from "../components/ui/Notice";
import { appAtomRegistry } from "../state/atom-registry";
import { notificationRequestAtom } from "../state/threads";

function forget() {
  if (appAtomRegistry.get(notificationRequestAtom)?.settled)
    appAtomRegistry.set(notificationRequestAtom, null);
}

/** Shown in the conversation a notification opened when its request was answered elsewhere. */
export function SettledRequestNotice({
  environmentId,
  threadId,
}: {
  readonly environmentId: string;
  readonly threadId: string;
}) {
  const gt = useGT();
  const target = useAtomValue(notificationRequestAtom);
  useFocusEffect(useCallback(() => forget, []));
  if (!target?.settled || target.environmentId !== environmentId || target.threadId !== threadId)
    return null;
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
      <Notice
        icon="checkmark.circle"
        message={gt`This no longer waits for you.`}
        onDismiss={forget}
      />
    </View>
  );
}
