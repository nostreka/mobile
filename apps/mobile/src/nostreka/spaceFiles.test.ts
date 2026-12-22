import { expect, it, vi } from "vite-plus/test";

import { StorageError } from "./connect/storage";
import { downloadSpaceFile, saveTargets, uploadSpaceFile, type SpaceFiles } from "./spaceFiles";

function makeFiles(call: (action: string) => unknown): SpaceFiles {
  return {
    call: (async (action: string) => call(action)) as SpaceFiles["call"],
    downloadChunk: vi.fn(),
    uploadChunk: async ({ offset, bytes }) => ({ offset: offset + bytes.length }),
  };
}

it("saves unasked only into the Space a thread is known to come from", () => {
  const thread = { environmentId: "env", threadId: "t1" };
  const personal = { id: "personal", name: "Personal" };
  const secret = { id: "secret", name: "Secret", visibleToOthers: false };
  const assignments = [{ ref: thread, spaceId: "secret" }];

  // Archiving a private Space leaves Personal as the only choice, which is not the thread's own.
  const archived = { spaces: [personal, { ...secret, archived: true }], assignments };
  expect(saveTargets(archived, thread)).toEqual({ spaces: [personal], automatic: undefined });
  expect(saveTargets({ spaces: [personal] }, thread).automatic).toBeUndefined();
  expect(saveTargets({ spaces: [personal] }, "personal").automatic).toBe(personal);
  expect(saveTargets({ spaces: [personal, secret], assignments }, thread)).toEqual({
    spaces: [secret, personal],
    automatic: undefined,
  });
});

it("refuses to download a folder that took a file's place instead of sharing an empty file", async () => {
  const write = vi.fn();
  const files = makeFiles(() => ({ kind: "directory", path: "a", name: "a", revisionId: "d1" }));
  await expect(
    downloadSpaceFile(files, "a", write, new AbortController().signal, () => {}),
  ).rejects.toMatchObject({ status: 409 });
  expect(write).not.toHaveBeenCalled();
});

it("reports a file as saved when the cancel or a lost answer came during its commit", async () => {
  const controller = new AbortController();
  const actions: string[] = [];
  const files = makeFiles((action) => {
    actions.push(action);
    if (action === "uploadStart") return { uploadId: "u1" };
    controller.abort();
    if (actions.filter((name) => name === "uploadCommit").length === 1)
      throw new StorageError({ status: 503, message: "Storage host timed out." });
    return { path: "a", revisionId: "r1" };
  });
  const source = { size: 3, sha256: "digest", read: async () => new Uint8Array(3) };
  await expect(uploadSpaceFile(files, "a", source, controller.signal, () => {})).resolves.toEqual({
    path: "a",
    revisionId: "r1",
  });
  expect(actions).toEqual(["uploadStart", "uploadCommit", "uploadCommit"]);
});
