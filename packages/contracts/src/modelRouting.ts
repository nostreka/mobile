import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderOptionSelections } from "./model.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";
import { RuntimeMode } from "./providerPolicy.ts";

/** Seszat's routing tiers, shared by subagents and new conversations. */
export const TaskComplexity = Schema.Literals(["routine", "standard", "complex", "all_in"]);
export type TaskComplexity = typeof TaskComplexity.Type;

// Hosts update faster than the phone, so codes the UI only displays stay open strings.
export const ModelRoutingPreviewCandidate = Schema.Struct({
  candidateId: TrimmedNonEmptyString,
  instanceId: ProviderInstanceId,
  harness: ProviderDriverKind,
  model: TrimmedNonEmptyString,
  modelFamily: TrimmedNonEmptyString,
  options: ProviderOptionSelections,
  available: Schema.Boolean,
  /** Close to a session limit; still selectable. */
  reserve: Schema.Boolean,
  headroom: Schema.NullOr(Schema.Number),
  availableAt: Schema.NullOr(IsoDateTime),
  reasonCode: Schema.String,
});
export type ModelRoutingPreviewCandidate = typeof ModelRoutingPreviewCandidate.Type;

export const ModelRoutingTierPreview = Schema.Struct({
  complexity: TaskComplexity,
  enabled: Schema.Boolean,
  /** `ready`, `waiting` or `unsatisfiable` on Seszat 1.2.17. */
  status: Schema.String,
  reason: Schema.NullOr(TrimmedNonEmptyString),
  winner: Schema.NullOr(ModelRoutingPreviewCandidate),
  /** Winner first when ready, then one best candidate per remaining model family. */
  alternatives: Schema.Array(ModelRoutingPreviewCandidate),
});
export type ModelRoutingTierPreview = typeof ModelRoutingTierPreview.Type;

export const ModelRoutingPreviewRequest = Schema.Struct({
  projectId: Schema.optional(Schema.NullOr(ProjectId)),
  runtimeMode: Schema.optional(RuntimeMode),
  locationContext: Schema.optional(Schema.Boolean),
  tiers: Schema.optional(Schema.Array(TaskComplexity)),
});
export type ModelRoutingPreviewRequest = typeof ModelRoutingPreviewRequest.Type;

/** A read-only evaluation: it never allocates or advances rotation. */
export const ModelRoutingPreviewResult = Schema.Struct({
  source: Schema.String,
  policyRevision: Schema.NullOr(TrimmedNonEmptyString),
  tiers: Schema.Array(ModelRoutingTierPreview),
});
export type ModelRoutingPreviewResult = typeof ModelRoutingPreviewResult.Type;

/** Seszat reports a failed preview with its settings-sync error tag. */
export class ModelRoutingPreviewError extends Schema.TaggedError<ModelRoutingPreviewError>()(
  "SettingsSyncError",
  { message: Schema.String },
) {}

// Seszat 1.2.62. Decode only public budget fields, never retain allocations.
export const ModelRoutingWindowState = Schema.Struct({
  windowId: TrimmedNonEmptyString,
  kind: Schema.Literals(["session", "weekly", "monthly", "other"]),
  model: Schema.NullOr(TrimmedNonEmptyString),
  models: Schema.Array(Schema.String),
  observedAt: IsoDateTime,
  state: Schema.Literals(["known", "unknown", "exhausted"]),
  remainingPercent: Schema.NullOr(Schema.Number),
  resetsAt: Schema.NullOr(IsoDateTime),
  stale: Schema.Boolean,
  exhausted: Schema.Boolean,
});
export type ModelRoutingWindowState = typeof ModelRoutingWindowState.Type;

export const ModelRoutingStateResult = Schema.Struct({
  poolBudgetFresh: Schema.optional(Schema.Boolean),
  pools: Schema.Array(
    Schema.Struct({
      poolId: TrimmedNonEmptyString,
      published: Schema.Boolean,
      known: Schema.Boolean,
      windows: Schema.Array(ModelRoutingWindowState),
    }),
  ),
});
export type ModelRoutingStateResult = typeof ModelRoutingStateResult.Type;
