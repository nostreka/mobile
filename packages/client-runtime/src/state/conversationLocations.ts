import {
  type ConversationLocationsResult,
  type ConversationRangeDiffInput,
  type EnvironmentId,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { request } from "../rpc/client.ts";
import { createEnvironmentQueryAtomFamily, createEnvironmentRpcCommand } from "./runtime.ts";

// RpcServer answers a method it does not serve with this defect, not a typed failure.
const UNKNOWN_REQUEST_TAG = "Unknown request tag:";

const isUnsupportedRpcCause = (cause: Cause.Cause<unknown>) =>
  cause.reasons.some((reason) => {
    if (!Cause.isDieReason(reason)) return false;
    const defect = reason.defect instanceof Error ? reason.defect.message : reason.defect;
    return typeof defect === "string" && defect.startsWith(UNKNOWN_REQUEST_TAG);
  });

/** `null` when the host does not serve the method: any host other than Seszat. */
const orUnsupported = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catchCauseIf(
      (cause: Cause.Cause<E>) => !Cause.hasInterrupts(cause) && isUnsupportedRpcCause(cause),
      () => Effect.succeed(null),
    ),
  );

const settledLocations = (value: ConversationLocationsResult | null) =>
  value === null ||
  value.operations.every(
    (operation) => operation.status === "ready" || operation.status === "failed",
  );

/**
 * Seszat's multi-location conversations: attached locations, whole-conversation Changes and
 * their range patches. Each query settles to `null` on a host without these RPCs; offer `change`
 * and `retry` only where `locations` answered.
 */
export function createConversationLocationEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const locations = createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:conversation-locations",
    staleTimeMs: 5_000,
    // The server accepts a change before it prepares and applies the worktree.
    refreshIntervalMs: 2_000,
    isFinal: settledLocations,
    execute: (input: { readonly threadId: ThreadId }) =>
      orUnsupported(request(WS_METHODS.conversationLocationsRead, input)),
  });
  const refreshLocations = (
    target: {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly threadId: ThreadId };
    },
    registry: AtomRegistry.AtomRegistry,
  ) =>
    Effect.sync(() =>
      registry.refresh(
        locations({
          environmentId: target.environmentId,
          input: { threadId: target.input.threadId },
        }),
      ),
    );
  return {
    locations,
    changes: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:conversation-locations:changes",
      staleTimeMs: 5_000,
      execute: (input: { readonly threadId: ThreadId }) =>
        orUnsupported(request(WS_METHODS.reviewGetConversationChanges, input)),
    }),
    /** A range names fixed commits, so its patch stays valid while cached. */
    rangeDiff: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:conversation-locations:range-diff",
      staleTimeMs: 5 * 60_000,
      execute: (input: ConversationRangeDiffInput) =>
        orUnsupported(request(WS_METHODS.reviewGetConversationRangeDiff, input)),
    }),
    change: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:conversation-locations:change",
      tag: WS_METHODS.conversationLocationsChange,
      onSettled: refreshLocations,
    }),
    retry: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:conversation-locations:retry",
      tag: WS_METHODS.conversationLocationsRetry,
      onSettled: refreshLocations,
    }),
  };
}
