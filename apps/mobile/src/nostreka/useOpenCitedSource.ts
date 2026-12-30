import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use } from "react";
import * as Dialog from "../components/ui/Dialog";
import { citationOf, type CitedSource } from "./citedSource";
import { isTetCallError, nostrekaTetClient as tet, type TetThreadRef } from "./tetClient";
import { LeaveSheetContext } from "./useOpenTetLink";

const spaceOf = ({ environmentId, threadId }: TetThreadRef) =>
  tet
    .getSnapshot()
    .threadSpaces?.assignments.find(
      ({ ref }) => ref.environmentId === environmentId && ref.threadId === threadId,
    )?.spaceId;

/**
 * Opens an entry that an answer cites, as far as the Space of the conversation may see it. `from`
 * is that Space or the thread. Returns false for any other link.
 */
export function useOpenCitedSource(from: string | TetThreadRef = "personal") {
  const gt = useGT();
  const navigation = useNavigation();
  const leaveSheet = use(LeaveSheetContext);
  return (href: string): boolean => {
    const cited = citationOf(href);
    if (!cited) return false;
    const spaceId = typeof from === "string" ? from : (spaceOf(from) ?? "personal");
    void tet.call<CitedSource>("citedSource", spaceId, { ...cited }).then(
      ({ spaceId: place, name }) => {
        leaveSheet?.();
        navigation.dispatch(StackActions.push("TetDocument", { spaceId: place, name, cited }));
      },
      (error: unknown) =>
        Dialog.alert(
          gt`Could not open the source`,
          isTetCallError(error) && error.status === 404
            ? gt`This source is no longer available here.`
            : gt`Check your connection and try again.`,
        ),
    );
    return true;
  };
}
