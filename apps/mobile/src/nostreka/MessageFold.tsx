import { useGT, plural, part } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { Action } from "./TetControls";

/** Folds a long message from an agent or a helper. The desktop's useMessageFold uses the same limits. */
export function MessageFold({
  text,
  lineHeight,
  background,
  peer = false,
  expanded,
  onToggle,
  children,
}: {
  text: string;
  lineHeight: number;
  /** The card's own colour, for the fade over the last visible line. */
  background: string;
  /** A message sent by another agent; a helper's answer keeps more lines. */
  peer?: boolean;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const [long, setLong] = useState(false);
  const folded = long && !expanded;
  const count = text.match(/\S+/gu)?.length ?? 0;
  return (
    <>
      <View
        style={folded ? { maxHeight: lineHeight * (peer ? 3 : 4), overflow: "hidden" } : undefined}
      >
        <View
          onLayout={(event) => {
            if (!folded)
              setLong(event.nativeEvent.layout.height > lineHeight * (peer ? 5 : 10) + 1);
          }}
        >
          {children}
        </View>
        {folded ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              right: 0,
              height: lineHeight,
              experimental_backgroundImage: `linear-gradient(to bottom, ${background}00, ${background})`,
            }}
          />
        ) : null}
      </View>
      {long ? (
        <View style={{ alignItems: "flex-start", marginStart: -8 }}>
          <Action
            label={
              expanded
                ? peer
                  ? gt`Show less`
                  : gt`Collapse answer`
                : peer
                  ? gt`Show full message · ${plural({ count }, { one: part`${{ count }} word`, other: part`${{ count }} words` })}`
                  : gt`Read more · ${plural({ count }, { one: part`${{ count }} word`, other: part`${{ count }} words` })}`
            }
            onPress={onToggle}
          />
        </View>
      ) : null}
    </>
  );
}
