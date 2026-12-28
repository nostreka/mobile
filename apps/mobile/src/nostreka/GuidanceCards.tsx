import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from "react";
import { Text, View } from "react-native";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { nostrekaConnectSession } from "./connectSession";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { TetCard } from "./TetMessage";
import {
  canUndo,
  GUIDANCE_FORMAT,
  type ContactMemory,
  type GuidanceChange,
  type Proposal,
  type GuidanceEntry,
  type Roles,
} from "./guidance";
import {
  nostrekaTetClient as tet,
  isTetCallError,
  isTetConflict,
  takesOwnRules,
  type TetContactPage,
  type TetThreadRef,
} from "./tetClient";

export function Entry({ label, entry }: { label?: string; entry: GuidanceEntry }) {
  const colors = useLandscapeColors();
  const [file, setFile] = useState<string>();
  return (
    <View style={{ gap: 4 }}>
      {label ? <Text style={{ color: colors.muted }}>{label}</Text> : null}
      {entry.purpose ? (
        <Text selectable style={{ color: colors.text }}>
          {entry.purpose}
        </Text>
      ) : null}
      {entry.instructions ? (
        <Text selectable style={{ color: colors.text }}>
          {entry.instructions}
        </Text>
      ) : null}
      {Object.entries(entry.files ?? {}).map(([path, text]) => (
        <View key={path} style={{ alignItems: "flex-start", marginStart: -8 }}>
          <Action label={path} onPress={() => setFile(file === path ? undefined : path)} />
          {file === path ? (
            <Text selectable style={{ color: colors.text, marginStart: 8 }}>
              {text}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function GuidanceCard({ row, children }: { row: GuidanceChange | Proposal; children: ReactNode }) {
  const colors = useLandscapeColors();
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const skill = row.kind === "skill";
  const { before, name } = row;
  const proposed = !("status" in row);
  const title = proposed
    ? skill
      ? gt`Proposed skill`
      : gt`Proposed rule`
    : row.status === "saved" && row.overridesManaged
      ? skill
        ? gt`Overrode managed skill`
        : gt`Overrode managed rule`
      : row.status === "removed" && row.restoredManaged
        ? skill
          ? gt`Restored managed skill`
          : gt`Restored managed rule`
        : {
            saved: before
              ? skill
                ? gt`Updated skill`
                : gt`Updated rule`
              : skill
                ? gt`Added skill`
                : gt`Added rule`,
            removed: skill ? gt`Removed skill` : gt`Removed rule`,
            enabled: skill ? gt`Enabled skill` : gt`Enabled rule`,
            disabled: skill ? gt`Disabled skill` : gt`Disabled rule`,
          }[row.status];
  const toggle = proposed
    ? row.action === "disable" || row.action === "enable"
    : row.status === "disabled" || row.status === "enabled";
  const after = proposed
    ? row.action === "save"
      ? { ...row, files: row.files ?? before?.files }
      : undefined
    : row.after;
  function recipients(roles?: Roles) {
    if (!roles) return;
    const work = gt`Work agents`;
    if (typeof roles === "string") return { tet: "Tet", work, all: gt`Tet and work agents` }[roles];
    const modes = { always: gt`Standing rule`, skill: gt`On-demand skill` };
    return [
      roles.tet && `Tet (${modes[roles.tet]})`,
      roles.work && `${work} (${modes[roles.work]})`,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const previous = recipients(before?.forRoles);
  const next = recipients(
    after?.forRoles ?? (proposed && after ? (before?.forRoles ?? "all") : undefined),
  );
  const scope =
    previous && next && previous !== next ? `${previous} → ${next}` : (next ?? previous);
  const fold =
    !proposed &&
    !toggle &&
    [before, after].some(
      (entry) =>
        entry &&
        (Object.keys(entry.files ?? {}).length ||
          (entry.purpose?.length ?? 0) + (entry.instructions?.length ?? 0) > 240),
    );
  return (
    <TetCard>
      <Text style={{ color: colors.text, fontWeight: "600" }}>
        {title} · {name}
      </Text>
      {!toggle && scope ? (
        <Text style={{ color: colors.muted }}>
          {gt`Recipients`} · {scope}
        </Text>
      ) : null}
      {fold ? (
        <View style={{ alignItems: "flex-start", marginStart: -8 }}>
          <Action
            label={expanded ? gt`Show less` : gt`Show changes`}
            onPress={() => setExpanded(!expanded)}
          />
        </View>
      ) : null}
      {toggle ? (
        proposed ? (
          <Entry label={row.action === "disable" ? gt`Disable` : gt`Enable`} entry={before ?? {}} />
        ) : (
          <Text style={{ color: colors.muted }}>
            {row.status === "disabled" ? gt`Enabled → Disabled` : gt`Disabled → Enabled`}
          </Text>
        )
      ) : !fold || expanded ? (
        <>
          {before ? <Entry entry={before} label={gt`Before`} /> : null}
          {after ? <Entry entry={after} label={proposed ? gt`Proposed` : gt`Saved`} /> : null}
          {proposed && row.action === "remove" ? (
            <Text style={{ color: colors.text }}>{gt`Remove`}</Text>
          ) : null}
        </>
      ) : null}
      <View style={[styles.buttons, proposed ? null : { marginStart: -8 }]}>{children}</View>
    </TetCard>
  );
}

type Conversation =
  | { page: TetContactPage | null; live: boolean }
  | (TetThreadRef & {
      feed: readonly ThreadFeedEntry[];
      messageCount: number;
      running: boolean;
      driver?: string | undefined;
    });

export function useGuidanceCards(view: Conversation) {
  const gt = useGT();
  const navigation = useNavigation();
  const catalog = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().catalog);
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const authorizedHosts = useSyncExternalStore(
    nostrekaConnectSession.subscribe,
    () => nostrekaConnectSession.getSnapshot().authorizedHosts,
  );
  const tetGrant = useSyncExternalStore(
    nostrekaConnectSession.subscribe,
    () => nostrekaConnectSession.getSnapshot().tetGrant,
  );
  const [result, setResult] = useState<{ key: string; refresh: string; data: ContactMemory }>();
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, reload] = useState(0);
  const targetThreadId = catalog?.contact?.threadId;
  const work = "feed" in view;
  const threadId = work ? view.threadId : view.page?.ref?.threadId;
  const environmentId = work ? view.environmentId : view.page?.ref?.environmentId;
  const assignment = work
    ? catalog?.assignments?.find(
        ({ ref }) => ref.threadId === threadId && ref.environmentId === environmentId,
      )
    : undefined;
  const allowed =
    grant !== "none" &&
    threadId &&
    catalog &&
    (work
      ? assignment !== undefined && takesOwnRules(assignment.spaceId, catalog.spaces)
      : targetThreadId === threadId);
  const online = allowed && grant === "online" && catalog.available && (work || view.live);
  const key = allowed
    ? JSON.stringify([catalog.homeEnvironmentId, targetThreadId, environmentId, threadId, work])
    : null;
  const nonPersonalKey =
    work && key && assignment && assignment.spaceId !== "personal"
      ? JSON.stringify([key, assignment.spaceId])
      : null;
  if (refused !== null && (!online || refused !== nonPersonalKey)) setRefused(null);
  const blockedByHome = nonPersonalKey !== null && refused === nonPersonalKey;
  const data = key && result?.key === key ? result.data : undefined;
  const revision = catalog?.memoryRevisions?.personal;
  const running = work ? view.running : view.page?.running;
  const focused = useIsFocused();
  const driver = work ? view.driver : undefined;
  const host =
    work && environmentId
      ? (authorizedHosts.find((h) => h.environmentId === environmentId)?.name ??
        (tetGrant?.homeEnvironmentId === environmentId ? tetGrant.name : undefined))
      : undefined;
  const workPreview = work ? { environmentId, threadId, driver, host } : undefined;
  const count = work ? view.messageCount : view.page?.messages.length;
  const [previousRunning, setPreviousRunning] = useState(running);
  if (previousRunning !== running) {
    setPreviousRunning(running);
    if (previousRunning && !running) reload((v) => v + 1);
  }
  function request() {
    const messageIds: string[] = [];
    if (work) {
      for (const entry of view.feed) {
        if (
          entry.type === "message" &&
          entry.message.role === "user" &&
          entry.message.sourceThreadId === threadId
        )
          messageIds.push(entry.message.id);
      }
    } else {
      for (const message of view.page?.messages ?? []) {
        if (message.role === "user" && message.ref.threadId === threadId)
          messageIds.push(message.id);
      }
    }
    return { targetThreadId, messageIds, workPreview, guidanceFormat: GUIDANCE_FORMAT };
  }
  const currentRequest = useEffectEvent(request);
  const refresh = JSON.stringify([key, count, driver, host, revision, version]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh confirmed writes and proposals from the home as the conversation changes
  useEffect(() => {
    if (!online || !focused || !key || blockedByHome) return;
    const controller = new AbortController();
    const { signal } = controller;
    void tet.call<ContactMemory>("contactMemory", "personal", currentRequest(), signal, false).then(
      (data) => {
        if (!signal.aborted) setResult({ key, refresh, data });
      },
      (error: unknown) => {
        if (!signal.aborted) {
          setResult(undefined);
          if (nonPersonalKey && isTetCallError(error) && error.status === 403)
            setRefused(nonPersonalKey);
        }
      },
    );
    return () => controller.abort();
  }, [online, focused, key, refresh, blockedByHome, nonPersonalKey]);
  async function act(row: GuidanceChange | Proposal, approve = false) {
    if (!online || busy || tet.getSnapshot().grant !== "online") return;
    if ("status" in row && (!targetThreadId || !canUndo(data, row))) return;
    setBusy(true);
    const action =
      "status" in row
        ? tet.call("contactMemory", "personal", { ...request(), undoRevision: row.undoRevision })
        : tet.call("resolveGuidanceProposal", "personal", {
            proposalId: row.id,
            approve,
            workPreview,
            guidanceFormat: GUIDANCE_FORMAT,
          });
    await action.catch((error: unknown) => {
      Dialog.alert(
        isTetConflict(error) || (isTetCallError(error) && error.status === 404)
          ? gt`Entries changed. Review the current version.`
          : gt`Could not confirm the action. Try again.`,
      );
    });
    reload((v) => v + 1);
    setBusy(false);
  }
  const disabled = !online || busy || refresh !== result?.refresh;
  const cards = new Map<string, ReactNode[]>();
  function add(id: string, row: GuidanceChange) {
    const list = cards.get(id) ?? [];
    list.push(
      <GuidanceCard key={row.revision} row={row}>
        <Action
          label={gt`Undo`}
          disabled={
            disabled ||
            !targetThreadId ||
            !canUndo(data, row) ||
            (revision !== undefined && revision > row.revision)
          }
          onPress={() => void act(row)}
        />
        <Action
          label={gt`Rules & Skills`}
          onPress={() =>
            navigation.navigate(
              "TetGuidance",
              workPreview?.environmentId && workPreview.threadId
                ? {
                    workPreview: {
                      environmentId: workPreview.environmentId,
                      threadId: workPreview.threadId,
                      driver: workPreview.driver,
                      host: workPreview.host,
                    },
                  }
                : undefined,
            )
          }
        />
      </GuidanceCard>,
    );
    cards.set(id, list);
  }
  const shown = new Set<number>();
  if (allowed && !work)
    for (const message of view.page?.messages ?? [])
      if (message.guidance) {
        shown.add(message.guidance.revision);
        add(message.id, message.guidance);
      }
  for (const row of data?.writes ?? []) if (!shown.has(row.revision)) add(row.messageId, row);
  const proposals = data?.proposals
    ?.filter((row) => row.threadId === threadId)
    .map((row) => (
      <GuidanceCard key={row.id} row={row}>
        <Button
          tone="primary"
          label={gt`Save`}
          disabled={disabled}
          onPress={() => void act(row, true)}
        />
        <Button
          tone="outline"
          label={gt`Skip`}
          disabled={disabled}
          onPress={() => void act(row, false)}
        />
      </GuidanceCard>
    ));
  return { cards, proposals: proposals?.length ? proposals : null };
}
