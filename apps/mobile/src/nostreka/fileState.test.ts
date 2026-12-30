import type { FileRef } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { conversationFiles, fileState, retryOperation } from "./fileState";

const file = (id: string, revisionId: string, currentRevisionId: string, more = {}) => ({
  id,
  fileRef: {
    version: 1,
    spaceId: "s1",
    itemId: "doc1",
    revisionId,
    currentRevisionId,
    origin: "attachment",
    delivery: "unknown",
    ...more,
  } satisfies FileRef as FileRef,
});

it.each([
  ["a missing file", undefined, { notice: "missing", saved: false }],
  ["no reference", {}, { notice: null, saved: false, savable: true }],
  ["an unknown delivery", file("a", "r1", "r1"), { notice: null, saved: false, savable: true }],
  [
    "a pending save",
    file("a", "r1", "r1", { delivery: "pending" }),
    { notice: "pending", saved: false, savable: false },
  ],
  [
    "a failed save of an old version",
    file("a", "r1", "r2", { delivery: "failed" }),
    { notice: "failed", newer: true, saved: false, savable: false },
  ],
  [
    "a confirmed old version",
    file("a", "r1", "r2", { delivery: "confirmed" }),
    { notice: "newer", saved: true, savable: true },
  ],
])("describes %s", (_, value, expected) => {
  expect(fileState(value)).toMatchObject(expected);
});

it("retries only the failed operation after restoring a group from the conversation", () => {
  const failed = { state: "failed" as const, operationId: "op2", reason: "access" };
  const conflict = { delivery: { ...failed, operationId: "op3", reason: "conflict" } };
  const attachments = [
    { ...file("a", "r1", "r1", { delivery: "confirmed" }), delivery: failed },
    { delivery: failed },
    conflict,
    { delivery: { ...failed, state: "pending" as const } },
    { delivery: { ...failed, reason: "deleted" } },
  ];
  expect(attachments.map(retryOperation)).toEqual([
    undefined,
    "op2",
    undefined,
    undefined,
    undefined,
  ]);
  expect(fileState(conflict)).toMatchObject({ notice: "conflict", savable: false });
});

it("takes the current version from the last message that has the file", () => {
  const m1 = file("m1", "r1", "r1");
  const m2 = file("m2", "r2", "r2");
  const m3 = file("m3", "r1", "r2");
  const otherSpace = file("m4", "r9", "r9", { spaceId: "s2" });
  const files = conversationFiles([m1, m2, m3, otherSpace]);
  expect(files.files.map((entry) => files.state(entry).notice)).toEqual([
    "newer",
    null,
    "newer",
    null,
  ]);
  expect(files.newer(m1)).toBe(m2);
  expect(files.newer(m3)).toBe(m2);
  expect(files.newer(m2)).toBeUndefined();
});

it("offers no newer version that the conversation has not loaded", () => {
  const old = file("m1", "r1", "r2");
  const files = conversationFiles([old]);
  expect(files.state(old).newer).toBe(true);
  expect(files.newer(old)).toBeUndefined();
});
