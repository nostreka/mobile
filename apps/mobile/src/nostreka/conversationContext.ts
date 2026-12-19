import { createContext } from "react";
import type { SharedValue } from "react-native-reanimated";

export const TRAVEL = 104;

export const ConversationContext = createContext<{
  pro: boolean;
  draft: boolean;
  panorama: { progress: SharedValue<number>; room: SharedValue<number> } | null;
  settleDraft: () => void;
  scroll: SharedValue<number>;
} | null>(null);
