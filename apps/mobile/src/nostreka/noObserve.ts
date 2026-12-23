/**
 * Stands in for T3's `expo-observe`. Nostreka collects no telemetry, and the native module stops
 * the Android app at launch without an Expo project ID.
 */
export const Observe = {
  reportError(_error: unknown): void {},
  async dispatchEvents(): Promise<void> {},
  configure(_options: {
    readonly dispatchingEnabled: boolean;
    readonly environment?: string;
  }): void {},
};

/** Keeps the crash report setting hidden, whatever the build configures. */
export const observeSendsReports: boolean = false;
