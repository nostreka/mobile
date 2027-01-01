import * as Schema from "effect/Schema";

// States, kinds and reasons stay plain text, so a newer home can add one without hiding the card.
const CollectionEntry = Schema.Struct({
  key: Schema.String,
  kind: Schema.String,
  /** Missing once Tet can no longer reach the item. */
  title: Schema.optionalKey(Schema.String),
  /** Files that a conversation brings along. */
  files: Schema.optionalKey(Schema.Number),
  /** The conversation that a file came from. */
  source: Schema.optionalKey(Schema.String),
  /** The project that the conversation would leave. */
  inProject: Schema.optionalKey(Schema.String),
  uncertain: Schema.optionalKey(Schema.Boolean),
  state: Schema.String,
  reason: Schema.optionalKey(Schema.String),
});
export type CollectionEntry = typeof CollectionEntry.Type;

const CollectionGroup = Schema.Struct({
  title: Schema.String,
  why: Schema.optionalKey(Schema.String),
  entries: Schema.Array(CollectionEntry),
});
export type CollectionGroup = typeof CollectionGroup.Type;

const CollectionView = Schema.Struct({
  id: Schema.String,
  revision: Schema.Number,
  state: Schema.String,
  note: Schema.String,
  project: Schema.Struct({
    id: Schema.NullOr(Schema.String),
    name: Schema.String,
    isNew: Schema.Boolean,
    archived: Schema.Boolean,
  }),
  space: Schema.optionalKey(Schema.String),
  /** Other Spaces whose agents can see the project. */
  readers: Schema.Array(Schema.String),
  hiddenReaders: Schema.optionalKey(Schema.Number),
  groups: Schema.Array(CollectionGroup),
  /** What stays where it is, in other Spaces. */
  outside: Schema.Array(Schema.Struct({ title: Schema.String, space: Schema.String })),
  unavailable: Schema.optionalKey(Schema.Number),
  offline: Schema.optionalKey(Schema.Number),
  already: Schema.optionalKey(Schema.Number),
});
export type CollectionView = typeof CollectionView.Type;
export const decodeCollection = Schema.decodeUnknownSync(CollectionView);

export type CollectionAction = "apply" | "undo" | "dismiss";

/** What this phone holds about one card. */
export interface CollectionDraft {
  readonly view?: CollectionView;
  /** Boxes that the person changed, by entry. */
  readonly picks: Readonly<Record<string, boolean>>;
}

export const collectionEntries = (view: CollectionView) =>
  view.groups.flatMap(({ entries }) => entries);

/** Whether an entry can still go into the project. */
export const isOpenEntry = ({ state, title }: CollectionEntry) =>
  title !== undefined && (state === "proposed" || state === "failed");

/** A project made for a review in which everything failed is still there to take back. */
export const canUndo = (view: CollectionView) =>
  view.state === "done" &&
  (collectionEntries(view).some(({ state }) => state === "added") ||
    (view.project.isNew && view.project.id !== null && !view.project.archived));

/** The entries that go in now: what Tet was sure of, until the person changes it. */
export function chosenKeys({ view, picks }: CollectionDraft): ReadonlyArray<string> {
  if (!view) return [];
  return collectionEntries(view)
    .filter(
      (entry) =>
        isOpenEntry(entry) && (picks[entry.key] ?? (view.state === "proposed" && !entry.uncertain)),
    )
    .map(({ key }) => key);
}

/** Takes an answer from the home, unless a newer one overtook it. */
export function withCollectionView<T extends CollectionDraft>(draft: T, view: CollectionView): T {
  if (draft.view && draft.view.revision > view.revision) return draft;
  return { ...draft, view, picks: draft.view?.state === view.state ? draft.picks : {} };
}

/** Files that come with a conversation are counted apart from those that go in on their own. */
export function countEntries(entries: ReadonlyArray<CollectionEntry>) {
  const threads = entries.filter(({ kind }) => kind === "thread");
  return {
    threads: threads.length,
    along: threads.reduce((sum, { files = 0 }) => sum + files, 0),
    files: entries.length - threads.length,
  };
}
