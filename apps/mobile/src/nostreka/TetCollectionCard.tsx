import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import { part, plural, useGT } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { brandHeading } from "../components/brandAssets";
import { SymbolView } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import { displaySpaceName } from "../i18n/spaceName";
import { appAtomRegistry } from "../state/atom-registry";
import { useLandscapeColors } from "./Landscape";
import {
  canUndo,
  chosenKeys,
  collectionEntries,
  countEntries,
  isOpenEntry,
  withCollectionView,
  type CollectionAction,
  type CollectionDraft,
  type CollectionEntry,
  type CollectionGroup,
  type CollectionView,
} from "./projectCollection";
import { Action, Disclosure, styles, targetSize } from "./TetControls";
import { TetCard, TetTime } from "./TetMessage";
import { useTetRead } from "./TetPage";
import {
  isTetCallError,
  isTetConflict,
  isTetRejection,
  nostrekaTetClient as tet,
} from "./tetClient";

interface HeldCard extends CollectionDraft {
  readonly busy?: CollectionAction | null;
  readonly error?: "changed" | "rejected" | "unconfirmed" | null;
}
const NEW_CARD: HeldCard = { picks: {} };

/** Kept outside the card, which the list drops when it scrolls away, with the person's choices. */
const cardsAtom = Atom.make<ReadonlyMap<string, HeldCard>>(new Map()).pipe(Atom.keepAlive);
const heldCard = (id: string) => appAtomRegistry.get(cardsAtom).get(id) ?? NEW_CARD;
const updateCard = (id: string, update: (card: HeldCard) => HeldCard) =>
  appAtomRegistry.set(
    cardsAtom,
    new Map(appAtomRegistry.get(cardsAtom)).set(id, update(heldCard(id))),
  );

const isRefused = (cause: unknown) =>
  isTetCallError(cause) && cause.status !== null && [400, 401, 403, 404].includes(cause.status);

async function act(id: string, action: CollectionAction, keys?: ReadonlyArray<string>) {
  if (heldCard(id).busy) return;
  updateCard(id, (card) => ({ ...card, busy: action, error: null }));
  try {
    const view = await tet.collection(id, { action, ...(keys && { keys }) });
    updateCard(id, (card) => ({ ...withCollectionView(card, view), picks: {}, busy: null }));
  } catch (cause) {
    const error = isTetConflict(cause)
      ? "changed"
      : isTetRejection(cause)
        ? "rejected"
        : "unconfirmed";
    updateCard(id, (card) => ({ ...card, busy: null, error }));
  }
  // Brings the project into the lists, and after a failure tells whether the card changed anyway.
  await tet.refreshCatalog().catch(() => undefined);
}

function useCollectionCopy() {
  const gt = useGT();
  const items = (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} item`, other: part`${{ count }} items` })}`;
  const files = (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} file`, other: part`${{ count }} files` })}`;
  const tally = (entries: ReadonlyArray<CollectionEntry>) => {
    const count = countEntries(entries);
    const { threads, along } = count;
    return [
      threads > 0 &&
        (along > 0
          ? gt`${plural({ threads }, { one: part`${{ threads }} conversation`, other: part`${{ threads }} conversations` })} with ${plural({ along }, { one: part`${{ along }} file`, other: part`${{ along }} files` })}`
          : gt`${plural({ threads }, { one: part`${{ threads }} conversation`, other: part`${{ threads }} conversations` })}`),
      count.files > 0 && files(count.files),
    ]
      .filter(Boolean)
      .join(", ");
  };
  const title = (title: string | undefined) =>
    title === undefined
      ? gt({ context: "an item that Tet can no longer reach" })`Unavailable`
      : title || gt`Untitled`;
  const reasons: Readonly<Record<string, string>> = {
    gone: gt`no longer available`,
    moved: gt`moved to another Space since`,
    other_project: gt`put into another project since`,
    offline: gt`its computer is off`,
    changed: gt`changed since, so it stays as it is`,
    interrupted: gt`interrupted, so try again`,
  };
  const marks: Readonly<Record<string, string>> = {
    added: gt`In the project`,
    present: gt`Was already there`,
    undone: gt`Taken back`,
  };
  const about = (entry: CollectionEntry) => {
    const { kind, files: along = 0, source, inProject, state, reason } = entry;
    return [
      kind === "thread" ? gt`Conversation` : gt({ context: "kind of an item" })`File`,
      kind === "thread" && along > 0 && `+${files(along)}`,
      source && gt`from ${{ source }}`,
      inProject && isOpenEntry(entry) && gt`now in the project ${{ project: inProject }}`,
      marks[state],
      reason && (reasons[reason] ?? gt`didn’t work`),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const space = (name: string) =>
    (name === "Personal" ? displaySpaceName({ id: "personal", name }, gt) : undefined) ?? name;
  const uncertain = gt({ context: "an item that may not belong here" })`Uncertain`;
  return { items, tally, title, about, space, uncertain };
}

function Box({ checked, disabled }: { checked: boolean | "mixed"; disabled: boolean }) {
  const colors = useLandscapeColors();
  return (
    <View
      style={{
        width: 22,
        height: 22,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 7,
        borderWidth: 1.5,
        borderColor: checked ? colors.accent : colors.muted,
        backgroundColor: checked ? colors.accent : "transparent",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {checked ? (
        <SymbolView
          name={checked === "mixed" ? "minus" : "checkmark"}
          size={13}
          tintColor={colors.quiet}
        />
      ) : null}
    </View>
  );
}

function UncertainMark() {
  const colors = useLandscapeColors();
  const { uncertain } = useCollectionCopy();
  return (
    <Text style={{ color: colors.question, fontSize: 12, fontWeight: "600" }}>{uncertain}</Text>
  );
}

interface Choosing {
  readonly chosen: ReadonlySet<string>;
  /** Missing when nothing more can go in. */
  readonly choose: ((keys: ReadonlyArray<string>, on: boolean) => void) | undefined;
  readonly takeOut: ((key: string) => void) | undefined;
  readonly busy: boolean;
  readonly live: boolean;
}

function Entry({
  entry,
  marked,
  chosen,
  choose,
  takeOut,
  busy,
  live,
}: Choosing & { entry: CollectionEntry; marked: boolean }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const copy = useCollectionCopy();
  const title = copy.title(entry.title);
  const about = copy.about(entry);
  const failed = entry.state === "failed";
  const text = (
    <View style={{ flex: 1, gap: 2 }}>
      <Text
        style={{
          color: entry.title === undefined ? colors.muted : colors.text,
          fontSize: 15,
          lineHeight: 20,
        }}
      >
        {title}
      </Text>
      <Text style={{ color: failed ? colors.danger : colors.muted, fontSize: 13, lineHeight: 18 }}>
        {about}
      </Text>
      {marked ? <UncertainMark /> : null}
    </View>
  );
  const row = {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: targetSize,
    paddingVertical: 6,
  } as const;
  if (choose && isOpenEntry(entry)) {
    const checked = chosen.has(entry.key);
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={[title, about, marked && copy.uncertain].filter(Boolean).join(", ")}
        accessibilityState={{ checked, disabled: busy }}
        disabled={busy}
        onPress={() => choose([entry.key], !checked)}
        style={row}
      >
        <Box checked={checked} disabled={busy} />
        {text}
      </Pressable>
    );
  }
  return (
    <View style={row}>
      {text}
      {takeOut && entry.state === "added" ? (
        <Action
          label={gt({ context: "takes one item back out of the project" })`Take out`}
          accessibilityLabel={gt`Take out of the project: ${{ title }}`}
          disabled={busy || !live}
          onPress={() => takeOut(entry.key)}
        />
      ) : null}
    </View>
  );
}

function Group({
  group,
  unfolded,
  ...choosing
}: Choosing & { group: CollectionGroup; unfolded: boolean }) {
  const colors = useLandscapeColors();
  const copy = useCollectionCopy();
  const tally = copy.tally(group.entries);
  const { chosen, choose, busy } = choosing;
  const [toggled, setToggled] = useState<boolean | null>(null);
  const expanded = toggled ?? unfolded;
  const free = group.entries.filter(isOpenEntry).map(({ key }) => key);
  const picked = free.filter((key) => chosen.has(key)).length;
  const checked = picked === 0 ? false : picked === free.length ? true : "mixed";
  const uncertain = group.entries.every((entry) => entry.uncertain);
  return (
    <View style={{ borderTopWidth: 1, borderColor: colors.line }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {choose && free.length ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={group.title}
            accessibilityState={{ checked, disabled: busy }}
            disabled={busy}
            onPress={() => choose(free, checked !== true)}
            style={{ width: targetSize, minHeight: targetSize, justifyContent: "center" }}
          >
            <Box checked={checked} disabled={busy} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[group.title, tally, uncertain && copy.uncertain]
            .filter(Boolean)
            .join(", ")}
          accessibilityState={{ expanded }}
          onPress={() => setToggled(!expanded)}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            minHeight: targetSize,
            paddingVertical: 6,
          }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: "600" }}>
              {group.title}
            </Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>{tally}</Text>
            {uncertain ? <UncertainMark /> : null}
          </View>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={12}
            tintColor={colors.muted}
          />
        </Pressable>
      </View>
      {expanded ? (
        <View style={{ paddingStart: 12, paddingBottom: 6 }}>
          {group.why ? (
            <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>{group.why}</Text>
          ) : null}
          {group.entries.map((entry) => (
            <Entry
              key={entry.key}
              entry={entry}
              marked={!uncertain && entry.uncertain === true}
              {...choosing}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** What stays out, and who can see the rest. */
function Reach({ view }: { view: CollectionView }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const copy = useCollectionCopy();
  const { outside, unavailable = 0, offline = 0, already = 0, hiddenReaders = 0 } = view;
  const quiet = { color: colors.muted, fontSize: 13, lineHeight: 19 };
  const missing = [
    unavailable > 0 && gt`${{ items: copy.items(unavailable) }} unavailable to Tet`,
    offline > 0 && gt`${{ items: copy.items(offline) }} on a computer that is off`,
    already > 0 && gt`${{ items: copy.items(already) }} already in the project`,
  ]
    .filter(Boolean)
    .join(" · ");
  const readers = [
    ...view.readers.map(copy.space),
    ...(hiddenReaders > 0 ? [gt`${{ count: hiddenReaders }} hidden`] : []),
  ].join(", ");
  return (
    <View style={{ gap: 6, borderTopWidth: 1, borderColor: colors.line, paddingTop: 8 }}>
      {outside.length ? (
        <Disclosure
          label={gt`${{ items: copy.items(outside.length) }} in other Spaces, left there`}
        >
          {outside.map(({ title, space }, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the list never changes, and titles can repeat
            <Text key={index} style={[quiet, { paddingBottom: 6 }]}>
              <Text style={{ color: colors.text }}>{copy.title(title)}</Text>
              {` · ${copy.space(space)}`}
            </Text>
          ))}
        </Disclosure>
      ) : null}
      {missing ? <Text style={quiet}>{missing}</Text> : null}
      <Text style={quiet}>
        {view.space === undefined
          ? gt`Nothing is copied or moved, and nobody gains access.`
          : gt`In the Space ${{ space: copy.space(view.space) }}. Nothing is copied or moved, and nobody gains access.`}
        {readers ? ` ${gt`Agents in these Spaces can see it, as before: ${{ readers }}.`}` : ""}
      </Text>
    </View>
  );
}

function Outcome({ view }: { view: CollectionView }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const copy = useCollectionCopy();
  const of = (state: string) => collectionEntries(view).filter((entry) => entry.state === state);
  const body = { color: colors.text, fontSize: 15, lineHeight: 22 };
  const left = view.state === "done" ? of("failed") : of("kept");
  const lines =
    view.state === "done"
      ? [
          of("added").length
            ? gt`In the project now: ${{ items: copy.tally(of("added")) }}.`
            : gt`Nothing was added.`,
          left.length > 0 && gt`Didn’t go in: ${{ items: copy.items(left.length) }}.`,
        ]
      : [
          of("undone").length > 0
            ? gt`Taken back: ${{ items: copy.items(of("undone").length) }}.`
            : left.length === 0 && gt`Nothing was added.`,
          left.length > 0 &&
            gt`Left as they are because they changed since: ${{ items: copy.items(left.length) }}.`,
          view.project.archived && view.project.isNew && gt`The empty project is in the archive.`,
        ];
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
      <Text selectable style={body}>
        {lines.filter(Boolean).join(" ")}
      </Text>
      {left.map((entry) => (
        <Text
          key={entry.key}
          style={{ color: colors.muted, fontSize: 13, lineHeight: 19, paddingStart: 12 }}
        >
          <Text style={{ color: colors.text }}>{copy.title(entry.title)}</Text>
          {` · ${copy.about(entry)}`}
        </Text>
      ))}
    </View>
  );
}

/** What Tet gathered for a project. The person reviews it once, and the same card takes it back. */
export function TetCollectionCard({
  id,
  text,
  createdAt,
  live,
}: {
  id: string;
  text: string;
  createdAt: string;
  live: boolean;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const copy = useCollectionCopy();
  const revision = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.collections?.[id],
  );
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const card = useAtomValue(cardsAtom).get(id) ?? NEW_CARD;
  const load = useCallback(
    // Access can change without a new revision, so every return to the screen reads the card again.
    async (signal: AbortSignal) => {
      try {
        const view = await tet.collection(id, {}, signal);
        updateCard(id, (card) => withCollectionView(card, view));
        return view;
      } catch (cause) {
        if (!signal.aborted && isRefused(cause))
          updateCard(id, ({ view: _, ...card }) => ({ ...card, picks: {} }));
        throw cause;
      }
    },
    [id],
  );
  const read = useTetRead(load, true, revision === undefined ? "" : String(revision));
  const { busy = null, error } = card;
  const view = grant === "none" ? undefined : card.view;
  // A home without these reviews leaves the message as the plain text that it also is.
  const unknown = isRefused(read.error);
  const split = text.indexOf("\n");
  const name = view?.project.name ?? (split < 0 ? text : text.slice(0, split));
  const note = view?.note ?? (split < 0 ? "" : text.slice(split + 1));
  const state = view?.state;
  const proposed = state === "proposed";
  const done = state === "done";
  const entries = view ? collectionEntries(view) : [];
  const chosen = chosenKeys(card);
  const failed = entries.filter((entry) => entry.state === "failed" && isOpenEntry(entry));
  const blocked = !live || busy !== null;
  const project = view?.project.id;
  const labels: Readonly<Record<string, string>> = {
    proposed: gt`Waiting for you`,
    done: gt({ context: "a review whose items went into a project" })`Gathered`,
    undone: gt`Taken back`,
    dismissed: gt`Declined`,
    replaced: gt`A newer review is below`,
  };
  const choose = (keys: ReadonlyArray<string>, on: boolean) =>
    updateCard(id, (card) => ({
      ...card,
      picks: { ...card.picks, ...Object.fromEntries(keys.map((key) => [key, on])) },
    }));
  return (
    <TetCard accent={proposed ? colors.question : undefined}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 }}>
        <Text style={{ color: colors.muted, fontSize: 13, fontWeight: "600" }}>
          {gt`Gather into a project`}
        </Text>
        <TetTime at={createdAt} />
        {state && labels[state] ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{
              color: proposed ? colors.question : done ? colors.success : colors.muted,
              fontSize: 13,
              fontWeight: "600",
            }}
          >
            {labels[state]}
          </Text>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}>
        <Text
          accessibilityRole="header"
          style={[brandHeading, { color: colors.text, fontSize: 17, flexShrink: 1 }]}
        >
          {name}
        </Text>
        {proposed && view?.project.isNew ? (
          <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`new project`}</Text>
        ) : null}
      </View>
      {note && !done && state !== "undone" ? (
        <Text selectable style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>
          {note}
        </Text>
      ) : null}
      {view || unknown ? null : read.status}
      {view && (done || state === "undone") ? <Outcome view={view} /> : null}
      {view && (proposed || done || state === "undone") ? (
        <View>
          {view.groups.map((group, index) => (
            <Group
              // Folds again after an action, so what came of it stays in sight.
              // oxlint-disable-next-line react/no-array-index-key -- the groups never change, and titles can repeat
              key={`${state}/${index}`}
              group={group}
              unfolded={proposed && entries.length <= 6}
              chosen={new Set(chosen)}
              choose={proposed || done ? choose : undefined}
              takeOut={done ? (key) => void act(id, "undo", [key]) : undefined}
              busy={busy !== null}
              live={live}
            />
          ))}
        </View>
      ) : null}
      {view && proposed ? <Reach view={view} /> : null}
      {error && (proposed || done) ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, fontSize: 14 }}>
          {error === "changed"
            ? gt`Something changed in the meantime. If this keeps happening, ask Tet to gather it again.`
            : error === "rejected"
              ? gt`Tet rejected this request.`
              : gt`Could not confirm the action. Try again.`}
        </Text>
      ) : null}
      {proposed ? (
        <View style={styles.buttons}>
          <Button
            tone="primary"
            label={
              chosen.length
                ? gt`Gather ${{ items: copy.items(chosen.length) }}`
                : gt`Choose something`
            }
            disabled={blocked || !chosen.length}
            loading={busy === "apply"}
            onPress={() => void act(id, "apply", chosen)}
          />
          <Button
            tone="outline"
            label={gt`Not now`}
            disabled={blocked}
            loading={busy === "dismiss"}
            onPress={() => void act(id, "dismiss")}
          />
        </View>
      ) : null}
      {done ? (
        <View style={styles.buttons}>
          {project ? (
            <Button
              tone="primary"
              label={gt({ context: "verb, opens a project of a Space" })`Open project`}
              onPress={() => navigation.navigate("TetProject", { spaceId: project })}
            />
          ) : null}
          {chosen.length || failed.length ? (
            <Button
              tone="outline"
              label={
                chosen.length ? gt`Add ${{ items: copy.items(chosen.length) }}` : gt`Try again`
              }
              disabled={blocked}
              loading={busy === "apply"}
              onPress={() =>
                void act(id, "apply", chosen.length ? chosen : failed.map(({ key }) => key))
              }
            />
          ) : null}
          {view && canUndo(view) ? (
            <Button
              tone="outline"
              label={gt`Undo`}
              disabled={blocked}
              loading={busy === "undo"}
              onPress={() => void act(id, "undo")}
            />
          ) : null}
        </View>
      ) : null}
    </TetCard>
  );
}
