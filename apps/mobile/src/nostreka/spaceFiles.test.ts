import { expect, it, vi } from "vite-plus/test";

import { StorageError } from "./connect/storage";
import {
  downloadSpaceFile,
  listSpaceFolder,
  openSpaceFiles,
  saveTargets,
  uploadPickedFiles,
  uploadSpaceFile,
  type SpaceFiles,
} from "./spaceFiles";

function makeFiles(call: (action: string, params: Record<string, unknown>) => unknown): SpaceFiles {
  return {
    call: (async (action: string, params: Record<string, unknown>) =>
      call(action, params)) as SpaceFiles["call"],
    downloadChunk: vi.fn(),
    uploadChunk: async ({ offset, bytes }) => ({ offset: offset + bytes.length }),
  };
}

it("saves unasked only into the Space a thread is known to come from", () => {
  const thread = { environmentId: "env", threadId: "t1" };
  const personal = { id: "personal", name: "Personal" };
  const secret = { id: "secret", name: "Secret", visibleToOthers: false };
  const assignments = [{ ref: thread, spaceId: "secret" }];

  // A thread keeps its own Space first once that is archived. Elsewhere, it is
  // offered apart, also where a tap saves at once.
  const closed = { ...secret, archived: true };
  const archived = { spaces: [personal, closed], assignments };
  expect(saveTargets(archived, thread)).toEqual({
    spaces: [closed, personal],
    archived: [],
    automatic: undefined,
  });
  expect(saveTargets(archived, "personal")).toEqual({
    spaces: [personal],
    archived: [closed],
    automatic: personal,
  });
  expect(saveTargets({ spaces: [personal] }, thread).automatic).toBeUndefined();
  expect(saveTargets({ spaces: [personal] }, "personal").automatic).toBe(personal);
  expect(saveTargets({ spaces: [personal, secret], assignments }, thread)).toEqual({
    spaces: [secret, personal],
    archived: [],
    automatic: undefined,
  });
});

it("offers Spaces only when saving and prefers a project's owning Space", () => {
  const personal = { id: "personal", name: "Personal" };
  const work = { id: "work", name: "Work" };
  const project = { id: "proj-a", parentId: "work", kataProject: "a", name: "Project A" };
  const catalog = { spaces: [personal, work, project] };

  expect(saveTargets(catalog, "proj-a")).toEqual({
    spaces: [work, personal],
    archived: [],
    automatic: undefined,
  });
  expect(saveTargets({ spaces: [work, project] }, "proj-a")).toEqual({
    spaces: [work],
    archived: [],
    automatic: work,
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

it("keeps a second edit made while choosing replacements without losing the rest of the batch", async () => {
  const disk = new Map(
    ["first", "second", "skip", "cloud"].map((name) => [`docs/${name}`, "original"]),
  );
  const conflict = () => new StorageError({ status: 409, message: "File changed." });
  const bases = new Map<string, unknown>();
  const files = makeFiles((action, params) => {
    const path = String(params.path ?? params.uploadId);
    if (action === "stat")
      return { kind: "file", path, revisionId: disk.get(path), dataless: path === "docs/cloud" };
    if (action === "uploadStart") {
      if (params.baseRevisionId === null && disk.has(path)) throw conflict();
      bases.set(path, params.baseRevisionId);
      return { uploadId: path };
    }
    if (action === "uploadCommit") {
      if (bases.get(path) !== (disk.get(path) ?? null)) throw conflict();
      disk.set(path, "uploaded");
      return { path, revisionId: "uploaded" };
    }
  });
  const picked = ["first", "second", "skip", "cloud", "new"].map((name) => ({ name, uri: name }));
  const result = await uploadPickedFiles(
    files,
    "docs",
    picked,
    new AbortController().signal,
    () => {},
    async (entries) => {
      expect(disk.get("docs/new")).toBe("uploaded");
      expect(entries.map(({ entry }) => entry.path)).toEqual([
        "docs/first",
        "docs/second",
        "docs/skip",
      ]);
      disk.set("docs/first", "newer");
      return new Set(entries.slice(0, 2));
    },
    (host, path, _uri, signal, progress, base) =>
      uploadSpaceFile(
        host,
        path,
        { size: 0, sha256: "digest", read: async () => new Uint8Array() },
        signal,
        progress,
        base,
      ),
  );
  expect(result).toMatchObject({
    uploaded: 2,
    skipped: 2,
    changed: ["docs/first"],
    failed: [],
    remaining: 0,
  });
  expect(disk.get("docs/first")).toBe("newer");
  expect(disk.get("docs/second")).toBe("uploaded");
});

it("does not offer link operations on a computer that only supports Trash", async () => {
  const call = vi.fn(() => ({ entries: [], conflicts: [], trash: true }));
  const folder = await listSpaceFolder(makeFiles(call), "", new AbortController().signal);
  expect(folder.linkActions).toBeNull();
  expect(call.mock.calls).toEqual([["list", { path: "" }]]);
});

it.each(["home", "other"])("routes file links to the storage computer %s", async (host) => {
  const space = { id: "s", folderName: "folder", storageRootId: "root" };
  const calls: unknown[] = [];
  const tet = {
    getSnapshot: () => ({
      catalog: { homeEnvironmentId: "home", spaces: [{ id: "s", name: "Photos" }] },
    }),
    call: async (method: string, id: string, params: unknown) => {
      if (method === "spaceStorageBindings") return { space: { ...space, storageHostId: host } };
      calls.push([method, id, params]);
      return { links: true };
    },
  } as unknown as Parameters<typeof openSpaceFiles>[2];
  const files = await openSpaceFiles("s", undefined, tet, {
    use: (computer, run) =>
      run({
        call: async <T>(action: string, params?: Record<string, unknown>) => {
          calls.push([action, computer, params]);
          return { links: true } as T;
        },
        uploadChunk: vi.fn(),
        downloadChunk: vi.fn(),
      }),
  });
  const signal = new AbortController().signal;
  const { linkActions } = await listSpaceFolder(files, "", signal);
  if (!linkActions) throw new Error("Missing link actions");
  await linkActions.list(signal);
  await linkActions.create({ name: "Photos", path: "", receive: true }, 123456);
  await linkActions.withdraw("link-id");
  const ref = { ...space, name: "Photos" };
  const create = { path: "", receive: true, expires: 123456 };
  expect(calls).toEqual(
    host === "home"
      ? [
          ["spaceFilesList", "s", { path: "" }],
          ["spaceFilesLinks", "s", {}],
          ["spaceFilesCreateLink", "s", create],
          ["spaceFilesWithdrawLink", "s", { link: "link-id" }],
        ]
      : [
          ["list", "other", { space: ref, path: "" }],
          ["links", "other", { space: ref }],
          ["createLink", "other", { space: ref, ...create }],
          ["withdrawLink", "other", { space: ref, link: "link-id" }],
        ],
  );
});
