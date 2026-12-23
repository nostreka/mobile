import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";

import { ComposerInlineControl } from "../components/ComposerToolbar";
import type { ContextUsage } from "./contextUsageOf";

export type { ContextUsage };

/** Shows the share of the context in use. A tap switches to exact tokens. Chat waits until it is nearly full. */
export function ContextUsageControl({
  usage: { used, max, nearlyFull },
  pro,
  size,
}: {
  readonly usage: ContextUsage;
  readonly pro: boolean;
  readonly size: "regular" | "large";
}) {
  const gt = useGT();
  const locale = useLocale();
  const [exact, setExact] = useState(false);
  if (!pro && !nearlyFull) return null;
  const count = (value: number) => value.toLocaleString(locale);
  const amount = max === null ? count(used) : `${count(used)} / ${count(max)}`;
  const tokens = gt`${{ tokens: amount }} tokens`;
  const percent = max === null ? null : `${Math.min(100, Math.round((used / max) * 100))}%`;
  // The model's name shares this row, so the label names itself only when it asks for attention.
  const share = nearlyFull ? gt`Context ${{ percent }}` : percent;
  return (
    <ComposerInlineControl
      size={size}
      label={percent === null ? tokens : exact ? amount : (share ?? tokens)}
      accessibilityLabel={gt`Context: ${{ usage: percent === null ? tokens : `${percent} · ${tokens}` }}`}
      {...(nearlyFull ? { tone: "warning" as const } : {})}
      showChevron={false}
      onPress={() => setExact(!exact)}
    />
  );
}
