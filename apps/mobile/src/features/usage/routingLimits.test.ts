import {
  EnvironmentId,
  ModelRoutingStateResult,
  WS_METHODS,
  WsSeszatRpcGroup,
  WsRpcGroup,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { accountOrigin, collectRoutingLimits } from "./routingLimits";

const decodeState = Schema.decodeUnknownSync(ModelRoutingStateResult);

it("keeps published pools separate and chooses a current reading per model across computers", () => {
  expect(WsSeszatRpcGroup.requests.has(WS_METHODS.serverGetModelRoutingState)).toBe(true);
  expect(WsRpcGroup.requests.has(WS_METHODS.serverGetModelRoutingState)).toBe(false);
  const observedAt = "2026-12-01T10:00:00Z";
  const now = Date.parse(observedAt);
  const session = {
    windowId: "session",
    kind: "session",
    model: null,
    models: [],
    observedAt,
    state: "known",
    remainingPercent: 72,
    stale: false,
    exhausted: false,
    resetsAt: "2026-12-01T12:00:00Z",
  };
  const state = decodeState({
    poolBudgetFresh: true,
    allocations: [{}],
    pools: [
      {
        published: true,
        poolId: "A",
        known: true,
        windows: [
          session,
          { ...session, windowId: "week", stale: true, remainingPercent: 2 },
          { ...session, windowId: "model", state: "unknown", remainingPercent: 20 },
        ],
      },
      {
        published: true,
        poolId: "B",
        known: false,
        windows: [{ ...session, state: "exhausted", exhausted: true, remainingPercent: null }],
      },
      { published: false, poolId: "C", known: true, windows: [session] },
    ],
  });
  expect(state).not.toHaveProperty("allocations");
  const studio = { name: "Studio", state };
  const laptop = { name: "Laptop", state: { ...state, poolBudgetFresh: false } };
  const groups = collectRoutingLimits([laptop, studio], now);
  expect(groups.map((g) => [g.name, g.windows.map((w) => w.remaining)])).toEqual([
    ["B", [0]],
    ["A", [72, null, null]],
  ]);
  expect(groups[1]?.hosts).toEqual(["Laptop", "Studio"]);
  for (const stale of [
    collectRoutingLimits([laptop], now),
    collectRoutingLimits([studio], now + 7200000),
  ]) {
    expect(stale.flatMap((g) => g.windows).every((w) => w.stale && w.remaining === null)).toBe(
      true,
    );
  }
});

it("names the hub instead of reporting its host as a signed-in computer", () => {
  const environments = [{ environmentId: EnvironmentId.make("studio"), label: "Studio" }];
  expect(accountOrigin({ sourceLabel: "Family hub", environments })).toEqual({
    source: "Family hub",
  });
  expect(accountOrigin({ sourceLabel: null, environments })).toEqual({ signedIn: environments });
});
