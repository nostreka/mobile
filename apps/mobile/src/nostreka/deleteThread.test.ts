import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";
import {
  checkThreadFiles,
  deleteThreadLabel,
  deleteThreadWithFiles,
  type ThreadFiles,
} from "./deleteThread";
import { TetCallError } from "./tetClient";

const ref = { environmentId: "laptop", threadId: "t1" };
const sent = { source: "seszat", ...ref };
const reviewed: ThreadFiles = {
  files: [{ id: "a", revisionId: "a2", spaceId: "home", name: "Oferta.pdf" }],
  pending: [{ delivery: "d1", name: "Szkic.docx" }],
  kept: 3,
};

function home(answer: (method: string) => unknown, fileDeliveryVersion?: number) {
  const log: unknown[] = [];
  return {
    log,
    getSnapshot: () => ({ catalog: { fileDeliveryVersion } }) as never,
    call: async (method: string, spaceId: string, params: unknown) => {
      log.push([method, spaceId, params]);
      return answer(method) as never;
    },
    remove: (done: boolean) => async (deleteFiles: boolean) => {
      log.push(["thread.delete", deleteFiles]);
      return done;
    },
  };
}
const refuse = (status: number | null) => () => {
  throw new TetCallError({ status, message: "" });
};

it("deletes exactly the reviewed files, and only after the thread", async () => {
  const tet = home(() => ({ deleted: 1, kept: 1 }));
  expect(await deleteThreadWithFiles(tet, ref, reviewed, tet.remove(true))).toEqual({
    deleted: 1,
    kept: 1,
  });
  expect(tet.log).toEqual([
    ["thread.delete", true],
    [
      "deleteThreadFiles",
      "personal",
      { ref: sent, files: reviewed.files, pending: reviewed.pending },
    ],
  ]);
});

it("names no files when the person keeps them or the thread stays", async () => {
  const keeps = home(refuse(500));
  await deleteThreadWithFiles(keeps, ref, null, keeps.remove(true));
  expect(keeps.log).toEqual([["thread.delete", false]]);

  const stays = home(refuse(500));
  expect(await deleteThreadWithFiles(stays, ref, reviewed, stays.remove(false))).toBe(
    "not-deleted",
  );
  expect(stays.log).toEqual([["thread.delete", true]]);
});

it("does not claim to know about the files when their answer is lost", async () => {
  const tet = home(refuse(null));
  expect(await deleteThreadWithFiles(tet, ref, reviewed, tet.remove(true))).toBe(
    "files-unconfirmed",
  );
});

it("checks files only where the home keeps them, and never blocks a deletion", async () => {
  const older = home(() => reviewed);
  expect(await checkThreadFiles(older, ref)).toBeNull();
  expect(older.log).toEqual([]);

  const newer = home(() => reviewed, 1);
  expect(await checkThreadFiles(newer, ref)).toBe(reviewed);
  expect(newer.log).toEqual([["threadFiles", "personal", { ref: sent }]]);

  // A side thread has no list of its own. Anything else means that nobody knows.
  expect(await checkThreadFiles(home(refuse(404), 1), ref)).toBeNull();
  expect(await checkThreadFiles(home(refuse(null), 1), ref)).toBe("failed");
});

it("says on the button what happens to the files", () => {
  const label = (check: Parameters<typeof deleteThreadLabel>[0], withFiles = false) =>
    deleteThreadLabel(check, withFiles, mSource);
  expect(label(null)).toBe("Delete thread");
  expect(label("failed")).toBe("Delete thread");
  expect(label({ files: [], pending: [], kept: 0 })).toBe("Delete thread");
  expect(label({ files: [], pending: [], kept: 1 })).toBe("Delete thread and keep 1 file");
  expect(label(reviewed)).toBe("Delete thread and keep 5 files");
  expect(label(reviewed, true)).toBe("Delete thread and 2 files");
});
