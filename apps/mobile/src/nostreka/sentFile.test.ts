import type { FileRef } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { readSentFile } from "./sentFile";
import { TetCallError } from "./tetClient";

const read = async (input: {
  delivery?: FileRef["delivery"];
  online?: boolean;
  library?: number | null;
  message?: Error;
}) => {
  const calls: string[] = [];
  const { delivery = "confirmed", library, message } = input;
  const result = await readSentFile({
    fileRef: {
      version: 1,
      spaceId: "s1",
      itemId: "doc1",
      revisionId: "r1",
      currentRevisionId: "r2",
      origin: "attachment",
      delivery,
    },
    libraryOnline: input.online ?? true,
    signal: new AbortController().signal,
    fromLibrary: async ({ spaceId, itemId, revisionId }) => {
      calls.push(`library ${spaceId}/${itemId}/${revisionId}`);
      if (library !== undefined) throw new TetCallError({ status: library, message: "" });
      return "library";
    },
    fromMessage: async () => {
      calls.push("message");
      if (message) throw message;
      return "message";
    },
  }).catch((error: unknown) => error);
  return { result, calls };
};

it("reads the exact confirmed version from the library alone", async () => {
  expect(await read({})).toEqual({ result: "library", calls: ["library s1/doc1/r1"] });
});

it.each(["unknown", "pending", "failed"] as const)(
  "reads a %s delivery from its message",
  async (delivery) => {
    expect(await read({ delivery })).toEqual({ result: "message", calls: ["message"] });
  },
);

it.each([403, 404, 410])("never brings back what the library answers %i for", async (status) => {
  const { result, calls } = await read({ library: status });
  expect(result).toMatchObject({ status });
  expect(calls).toEqual(["library s1/doc1/r1"]);
});

it("falls back to the message while the library is out of reach", async () => {
  expect(await read({ online: false })).toEqual({ result: "message", calls: ["message"] });
  expect((await read({ library: null })).result).toBe("message");
  expect((await read({ library: 503 })).result).toBe("message");
  const gone = Object.assign(new Error("gone"), { status: 404 });
  expect((await read({ library: null, message: gone })).result).toMatchObject({ status: null });
});
