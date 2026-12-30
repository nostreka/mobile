import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const FILE_REF_VERSION = 1 as const;

const FILE_REF_ORIGINS = ["attachment", "html", "saved", "file"] as const;
export const FileRefOrigin = Schema.Literals(FILE_REF_ORIGINS);
export type FileRefOrigin = typeof FileRefOrigin.Type;

const FILE_REF_DELIVERIES = ["unknown", "pending", "confirmed", "failed"] as const;
export const FileRefDelivery = Schema.Literals(FILE_REF_DELIVERIES);
export type FileRefDelivery = typeof FileRefDelivery.Type;

export const FileRef = Schema.Struct({
  version: Schema.Literal(FILE_REF_VERSION),
  spaceId: Schema.NonEmptyString,
  itemId: Schema.NonEmptyString,
  revisionId: Schema.NonEmptyString,
  currentRevisionId: Schema.NonEmptyString,
  origin: FileRefOrigin,
  delivery: FileRefDelivery,
  projectId: Schema.optionalKey(Schema.NonEmptyString),
});
export type FileRef = typeof FileRef.Type;

const decode = Schema.decodeUnknownOption(FileRef);
export const readFileRef = (value: unknown) => Option.getOrUndefined(decode(value));

export function fileRefsEqual(left: FileRef | undefined, right: FileRef | undefined): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.version === right.version &&
    left.spaceId === right.spaceId &&
    left.itemId === right.itemId &&
    left.revisionId === right.revisionId &&
    left.currentRevisionId === right.currentRevisionId &&
    left.origin === right.origin &&
    left.delivery === right.delivery &&
    left.projectId === right.projectId
  );
}
