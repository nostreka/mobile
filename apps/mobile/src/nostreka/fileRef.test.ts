import { expect, it } from "vite-plus/test";
import {
  feedDelivery,
  documentRef,
  messageFile,
  libraryChoices,
  selectedRevision,
  reuseRevision,
} from "./fileRef";

it("keeps the original byte locator and uses explicit HTML chains and Tet cache IDs", () => {
  const old = messageFile(
    { id: "page2", publishedHeight: 120, version: 2, fileId: "page1", latestAttachmentId: "page3" },
    "s1",
  );
  expect(old.id).toBe("page2");
  expect(old.fileRef).toMatchObject({
    itemId: 'legacy:["s1","html","page1"]',
    revisionId: "page2",
    currentRevisionId: "page3",
    delivery: "unknown",
  });
  const pending = { state: "pending" as const };
  const version = messageFile({ id: "pdf2", version: 2, fileId: "pdf1", delivery: pending }, "s1");
  expect(version.fileRef).toMatchObject({
    origin: "attachment",
    revisionId: "pdf2",
    delivery: "pending",
  });
  const failed = messageFile(
    { id: "job-pdf2", documentId: "pdf1", delivery: { state: "failed" } },
    "s1",
    "matter/1",
  );
  expect(failed.fileRef).toEqual({ ...version.fileRef, delivery: "failed" });
  expect(messageFile({ id: "a", delivery: { state: "confirmed" } }, "s1").fileRef.delivery).toBe(
    "unknown",
  );
  const worker = messageFile({ id: "a" }, "s1");
  expect(messageFile({ id: "job-a" }, "s1", "matter/1").fileRef).toEqual(worker.fileRef);
  expect(messageFile({ id: "job-a" }, "s1", "integration/1").fileRef.itemId).not.toBe(
    messageFile({ id: "job-a" }, "s1", "integration/2").fileRef.itemId,
  );
});

it("never labels an earlier read with the version or delivery state of the current file", () => {
  const fileRef = {
    version: 1,
    spaceId: "s1",
    itemId: "doc1",
    revisionId: "r2",
    currentRevisionId: "r2",
    origin: "file",
    delivery: "confirmed",
  };
  expect(documentRef("s1", { fileRef, revisionId: "r2" }, "r1")).toEqual({
    ...fileRef,
    revisionId: "r1",
    delivery: "unknown",
  });
  expect(documentRef("s2", { fileRef, revisionId: "r2" }, "r1")).toBeUndefined();
});

it("pins a confirmed library selection to its Space, item and historical version", () => {
  const fileRef = {
    version: 1,
    spaceId: "s",
    itemId: "doc",
    revisionId: "r3",
    currentRevisionId: "r3",
    origin: "file",
    delivery: "confirmed",
  };
  const item = {
    kind: "file",
    id: "doc",
    spaceId: "s",
    fileRef,
    versions: [3, 1].map((version) => ({
      id: "r" + version,
      version,
      name: "same.pdf",
      createdAt: "",
    })),
  };
  const choices = libraryChoices(
    [
      item,
      { ...item, fileRef: undefined },
      { ...item, fileRef: { ...fileRef, delivery: "pending" } },
    ],
    "s",
  );
  expect(choices.map((choice) => choice.version)).toEqual([3, 1]);
  const legacy = { id: "r1", name: "same.pdf", createdAt: "2026-03-01T10:00:00Z" };
  const [unversioned] = libraryChoices([{ ...item, versions: [legacy] }], "s");
  expect(unversioned?.version).toBeUndefined();
  expect(unversioned?.createdAt).toBe(legacy.createdAt);
  expect(libraryChoices([item], "other")).toEqual([]);
  const old = choices[1]!;
  expect(old.ref).toEqual({ source: "library", threadId: "doc", messageId: "r1", fileId: "doc" });
  const chosen = { spaceId: old.spaceId, itemId: old.ref.threadId, revisionId: old.ref.messageId };
  const exact = { ...fileRef, revisionId: "r1" };
  for (const wrong of [
    fileRef,
    { ...exact, delivery: "failed" },
    { ...exact, itemId: "other" },
    { ...exact, spaceId: "other" },
  ])
    expect(selectedRevision(chosen, wrong)).toBeUndefined();
  expect(reuseRevision(selectedRevision(chosen, exact), "s")).toEqual({
    reuse: { itemId: "doc", revisionId: "r1" },
  });
  expect(reuseRevision(exact, "other")).toEqual({});
});

it("gives a direct host publication a provisional locator without changing the cached feed", () => {
  const delivery = { operationId: "op", state: "failed" as const };
  const attachment = {
    type: "file" as const,
    id: "pdf",
    name: "file.pdf",
    mimeType: "application/pdf",
    sizeBytes: 12,
    delivery,
  };
  const feed = [
    { type: "published-file" as const, id: "row", createdAt: "", runId: null, attachment },
  ];
  expect(feedDelivery(feed, "s")).toMatchObject([
    { attachment: { id: "pdf", fileRef: { spaceId: "s", revisionId: "pdf", delivery: "failed" } } },
  ]);
  expect(feed[0]?.attachment).not.toHaveProperty("fileRef");
});
