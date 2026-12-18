import { createContext } from "react";
import type { SharedValue } from "react-native-reanimated";

export const TRAVEL = 104;

export const ConversationContext = createContext<{
  pro: boolean;
  scroll: SharedValue<number>;
} | null>(null);
