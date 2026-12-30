import { StackActions, useNavigation } from "@react-navigation/native";
import type { FileRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as Dialog from "../components/ui/Dialog";
import { mergeHits, type SearchPage } from "./fileSearch";
import { Action } from "./TetControls";
import { nostrekaTetClient as tet, type TetThreadRef } from "./tetClient";

export function ShowInFiles({
  fileRef,
  name,
  thread,
}: {
  fileRef: FileRef | undefined;
  name: string;
  thread?: TetThreadRef | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const enabled = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.fileSearchVersion === 1,
  );
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- An answer for a message that left the screen cannot open the reader.
  useEffect(() => () => request.current?.abort(), []);
  if (!enabled || fileRef?.delivery !== "confirmed") return null;
  const { spaceId, revisionId } = fileRef;
  const open = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    const result = await tet
      .call<SearchPage>("fileSearch", spaceId, { revisionIds: [revisionId] }, controller.signal)
      .catch(() => null);
    request.current = null;
    if (controller.signal.aborted) return;
    setLoading(false);
    if (!navigation.isFocused()) return;
    const entry = mergeHits([], result?.items ?? []).find(
      (e) => e.spaceId === spaceId && e.revisionId === revisionId,
    );
    if (!entry) {
      Dialog.alert(gt`This version is unavailable`);
      return;
    }
    navigation.dispatch(StackActions.push("SpaceFiles", { spaceId, show: entry, thread }));
  };
  return (
    <Action
      label={gt`Show in Files`}
      accessibilityLabel={gt`Show ${{ name }} in Files`}
      disabled={loading}
      onPress={() => void open()}
    />
  );
}
