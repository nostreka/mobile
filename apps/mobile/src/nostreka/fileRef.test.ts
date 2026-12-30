import { expect, it } from "vite-plus/test";
import { documentRef, messageFile } from "./fileRef";

it("keeps the original byte locator and uses explicit HTML chains and Tet cache IDs", () => {
  const old = messageFile(
    { id: "page2", version: 2, fileId: "page1", latestAttachmentId: "page3" },
    "s1",
  );
  expect(old.id).toBe("page2");
  expect(old.fileRef).toMatchObject({
    itemId: 'legacy:["s1","html","page1"]',
    revisionId: "page2",
    currentRevisionId: "page3",
    delivery: "unknown",
  });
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
