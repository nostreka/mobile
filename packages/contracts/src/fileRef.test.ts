import { assert, it } from "@effect/vitest";
import { readFileRef, type FileRef } from "./fileRef.ts";

// Shared fixtures aligned with nostreka/nostreka test/fixtures/file-ref-v1.json.
const SHARED_FIXTURES: readonly FileRef[] = [
  {
    version: 1,
    spaceId: "s1",
    itemId: "doc1",
    revisionId: "r1",
    currentRevisionId: "r2",
    origin: "attachment",
    delivery: "confirmed",
  },
  {
    version: 1,
    spaceId: "s1",
    projectId: "p1",
    itemId: "doc1",
    revisionId: "r2",
    currentRevisionId: "r2",
    origin: "attachment",
    delivery: "confirmed",
  },
  {
    version: 1,
    spaceId: "s1",
    itemId: "doc2",
    revisionId: "r3",
    currentRevisionId: "r3",
    origin: "html",
    delivery: "pending",
  },
  {
    version: 1,
    spaceId: "s1",
    itemId: "doc3",
    revisionId: "r4",
    currentRevisionId: "r4",
    origin: "saved",
    delivery: "unknown",
  },
  {
    version: 1,
    spaceId: "s1",
    itemId: "doc4",
    revisionId: "r5",
    currentRevisionId: "r5",
    origin: "file",
    delivery: "failed",
  },
];

it("preserves v1 identifiers exactly across the host and phone", () => {
  for (const ref of SHARED_FIXTURES) assert.deepStrictEqual(readFileRef(ref), ref);
  const ref = { ...SHARED_FIXTURES[0], itemId: " key " };
  assert.deepStrictEqual(readFileRef(ref), ref);
  assert.isUndefined(readFileRef({ ...ref, projectId: null }));
});
