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

export const FileDelivery = Schema.Struct({
  operationId: Schema.NonEmptyString.check(Schema.isMaxLength(128)),
  state: Schema.Literals(["pending", "confirmed", "failed"]),
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  message: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1024))),
  sent: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type FileDelivery = typeof FileDelivery.Type;
/** Sending the same file again cannot change these answers. */
const FINAL_DELIVERY_REASONS: ReadonlySet<string> = new Set([
  "conflict",
  "deleted",
  "cancelled",
  "reused",
  "damaged",
  "unsupported",
  "missing",
]);
export const canRetryDelivery = ({ state, reason }: FileDelivery) =>
  state === "failed" && !FINAL_DELIVERY_REASONS.has(reason ?? "");
const decodeDelivery = Schema.decodeUnknownOption(FileDelivery);
const readFileDelivery = (value: unknown) => Option.getOrUndefined(decodeDelivery(value));

export function deliveryFields(value: {
  fileRef?: unknown;
  delivery?: unknown;
  sourcePath?: unknown;
}) {
  const fileRef = readFileRef(value.fileRef);
  const delivery = readFileDelivery(value.delivery);
  const confirmed = delivery?.state === "confirmed" && fileRef?.delivery === "confirmed";
  return {
    ...(fileRef && { fileRef }),
    ...(delivery && (delivery.state !== "confirmed" || confirmed) && { delivery }),
    ...(confirmed &&
      typeof value.sourcePath === "string" &&
      value.sourcePath.length <= 4096 &&
      value.sourcePath.startsWith("/") && { sourcePath: value.sourcePath }),
  };
}
