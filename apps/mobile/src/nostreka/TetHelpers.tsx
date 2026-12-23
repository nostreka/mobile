import { useGT } from "gt-react-native";
import { useRef } from "react";
import { ScrollView, Text, View } from "react-native";
import { Sheet } from "../components/ui/Sheet";
import { useLandscapeColors } from "./Landscape";
import { TetMatterCard } from "./TetMatterCard";
import { LeaveSheetContext } from "./useOpenTetLink";
import { matterNeedsReply, type TetMatter, type TetThreadRef } from "./tetClient";

/** Every helper of this conversation, the ones waiting for the person first. */
export function TetHelpers({
  matters,
  target,
  focused,
  threadId,
  disabled,
  openThread,
  onClose,
}: {
  matters: readonly TetMatter[];
  /** The helper to open and scroll to. */
  target: string | undefined;
  /** A notification led here, so the target's heading takes accessibility focus. */
  focused: boolean;
  threadId: string;
  disabled: boolean;
  openThread: (thread: TetThreadRef) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const shown = useRef(false);
  const newest = [...matters].reverse();
  const ordered = [
    ...newest.filter(matterNeedsReply),
    ...newest.filter((matter) => !matterNeedsReply(matter)),
  ];
  return (
    <Sheet title={gt`Helpers`} onClose={onClose}>
      <ScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16 }}
      >
        {ordered.length ? null : (
          <Text style={{ color: colors.muted, textAlign: "center", padding: 24 }}>
            {gt`No helpers yet`}
          </Text>
        )}
        <LeaveSheetContext value={onClose}>
          {ordered.map((matter) => (
            <View
              key={matter.id}
              onLayout={
                matter.id === target
                  ? (event) => {
                      if (shown.current) return;
                      shown.current = true;
                      scroll.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: false });
                    }
                  : undefined
              }
            >
              <TetMatterCard
                matter={matter}
                expanded={matter.id === target || matterNeedsReply(matter)}
                focused={focused && matter.id === target}
                threadId={threadId}
                disabled={disabled}
                openThread={openThread}
              />
            </View>
          ))}
        </LeaveSheetContext>
      </ScrollView>
    </Sheet>
  );
}
