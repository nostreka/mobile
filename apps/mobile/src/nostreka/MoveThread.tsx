import { useAtomValue } from "@effect/atom-react";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { part, plural, useGT } from "gt-react-native";
import { Fragment, useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import * as Dialog from "../components/ui/Dialog";
import { ListActionRow } from "../components/ui/ListActionRow";
import { ListSection } from "../components/ui/ListSection";
import { Notice } from "../components/ui/Notice";
import { Sheet } from "../components/ui/Sheet";
import { SheetScrollView } from "../components/ui/SheetScrollView";
import { showThreadUndoNotice } from "../features/home/thread-undo-notice";
import { labeledSpaceName } from "../i18n/spaceName";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import {
  isTetConflict,
  nostrekaTetClient as tet,
  type TetMovePlan,
  type TetMoveResult,
  type TetSpace,
} from "./tetClient";
import { moveAsShown, planMove } from "./threadMove";
import { useThreadSpaces } from "./useReading";

type Gt = ReturnType<typeof useGT>;

interface MoveRequest {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly from: string;
  /** The Space an Undo could not return to, because access changed since the move. */
  readonly undoTo?: string;
}

/** A null plan: the thread works, and its home does not say more until it is idle. */
type Destination = { readonly plan: TetMovePlan | null } | "failed";

/** This many names still fit in a row. */
const NAMED = 2;

const moveRequestAtom = Atom.make<MoveRequest | null>(null).pipe(Atom.keepAlive);

export function openMoveThread(request: MoveRequest) {
  appAtomRegistry.set(moveRequestAtom, request);
}

/** Mounted at the app root, as a move can take away the row that opened it. */
export function MoveThreadHost() {
  const request = useAtomValue(moveRequestAtom);
  return request ? (
    <MoveThread
      key={JSON.stringify(request)}
      request={request}
      onClose={() => {
        if (appAtomRegistry.get(moveRequestAtom) === request)
          appAtomRegistry.set(moveRequestAtom, null);
      }}
    />
  ) : null;
}

function offerUndo(
  gt: Gt,
  { environmentId, threadId, from }: MoveRequest,
  to: TetSpace,
  plan: TetMovePlan,
  result: TetMoveResult,
) {
  const ref = { environmentId, threadId };
  showThreadUndoNotice({
    action: "Moved",
    message: gt`Moved to "${{ space: to.name ?? to.id }}".`,
    description: (result.readers ?? plan.readers).length
      ? gt`Undoing changes future visibility, but cannot undo data already read.`
      : undefined,
    claim: ThreadUndo.begin("move", scopedThreadKey(environmentId, threadId)),
    undo: async () => {
      try {
        const preview = result.undo ?? (await tet.previewMove(ref, to.id, from)).preview;
        await tet.moveThread(ref, to.id, from, preview);
      } catch (error) {
        if (isTetConflict(error)) openMoveThread({ ...ref, from: to.id, undoTo: from });
        else Dialog.alert(gt`Could not undo`, gt`Try again.`);
      }
    },
  });
}

/** What a move opens up and closes off, one fact per line. `full` names every Space and item. */
function reachLines(
  gt: Gt,
  {
    readers,
    unavailable,
    matter,
    clearsProject,
  }: Pick<TetMovePlan, "readers" | "unavailable" | "matter" | "clearsProject">,
  matterSpace: string,
  full: boolean,
) {
  const lines: string[] = [];
  if (readers.length > NAMED && !full)
    lines.push(
      gt`${plural(
        { count: readers.length },
        {
          one: part`New access: ${{ count: readers.length }} Space`,
          other: part`New access: ${{ count: readers.length }} Spaces`,
        },
      )}`,
    );
  else if (readers.length) lines.push(gt`New access: ${{ spaces: readers.join(", ") }}`);
  if (unavailable.length > NAMED && !full)
    lines.push(gt`The thread loses access to saved items: ${{ count: unavailable.length }}`);
  else if (unavailable.length)
    lines.push(gt`The thread loses access to: ${{ items: unavailable.join(", ") }}`);
  if (clearsProject) lines.push(gt`Detaches project: ${{ project: clearsProject }}`);
  if (!lines.length) lines.push(gt`No one else gains access`);
  if (matter) {
    lines.push(gt`Tet's matter stays in ${{ space: matterSpace }}.`);
    if (!matter.continues) lines.push(gt`Tet can't continue it here.`);
  }
  return lines;
}

/** Chooses another Space for a thread. Each row says who gains access, so a tap moves at once. */
function MoveThread({
  request,
  onClose,
}: {
  readonly request: MoveRequest;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { environmentId, threadId, undoTo } = request;
  const { spaces, archivedSpaces, findSpace, spaceOf } = useThreadSpaces();
  const canStop = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const attempt = useRef<AbortController | null>(null);
  /** Aborted once the thread or the list of Spaces changed, as its answers no longer apply. */
  const loading = useRef<AbortSignal>(undefined);
  const [working, setWorking] = useState<{
    readonly from: string;
    readonly to: string;
    readonly phase: "waiting" | "moving";
  } | null>(null);
  const [problem, setProblem] = useState<{ readonly to: string; readonly message: string } | null>(
    null,
  );
  const [stopping, setStopping] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  // The catalog already names the new Space while a confirmed move is finishing.
  const from = working?.from ?? spaceOf(environmentId, threadId)?.id ?? request.from;
  const [loaded, setLoaded] = useState<{
    readonly from: string;
    readonly destinations: Readonly<Record<string, Destination | undefined>>;
  }>({ from, destinations: {} });
  const destinations = loaded.from === from ? loaded.destinations : {};
  // Archived Spaces come apart and a project is no destination, but the thread can be in one or
  // return to it.
  const rows = [
    ...spaces,
    ...[...new Set([from, undoTo])].flatMap((id) => {
      const space = id && !spaces.some((entry) => entry.id === id) ? findSpace(id) : undefined;
      return space ? [space] : [];
    }),
  ];
  const archived = archivedSpaces.filter((space) => !rows.some(({ id }) => id === space.id));
  const ref = { environmentId, threadId };

  const show = (to: string, destination: Destination | undefined) =>
    setLoaded((current) => ({
      from,
      destinations: {
        ...(current.from === from ? current.destinations : {}),
        [to]: destination,
      },
    }));
  const ask = (to: string): Promise<Destination> =>
    planMove(tet, ref, from, to).then(
      (plan) => ({ plan }),
      () => "failed",
    );
  const load = (to: string, signal: AbortSignal | undefined) =>
    void ask(to).then((destination) => {
      if (!signal?.aborted) show(to, destination);
    });
  const loadAll = useEffectEvent((signal: AbortSignal) => {
    for (const { id } of [...rows, ...(showArchived ? archived : [])])
      if (id !== from) load(id, signal);
  });
  const rowIds = JSON.stringify([...rows, ...archived].map(({ id }) => id));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the home what a move to each Space would change
  useEffect(() => {
    const controller = new AbortController();
    loading.current = controller.signal;
    loadAll(controller.signal);
    return () => controller.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Ask again when the thread or the list of Spaces changes.
  }, [from, rowIds]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a closed sheet must not move the thread later
  useEffect(() => () => attempt.current?.abort(), []);

  // The home checks each Space, so archived ones wait until the person looks for one.
  const toggleArchived = () => {
    if (!showArchived)
      for (const { id } of archived) if (!destinations[id]) load(id, loading.current);
    setShowArchived(!showArchived);
  };

  const move = async (space: TetSpace, shown: TetMovePlan | null) => {
    if (attempt.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    attempt.current = controller;
    setProblem(null);
    setStopping(false);
    const outcome = await moveAsShown({
      client: tet,
      ref,
      from,
      to: space.id,
      shown,
      signal,
      onPhase: (phase) => setWorking({ from, to: space.id, phase }),
    }).catch(() => "failed" as const);
    if (outcome === "failed") {
      setProblem({ to: space.id, message: gt`Could not move thread. Try again.` });
    } else if (outcome && "moved" in outcome) {
      offerUndo(gt, { ...ref, from }, space, outcome.plan, outcome.moved);
      onClose();
      return;
    } else if (outcome) {
      show(space.id, { plan: outcome.changed });
      setProblem({ to: space.id, message: gt`Access changed. Review and choose again.` });
    }
    attempt.current = null;
    setWorking(null);
  };
  const stop = async () => {
    setStopping(true);
    const result = await interrupt({ environmentId, input: { threadId } });
    if (result._tag !== "Failure") return;
    setStopping(false);
    Dialog.alert(gt`Could not stop agent`, gt`Try again.`);
  };

  const row = (space: TetSpace) => {
    const name = space.name ?? space.id;
    const label = labeledSpaceName(space, gt) ?? space.id;
    if (space.id === from)
      return (
        <ListActionRow
          icon="folder"
          label={label}
          description={gt`Here now`}
          disabled
          onPress={() => {}}
        />
      );
    const icon = space.id === undoTo ? "arrow.uturn.backward" : "folder";
    const destination = destinations[space.id];
    if (!destination)
      return (
        <ListActionRow
          icon={icon}
          label={label}
          description={gt`Checking access…`}
          loading
          onPress={() => {}}
        />
      );
    if (destination === "failed")
      return (
        <ListActionRow
          icon={icon}
          label={label}
          description={gt`Could not check access.`}
          detail={gt`Retry`}
          disabled={working !== null}
          onPress={() => {
            show(space.id, undefined);
            load(space.id, loading.current);
          }}
        />
      );
    const { plan } = destination;
    const open = expanded === space.id;
    const reach = plan && {
      ...plan,
      // The Space the person picks gains the conversation by definition.
      readers: plan.readers.filter((reader) => reader !== name && reader !== rawName(space.id)),
    };
    const long =
      reach !== null && (reach.readers.length > NAMED || reach.unavailable.length > NAMED);
    const message =
      problem?.to === space.id
        ? problem.message
        : !problem && space.id === undoTo && plan && !plan.busy
          ? gt`Access changed. Review and choose again.`
          : null;
    const description = [
      ...(reach
        ? reachLines(
            gt,
            reach,
            (reach.matter && findSpace(reach.matter.space)?.name) ?? reach.matter?.space ?? "",
            open,
          )
        : [gt`Access will be checked when the conversation finishes.`]),
      ...(plan?.busy ? [gt`Will move when the conversation finishes.`] : []),
    ].join("\n");
    return (
      <>
        <ListActionRow
          icon={icon}
          label={label}
          description={description}
          loading={working?.to === space.id}
          disabled={working !== null}
          onPress={() => void move(space, plan)}
        />
        {long ? (
          <ListActionRow
            label={gt`Details`}
            detail={open ? gt`Hide` : gt`Show`}
            onPress={() => setExpanded(open ? null : space.id)}
          />
        ) : null}
        {message ? (
          <View className="px-4 pb-3">
            <Notice message={message} tone="danger" />
          </View>
        ) : null}
      </>
    );
  };

  return (
    <Sheet title={gt`Move to…`} onClose={onClose} dismissDisabled={working?.phase === "moving"}>
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 16 }}>
        {working?.phase === "waiting" ? (
          <>
            <Text textRole="body" accessibilityLiveRegion="polite" className="text-foreground">
              {gt`Will move when the conversation finishes. Keep this sheet open.`}
            </Text>
            <ListSection>
              {canStop ? (
                <ListActionRow
                  icon="stop.fill"
                  label={stopping ? gt`Stopping…` : gt`Stop now`}
                  loading={stopping}
                  onPress={() => void stop()}
                />
              ) : null}
              <ListActionRow icon="xmark" label={gt`Cancel`} onPress={onClose} />
            </ListSection>
          </>
        ) : (
          <>
            <Text textRole="footnote" className="text-foreground-muted">
              {gt`The whole conversation moves with its attachments. Saved files stay in their Spaces.`}
            </Text>
            <ListSection>
              {rows.map((space) => (
                <Fragment key={space.id}>{row(space)}</Fragment>
              ))}
            </ListSection>
            {archived.length ? (
              <ListSection>
                <ListActionRow
                  icon="archivebox"
                  label={gt`Archived Spaces`}
                  detail={showArchived ? gt`Hide` : gt`Show`}
                  disabled={working !== null}
                  onPress={toggleArchived}
                />
                {showArchived
                  ? archived.map((space) => <Fragment key={space.id}>{row(space)}</Fragment>)
                  : null}
              </ListSection>
            ) : null}
          </>
        )}
      </SheetScrollView>
    </Sheet>
  );
}

/** The home names Personal in its own language, not in this app's. */
const rawName = (id: string) =>
  tet.getSnapshot().catalog?.spaces.find((space) => space.id === id)?.name ??
  (id === "personal" ? "Personal" : undefined);
