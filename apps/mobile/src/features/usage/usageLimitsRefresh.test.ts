import { EnvironmentId } from "@t3tools/contracts";
import { environmentIdsKey } from "@t3tools/client-runtime/state/usage";
import * as Cause from "effect/Cause";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

type RefreshResult = AsyncResult.AsyncResult<void, string>;

const state = vi.hoisted(() => ({
  refresh: (_environmentId: string): Promise<RefreshResult> => {
    throw new Error("refresh not set up");
  },
  responsive: false,
  fresh: [] as Array<boolean | undefined>,
}));
vi.mock("../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentPresentations: {
      presentationAtom: Atom.family((id: string) =>
        Atom.make({
          entry: { target: { label: id } },
          connection: { phase: "connected" },
          serverConfig: { environment: { capabilities: { threadModelRouting: id === "Studio" } } },
        }),
      ),
    },
  };
});
vi.mock("../../state/server", async () => {
  const Effect = await import("effect/Effect");
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const routing = Atom.make(() =>
    state.responsive
      ? AsyncResult.success({ pools: [], poolBudgetFresh: true })
      : AsyncResult.failure(Cause.fail("timeout")),
  );
  return {
    serverEnvironment: {
      modelRoutingState: ({ environmentId }: { environmentId: string }) => {
        expect(environmentId).toBe("Studio");
        return routing;
      },
      refreshProviders: {
        label: "refresh providers",
        run: (
          _registry: unknown,
          input: {
            readonly environmentId: string;
            readonly input?: { readonly limitsOnly?: boolean; readonly fresh?: boolean };
          },
        ) => {
          expect(input.input?.limitsOnly).toBe(true);
          state.fresh.push(input.input?.fresh);
          return Effect.promise(() => state.refresh(input.environmentId)).pipe(
            Effect.flatMap((result) =>
              result._tag === "Failure" ? Effect.failCause(result.cause) : Effect.void,
            ),
          );
        },
      },
    },
  };
});

import {
  routingLimitsAtom,
  limitsRefreshFailuresAtom,
  refreshEnvironmentLimits,
} from "./usageLimitsRefresh";

const success: RefreshResult = AsyncResult.success(undefined);
const failure: RefreshResult = AsyncResult.failure(Cause.fail("offline"));

function setup(refresh: (environmentId: string) => Promise<RefreshResult>) {
  state.fresh.length = 0;
  state.responsive = false;
  state.refresh = refresh;
  const registry = AtomRegistry.make();
  return {
    registry,
    failures: (ids: readonly EnvironmentId[]) => {
      const atom = limitsRefreshFailuresAtom(environmentIdsKey(ids));
      registry.mount(atom);
      return registry.get(atom);
    },
  };
}

it("skips an automatic refresh inside the throttle window without touching the outcome", async () => {
  const a = EnvironmentId.make("mobile-limits-throttle");
  const { registry, failures } = setup(() => Promise.resolve(failure));
  failures([a]);
  await refreshEnvironmentLimits(registry, a);
  expect(failures([a])).toEqual([a]);
  state.refresh = () => Promise.resolve(success);
  await refreshEnvironmentLimits(registry, a, { automatic: true });
  expect(failures([a])).toEqual([a]);
  await refreshEnvironmentLimits(registry, a);
  expect(failures([a])).toEqual([]);
  // Only the user's refreshes reached the server, and each asked providers to read again.
  expect(state.fresh).toEqual([true, true]);
});

it("retries a timed-out pool read in place and only suggests an update for an older host", async () => {
  const studio = EnvironmentId.make("Studio");
  const { registry } = setup(() => Promise.resolve(success));
  const limits = routingLimitsAtom(environmentIdsKey([studio, EnvironmentId.make("Laptop")]));
  const unmount = registry.mount(limits);
  try {
    expect(registry.get(limits)).toMatchObject({
      missing: ["Laptop"],
      failed: ["Studio"],
      hosts: [],
    });
    state.responsive = true;
    await refreshEnvironmentLimits(registry, studio);
    expect(registry.get(limits)).toMatchObject({
      missing: ["Laptop"],
      failed: [],
      hosts: [{ name: "Studio" }],
    });
  } finally {
    unmount();
  }
});
