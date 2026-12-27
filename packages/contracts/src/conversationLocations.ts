import * as Schema from "effect/Schema";

import {
  CommandId,
  IsoDateTime,
  LocationId,
  NonNegativeInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { RepositoryIdentity } from "./environment.ts";
import { SourceLocation } from "./sourceLocations.ts";

// Seszat's `conversationLocations.*` wire. T3 hosts do not serve these methods.

export const ConversationLocationRole = Schema.Literals(["reference", "working"]);
export type ConversationLocationRole = typeof ConversationLocationRole.Type;

/** A clean read-only checkout that the host keeps at one verified commit. */
export const ConversationLocationManagedReference = Schema.Struct({
  commitSha: TrimmedNonEmptyString,
  branch: TrimmedNonEmptyString,
  /** The last successful check of the remote, also while `offline`. */
  checkedAt: IsoDateTime,
  offline: Schema.Boolean,
  extraFiles: Schema.optionalKey(Schema.Boolean),
  incomplete: Schema.optionalKey(Schema.Boolean),
  expired: Schema.optionalKey(Schema.Boolean),
});
export type ConversationLocationManagedReference = typeof ConversationLocationManagedReference.Type;

/** The accepting command identifies this attachment, independently of the directory instance. */
export const ConversationLocationAttachment = Schema.Struct({
  id: CommandId,
  threadId: ThreadId,
  locationId: LocationId,
  role: ConversationLocationRole,
  projectId: Schema.NullOr(ProjectId),
  baselineId: Schema.NullOr(TrimmedNonEmptyString),
  worktreePath: Schema.NullOr(TrimmedNonEmptyString),
  /** Reference locations have no baseline from which to read the repository. */
  referenceRepository: Schema.optionalKey(Schema.NullOr(RepositoryIdentity)),
  managedReference: Schema.optionalKey(ConversationLocationManagedReference),
  attachedAt: IsoDateTime,
  detachedAt: Schema.NullOr(IsoDateTime),
});
export type ConversationLocationAttachment = typeof ConversationLocationAttachment.Type;

const attachLocation = Schema.Struct({
  type: Schema.Literal("attach"),
  source: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("path"),
      cwd: TrimmedNonEmptyString,
      /** Sanitized remote URL, set by the host for a read by repository name. */
      managedRepository: Schema.optionalKey(TrimmedNonEmptyString),
    }),
    Schema.Struct({ type: Schema.Literal("location"), locationId: LocationId }),
  ]),
  role: ConversationLocationRole,
  projectId: Schema.optional(ProjectId),
});

const prepareOptions = {
  baseRef: Schema.optional(TrimmedNonEmptyString),
  branch: Schema.optional(TrimmedNonEmptyString),
};
const prepareLocation = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("prepare"),
    sourceLocationId: LocationId,
    ...prepareOptions,
  }),
  Schema.Struct({
    type: Schema.Literal("prepare"),
    source: Schema.Struct({ type: Schema.Literal("path"), cwd: TrimmedNonEmptyString }),
    ...prepareOptions,
  }),
]);

const otherLocationChanges = [
  Schema.Struct({ type: Schema.Literal("detach"), attachmentId: CommandId }),
  Schema.Struct({ type: Schema.Literal("refresh") }),
] as const;

export const ConversationLocationChange = Schema.Union([
  attachLocation,
  prepareLocation,
  ...otherLocationChanges,
]);
export type ConversationLocationChange = typeof ConversationLocationChange.Type;

const locationRequestChange = Schema.Union([
  Schema.Struct({
    ...attachLocation.fields,
    preparedWorktree: Schema.optional(Schema.Boolean),
    /** Other already prepared checkouts of the same task folder, published together. */
    additionalCheckouts: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  }),
  prepareLocation,
  ...otherLocationChanges,
]);

export const ConversationLocationChangeInput = Schema.Struct({
  commandId: CommandId,
  threadId: ThreadId,
  change: locationRequestChange,
});
export type ConversationLocationChangeInput = typeof ConversationLocationChangeInput.Type;

export const ConversationLocationPreparation = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  worktreePath: Schema.NullOr(TrimmedNonEmptyString),
  branch: Schema.NullOr(TrimmedNonEmptyString),
  baseCommit: Schema.NullOr(TrimmedNonEmptyString),
  targetRef: Schema.optional(TrimmedNonEmptyString),
  managedReference: Schema.optionalKey(ConversationLocationManagedReference),
});
export type ConversationLocationPreparation = typeof ConversationLocationPreparation.Type;

export const ConversationLocationOperation = Schema.Struct({
  ...ConversationLocationChangeInput.fields,
  requestedAt: IsoDateTime,
  status: Schema.Literals(["pending", "preparing", "applying", "ready", "failed"]),
  preparation: Schema.NullOr(ConversationLocationPreparation),
  revision: Schema.NullOr(NonNegativeInt),
  attachmentId: Schema.NullOr(CommandId),
  sourceRunId: Schema.NullOr(RunId),
  continuationRunId: Schema.NullOr(RunId),
  error: Schema.NullOr(Schema.String),
});
export type ConversationLocationOperation = typeof ConversationLocationOperation.Type;

export const ConversationLocationsResult = Schema.Struct({
  threadId: ThreadId,
  attachments: Schema.Array(
    Schema.Struct({
      attachment: ConversationLocationAttachment,
      location: SourceLocation,
      /** Last observed in this conversation. Subscribe to VCS status for live changes. */
      repository: Schema.NullOr(RepositoryIdentity),
      branch: Schema.NullOr(TrimmedNonEmptyString),
    }),
  ),
  desiredRevision: Schema.NullOr(NonNegativeInt),
  appliedRevision: Schema.NullOr(NonNegativeInt),
  operations: Schema.Array(ConversationLocationOperation),
});
export type ConversationLocationsResult = typeof ConversationLocationsResult.Type;

export class ConversationLocationError extends Schema.TaggedError<ConversationLocationError>()(
  "ConversationLocationError",
  { message: Schema.String },
) {}
