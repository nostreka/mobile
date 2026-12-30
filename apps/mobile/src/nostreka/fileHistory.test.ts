import { expect, it } from "vite-plus/test";
import {
  createDecisionSender,
  deleteDelivered,
  mergeDecision,
  mergeTargets,
  sameDecision,
  versionDecisions,
  type FileDecision,
  type FileHistory,
} from "./fileHistory";
import { savedFileOf, type LibraryEntry } from "./spaceCollection";
import { TetCallError } from "./tetClient";

const entry = (itemId: string, more: Partial<LibraryEntry> = {}): LibraryEntry => ({
  source: "library",
  key: `library:${itemId}`,
  spaceId: "home",
  name: `${itemId}.pdf`,
  folder: "",
  at: 0,
  revisionId: `${itemId}-2`,
  words: "",
  itemId,
  fromConversation: true,
  delivered: true,
  versions: [],
  ...more,
});
const fail = (status: number | null) => new TetCallError({ status, message: "" });

it("offers only delivered files of the same Space to combine with", () => {
  const entries = [
    entry("own"),
    entry("good"),
    entry("project", { spaceId: "shed" }),
    entry("saved", { delivered: false }),
  ];
  expect(mergeTargets(entries, entry("own")).map(({ itemId }) => itemId)).toEqual(["good"]);
});

it("bases each decision on the current version", () => {
  const version = (revisionId: string, current: boolean) => ({
    revisionId,
    version: 1,
    name: "a.pdf",
    size: 1,
    createdAt: "",
    current,
  });
  const history: FileHistory = {
    itemId: "a",
    currentRevisionId: "r2",
    versions: [version("r2", true), version("r1", false)],
    corrections: [],
  };
  expect(versionDecisions(history, history.versions[1]!)).toEqual([
    { method: "chooseFileVersion", id: "a", revisionId: "r1", baseRevisionId: "r2" },
    { method: "restoreFileVersion", id: "a", revisionId: "r1", baseRevisionId: "r2" },
    { method: "separateFile", id: "a", revisionId: "r1" },
  ]);
  expect(versionDecisions(history, history.versions[0]!)).toEqual([
    { method: "separateFile", id: "a", revisionId: "r2" },
  ]);
  const single = { ...history, versions: [version("r2", true)] };
  expect(versionDecisions(single, single.versions[0]!)).toEqual([]);
});

it("ties a failed merge to its target and its choice of the current version", () => {
  const history: FileHistory = {
    itemId: "a",
    currentRevisionId: "a-2",
    versions: [],
    corrections: [],
  };
  const failed = mergeDecision(history, entry("b"), false);
  expect(failed).toMatchObject({ intoId: "b", intoRevisionId: "b-2", currentRevisionId: "b-2" });
  expect(sameDecision(failed, mergeDecision(history, entry("b"), false))).toBe(true);
  expect(sameDecision(failed, mergeDecision(history, entry("c"), false))).toBe(false);
  expect(sameDecision(failed, mergeDecision(history, entry("b"), true))).toBe(false);
});

it("repeats an operation ID only for the same decision after a lost answer", async () => {
  const ids: unknown[] = [];
  const answers = [fail(null), fail(503), null, null, fail(409), null];
  let made = 0;
  const send = createDecisionSender(
    {
      call: async (_method: string, _space: string, params: Record<string, unknown>) => {
        ids.push(params.operationId);
        const answer = answers.shift();
        if (answer) throw answer;
        return { files: [] } as never;
      },
    },
    () => `op-${++made}`,
  );
  const decision: FileDecision = { method: "separateFile", id: "a", revisionId: "r1" };
  for (let sent = 0; sent < 6; sent++) await send("home", decision).catch(() => {});
  // Lost twice, then made. Made again. Refused. Decided once more.
  expect(ids).toEqual(["op-1", "op-1", "op-1", "op-2", "op-3", "op-4"]);
});

it("deletes only the version that the person saw as current", async () => {
  const calls: unknown[] = [];
  const answer = (error?: TetCallError) => ({
    call: async (...call: unknown[]) => {
      calls.push(call);
      if (error) throw error;
      return undefined as never;
    },
  });
  expect(await deleteDelivered(answer(), entry("a"))).toBe("deleted");
  expect(calls).toEqual([["deleteFile", "home", { id: "a", revisionId: "a-2" }]]);
  expect(await deleteDelivered(answer(fail(409)), entry("a"))).toBe("newer");
  await expect(deleteDelivered(answer(fail(null)), entry("a"))).rejects.toThrow();
});

it("saves an older version under its own name and type after files were combined", () => {
  const combined = entry("a", {
    name: "Oferta.docx",
    versions: [
      { id: "word", name: "Oferta.docx", createdAt: "" },
      { id: "pdf", name: "Oferta.pdf", createdAt: "" },
    ],
  });
  expect(savedFileOf(combined, "pdf")).toEqual({
    name: "Oferta.pdf",
    mimeType: "application/pdf",
  });
  expect(savedFileOf(combined, "word").name).toBe("Oferta.docx");
});
