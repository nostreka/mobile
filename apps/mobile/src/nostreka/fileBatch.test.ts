import { expect, it } from "vite-plus/test";
import { againHelps, moveFiles, reversed, type FileOutcome, type MoveRow } from "./fileBatch";

const failure = (status: number, message = "") => Object.assign(new Error(message), { status });
const row = (name: string): MoveRow => ({ from: name, to: `Umowy/${name}`, revisionId: "1" });
const states = (results: readonly (MoveRow & FileOutcome)[]) =>
  results.map(({ from, state }) => `${from} ${state}`);

/** A folder on another computer. `refuse` stops a move, and `lose` drops the answer after one. */
function disk(names: readonly string[]) {
  const files = new Map(names.map((name) => [name, "1"]));
  const home = {
    files,
    moves: [] as string[],
    offline: false,
    refuse: new Map<string, Error>(),
    lose: new Set<string>(),
    stat: async (path: string) => {
      if (home.offline) throw failure(503);
      if (!files.has(path)) throw failure(404);
      return { revisionId: files.get(path)! };
    },
    move: async (
      from: string,
      to: string,
      revisionId?: string,
    ): Promise<{ revisionId: string } | undefined> => {
      home.moves.push(from);
      const refusal = home.refuse.get(from);
      if (refusal) throw refusal;
      if (!files.has(from)) throw failure(404);
      if (files.has(to)) throw failure(409, "Destination already exists.");
      if (files.get(from) !== revisionId) throw failure(409, "File changed on disk.");
      files.set(to, files.get(from)!);
      files.delete(from);
      if (home.lose.delete(from)) {
        home.offline = true;
        throw failure(503);
      }
      return undefined;
    },
  };
  return home;
}

it("gives each file its own outcome, and tries only the needed ones again", async () => {
  const names = ["a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg"];
  const home = disk([...names, "Umowy/b.jpg"]);
  home.refuse.set("c.jpg", failure(403)).set("d.jpg", failure(502));
  const first = await moveFiles(names.map(row), home);
  expect(states(first)).toEqual([
    "a.jpg done",
    "b.jpg taken",
    "c.jpg refused",
    "d.jpg failed",
    "e.jpg done",
  ]);
  home.refuse.clear();
  home.moves.length = 0;
  await moveFiles(
    first.filter(({ state }) => againHelps(state)),
    home,
  );
  expect(home.moves).toEqual(["c.jpg", "d.jpg"]);
  expect(home.files.has("b.jpg")).toBe(true);
});

it("never mistakes another file for the one whose answer was lost", async () => {
  const home = disk(["a.pdf", "b.pdf", "Umowy/a.pdf"]);
  home.lose.add("a.pdf");
  const first = await moveFiles([row("a.pdf"), row("b.pdf")], { ...home, rename: true });
  expect(states(first)).toEqual(["a.pdf unsure", "b.pdf waiting"]);
  home.offline = false;
  const again = await moveFiles(first, home);
  expect(again.map(({ state, to }) => [state, to])).toEqual([
    ["done", "Umowy/a (2).pdf"],
    ["done", "Umowy/b.pdf"],
  ]);
});

it("undoes only the moved files, not what took their place", async () => {
  const home = disk(["a", "b", "c"]);
  const moved = await moveFiles([row("a"), row("b"), row("c")], home);
  home.files.set("Umowy/b", "somebody else's");
  expect(states(await moveFiles(reversed(moved), home))).toEqual([
    "Umowy/a done",
    "Umowy/b changed",
    "Umowy/c done",
  ]);
  expect(Object.fromEntries(home.files)).toEqual({ a: "1", c: "1", "Umowy/b": "somebody else's" });
});

it("does not take a different file at the destination for the moved one", async () => {
  // The answer is lost, and until somebody asks, another file takes the name.
  const home = disk(["a", "b"]);
  const move: typeof home.move = async (from, to, revisionId) => {
    await home.move(from, to, revisionId);
    if (from !== "a") return undefined;
    home.files.set(to, "2");
    throw failure(502);
  };
  const results = await moveFiles([row("a"), row("b")], { ...home, move });
  expect(states(results)).toEqual(["a other", "b done"]);
  const [again] = await moveFiles([{ ...row("a"), state: "unsure" }], home);
  expect(again?.state).toBe("other");
  expect(againHelps("other")).toBe(false);
});

it("undoes with the revision that the home told, and leaves what it cannot be sure of", async () => {
  // Reading a file gave it another revision than the listed one. An older home does not tell it.
  const undone = async (tells: boolean) => {
    const home = disk(["a"]);
    const move: typeof home.move = async (from, to, revisionId) => {
      await home.move(from, to, revisionId);
      if (from !== "a") return undefined;
      home.files.set(to, "2");
      return tells ? { revisionId: "2" } : undefined;
    };
    const moved = await moveFiles([row("a")], { ...home, move });
    return states(await moveFiles(reversed(moved), { ...home, move }));
  };
  expect(await undone(true)).toEqual(["Umowy/a done"]);
  expect(await undone(false)).toEqual(["Umowy/a changed"]);
});
