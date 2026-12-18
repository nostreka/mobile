import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { EnvironmentId, IsoDateTime, LocationId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** A physical directory instance, independent of its conversation users. */
export const SourceLocation = Schema.Struct({
  id: LocationId,
  environmentId: EnvironmentId,
  cwd: TrimmedNonEmptyString,
  directoryIdentity: TrimmedNonEmptyString,
  kind: Schema.Literals(["git-worktree", "directory", "forge-mirror"]),
  gitDirectory: Schema.NullOr(TrimmedNonEmptyString),
  gitCommonDirectory: Schema.NullOr(TrimmedNonEmptyString),
  gitCommonDirectoryIdentity: Schema.NullOr(TrimmedNonEmptyString),
  registeredAt: IsoDateTime,
});
export type SourceLocation = typeof SourceLocation.Type;

export const SourceRecordingHealth = Schema.Struct({
  locationId: LocationId,
  state: Schema.Literals(["ready", "retained", "incomplete", "not-git", "read-only"]),
  checkedAt: IsoDateTime,
  error: Schema.NullOr(TrimmedNonEmptyString),
  /** Current recording can recover; an observed historical gap never disappears. */
  hasCoverageGaps: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});
export type SourceRecordingHealth = typeof SourceRecordingHealth.Type;
