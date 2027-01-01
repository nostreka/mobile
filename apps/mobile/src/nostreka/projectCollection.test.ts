import { expect, it } from "vite-plus/test";
import {
  canUndo,
  chosenKeys,
  countEntries,
  collectionEntries,
  decodeCollection,
  withCollectionView,
} from "./projectCollection";

/** As the home answers, with fields and a reason that this version does not know. */
const answer = (revision = 1, state = "proposed") => ({
  id: "c",
  state,
  revision,
  createdAt: "2027-01-01T10:00:00.000Z",
  note: "Zebrane.",
  project: { id: null, name: "Wiata", isNew: true, archived: false },
  readers: [],
  withConversation: 1,
  groups: [
    {
      title: "Drewno",
      entries: [
        { key: "1", kind: "thread", title: "Oferty", files: 2, ref: {}, state: "proposed" },
        { key: "2", kind: "file", title: "szkic.pdf", itemId: "i", state: "proposed" },
        { key: "3", kind: "thread", title: "Łódka", uncertain: true, state: "proposed" },
        { key: "4", kind: "thread", state: "proposed" },
        { key: "5", kind: "thread", title: "Plac", files: 1, state: "failed", reason: "new" },
      ],
    },
  ],
  outside: [],
});

it("gathers what Tet was sure of until the person changes it, and nothing more on its own", () => {
  const view = decodeCollection(answer());
  expect(chosenKeys({ view, picks: {} })).toEqual(["1", "2", "5"]);
  expect(chosenKeys({ view, picks: { 1: false, 3: true, 4: true } })).toEqual(["2", "3", "5"]);
  expect(chosenKeys({ view: { ...view, state: "done" }, picks: {} })).toEqual([]);
  expect(countEntries(collectionEntries(view))).toEqual({ threads: 4, along: 3, files: 1 });
});

it("keeps a newer answer and the person's choices when an older read arrives late", () => {
  const proposed = withCollectionView(
    { picks: { 3: true } },
    decodeCollection(answer(1, "proposed")),
  );
  const chosen = { ...proposed, picks: { 3: true } };
  expect(withCollectionView(chosen, decodeCollection(answer(1))).picks).toEqual({ 3: true });
  const done = withCollectionView(chosen, decodeCollection(answer(3, "done")));
  expect(done.picks).toEqual({});
  expect(withCollectionView(done, decodeCollection(answer(1)))).toBe(done);
});

it("drops an item that went out of reach without a new revision and keeps the other choices", () => {
  const seen = { picks: { 3: true }, view: decodeCollection(answer()) };
  const now = answer();
  const { title: _, ...hidden } = now.groups[0]!.entries[0]!;
  const again = withCollectionView(
    seen,
    decodeCollection({
      ...now,
      groups: [{ title: "Drewno", entries: [hidden, ...now.groups[0]!.entries.slice(1)] }],
    }),
  );
  expect(chosenKeys(again)).toEqual(["2", "3", "5"]);
});

it("can take back a project made for a review in which everything failed, but no project from before", () => {
  const failed = (project: object) => {
    const view = answer(2, "done");
    return decodeCollection({ ...view, project: { ...view.project, id: "p", ...project } });
  };
  expect(canUndo(failed({}))).toBe(true);
  expect(canUndo(failed({ isNew: false }))).toBe(false);
  expect(canUndo(failed({ archived: true }))).toBe(false);
});
