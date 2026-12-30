import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

let enabled = false;
const listeners = new Set<() => void>();
const update = (next: boolean) => {
  if (next === enabled) return;
  enabled = next;
  for (const listener of listeners) listener();
};
let watching = false;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!watching) {
    watching = true;
    AccessibilityInfo.addEventListener("screenReaderChanged", update);
    void AccessibilityInfo.isScreenReaderEnabled().then(update, () => {});
  }
  return () => void listeners.delete(listener);
}

/** Whether VoiceOver or TalkBack is on, for text that only it should get. */
export const useScreenReaderEnabled = () => useSyncExternalStore(subscribe, () => enabled);
