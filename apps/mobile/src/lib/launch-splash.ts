import { useSyncExternalStore } from "react";

const state = { hidden: false, welcomeHeld: false };
const listeners = new Set<() => void>();

function update(next: Partial<typeof state>) {
  if (Object.entries(next).every(([key, value]) => state[key as keyof typeof state] === value)) {
    return;
  }
  Object.assign(state, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function markLaunchSplashHidden() {
  update({ hidden: true, welcomeHeld: false });
}

const WELCOME_HOLD_MS = 2_000;

/** Bound the wait for the welcome screen to mount. */
export function holdLaunchSplashForWelcome() {
  if (state.hidden || state.welcomeHeld) return;
  update({ welcomeHeld: true });
  setTimeout(releaseLaunchSplashForWelcome, WELCOME_HOLD_MS);
}

export function releaseLaunchSplashForWelcome() {
  update({ welcomeHeld: false });
}

/** Read in effects: the hold can start in a layout effect of the same commit. */
export function launchSplashWelcomeHeld() {
  return state.welcomeHeld;
}

export function useLaunchSplashWelcomeHeld() {
  return useSyncExternalStore(subscribe, () => state.welcomeHeld);
}
