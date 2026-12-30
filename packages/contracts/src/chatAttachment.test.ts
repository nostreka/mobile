import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ChatAttachment,
  ChatAttachmentInput,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "./chatAttachment.ts";

const decodeInput = Schema.decodeUnknownEffect(ChatAttachmentInput);
const decodeAttachment = Schema.decodeUnknownEffect(ChatAttachment);
const encodeAttachment = Schema.encodeEffect(ChatAttachment);

it.effect("tolerates attachment types from newer builds", () =>
  Effect.gen(function* () {
    const attachment = yield* decodeAttachment({
      type: "somethingnew",
      id: "thread-1-00000000-0000-4000-8000-000000000003-glb",
      name: "scene.glb",
      mimeType: "model/gltf-binary",
      sizeBytes: 12,
    });
    assert.strictEqual(attachment.type, "somethingnew");
  }),
);

it.effect("writes a file past the usual cap in a form older readers accept", () =>
  Effect.gen(function* () {
    const sizeBytes = 300 * 1024 * 1024;
    const file = {
      type: "file" as const,
      id: "thread-1-00000000-0000-4000-8000-000000000004-mp4",
      name: "recording.mp4",
      mimeType: "video/mp4",
      sizeBytes,
    };
    const wire = yield* encodeAttachment(file);
    // Older readers reject the whole thread when `sizeBytes` is past the cap they know.
    assert.deepStrictEqual(wire, {
      ...file,
      sizeBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
      fullSizeBytes: sizeBytes,
    });
    assert.deepStrictEqual(yield* decodeAttachment(wire), file);
  }),
);

it.effect("decodes optional fileRef on attachments and drops unsupported or malformed ones", () =>
  Effect.gen(function* () {
    const fileRef = {
      version: 1 as const,
      spaceId: "s1",
      itemId: "doc1",
      revisionId: "r1",
      currentRevisionId: "r2",
      origin: "attachment" as const,
      delivery: "confirmed" as const,
    };
    const file = yield* decodeAttachment({
      type: "file",
      id: "thread-1-00000000-0000-4000-8000-000000000005-pdf",
      name: "report.pdf",
      mimeType: "application/pdf",
      sizeBytes: 128,
      fileRef,
    });
    assert.deepStrictEqual(file.fileRef, fileRef);
    const reuse = { itemId: fileRef.itemId, revisionId: fileRef.revisionId };
    const sent = yield* decodeInput({ ...file, reuse });
    assert.isFalse("fileRef" in sent);
    assert.deepStrictEqual("reuse" in sent && sent.reuse, reuse);
    const delivery = { operationId: "operation-1", state: "pending" as const, sent: 12 };
    assert.deepStrictEqual((yield* decodeAttachment({ ...file, delivery })).delivery, delivery);

    const image = yield* decodeAttachment({
      type: "image",
      id: "thread-1-00000000-0000-4000-8000-000000000006-png",
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 64,
      fileRef: { ...fileRef, version: 2 },
    });
    assert.isUndefined(image.fileRef);

    const unknown = yield* decodeAttachment({
      type: "somethingnew",
      id: "thread-1-00000000-0000-4000-8000-000000000007-bin",
      name: "blob.bin",
      mimeType: "application/octet-stream",
      sizeBytes: 16,
      fileRef: { ...fileRef, spaceId: "" },
    });
    assert.isUndefined(unknown.fileRef);
  }),
);
