import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Who a shared computer belongs to and whom this connection acts for. */
export const EnvironmentPeople = Schema.Struct({
  /** Whom ownerless threads and tasks belong to; null without account login. */
  environmentOwnerSubject: Schema.NullOr(TrimmedNonEmptyString),
  /** Equals `environmentOwnerSubject` for the owner. */
  selfSubject: Schema.NullOr(TrimmedNonEmptyString),
});
export type EnvironmentPeople = typeof EnvironmentPeople.Type;
