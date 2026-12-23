import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";

type Projection = NonNullable<Parameters<typeof latestProviderTurnTokenUsage>[1]> &
  Parameters<typeof keptProviderTurns>[0] & {
    readonly providerThreads: ReadonlyArray<
      NonNullable<Parameters<typeof deriveLatestContextWindowSnapshot>[2]>
    >;
  };

export interface ContextUsage {
  readonly used: number;
  readonly max: number | null;
  readonly nearlyFull: boolean;
}

/** How full the thread's context is, by the same rule as desktop and web. */
export function contextUsageOf(
  projection: Projection,
  items: Parameters<typeof deriveLatestContextWindowSnapshot>[0],
): ContextUsage | null {
  const active = projection.providerThreads.find(
    ({ id }) => id === projection.thread.activeProviderThreadId,
  );
  if (active === undefined) return null;
  const snapshot = deriveLatestContextWindowSnapshot(
    items,
    latestProviderTurnTokenUsage(keptProviderTurns(projection), projection, active),
    active,
  );
  if (snapshot === null) return null;
  const { usedTokens: used, maxTokens, autoCompactThreshold } = snapshot;
  const max = maxTokens || null;
  // Providers that compact on their own never reach the end of the window.
  const nearlyFull = max !== null && used >= 0.9 * Math.min(max, autoCompactThreshold ?? max);
  return { used, max, nearlyFull };
}
