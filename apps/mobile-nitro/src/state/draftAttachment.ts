import { PastedTextAttachmentSource } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { t3Platform } from "../platform/native.ts";

/** A picked photo, video or file waiting to be sent, as saved beside its copy in the app's cache. */
export const DraftAttachment = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["image", "video", "file"]),
  path: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
  thumbnailPath: Schema.String,
  source: Schema.optional(PastedTextAttachmentSource),
});
export type DraftAttachment = typeof DraftAttachment.Type;

/** Deletes the attachments' cached copies. */
export function discardAttachmentFiles(
  attachments: ReadonlyArray<Pick<DraftAttachment, "path" | "thumbnailPath">>,
): void {
  for (const attachment of attachments) {
    void t3Platform()
      .removeCacheFiles(attachment.path)
      .catch(() => undefined);
    if (attachment.thumbnailPath !== "") {
      void t3Platform()
        .removeCacheFiles(attachment.thumbnailPath)
        .catch(() => undefined);
    }
  }
}
