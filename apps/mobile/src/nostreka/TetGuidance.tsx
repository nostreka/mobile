import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Text, TextInput, View } from "react-native";
import { useRelativeTime } from "../components/RelativeTime";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { Entry } from "./GuidanceCards";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { Heading, Row, TetFrame, TetPage, useTetRead } from "./TetPage";
import { Toggle } from "./TetReminderEditor";
import {
  audienceOf,
  GUIDANCE_FORMAT,
  previewEntries,
  shortDigest,
  type GuidanceRow,
  type GuidanceSnapshot,
  type GuidanceWhy,
  type GuidanceWorkContext,
  type ManagedStatus,
  type RoleMode,
  type Roles,
} from "./guidance";
import { isTetCallError, isTetConflict, nostrekaTetClient as tet } from "./tetClient";

type GuidanceParams = {
  workPreview?: GuidanceWorkContext | undefined;
};

type EntryParams = {
  kind: "instruction" | "skill";
  name: string;
};

function useGuidanceLabels() {
  const gt = useGT();
  return {
    recipients(roles?: Roles, compact = false): string | undefined {
      if (!roles) return undefined;
      const audiences = {
        tet: "Tet",
        work: gt`Work agents`,
        all: gt`Tet and work agents`,
      };
      if (compact || typeof roles === "string") return audiences[audienceOf(roles)];
      const modes = { always: gt`Standing rule`, skill: gt`On-demand skill` };
      return [
        roles.tet && `Tet (${modes[roles.tet]})`,
        roles.work && `${audiences.work} (${modes[roles.work]})`,
      ]
        .filter(Boolean)
        .join(" · ");
    },
    sourceLabel(row: GuidanceRow, detail = false): string | undefined {
      if (row.sourceKind === "bundled") {
        return row.managedDisabled ? gt`Built-in · managed version disabled` : gt`Built-in`;
      }
      if (row.sourceKind === "managed") {
        return detail ? gt`Managed · read-only` : gt`Managed`;
      }
      if (row.sourceKind === "repo") return gt`Git repo · read-only`;
      if (row.managedDetached) return gt`Personal version · detached`;
      if (row.hidesNewerManaged) return gt`Personal version · newer managed version`;
      if (row.overridesBundled || row.overridesManaged || row.overridesRepo) {
        return gt`Personal version`;
      }
      return undefined;
    },
    managedStateText(m: ManagedStatus): string {
      if (m.state === "accepted") return gt`Up to date`;
      if (m.state === "withdrawn") return gt`The supplier withdrew all entries.`;
      if (m.state === "rejected") {
        if (!m.entryCount) return gt`Couldn’t load the source. No managed entries apply.`;
        return m.enabled
          ? gt`Couldn’t update. The last good version still applies.`
          : gt`Couldn’t update. The source is off.`;
      }
      return gt`The source is disconnected. Its last version is kept.`;
    },
    managedErrorText(code: string): string {
      const map: Record<string, string> = {
        missing_root: gt`The source folder is missing.`,
        invalid_root: gt`The delivered package is incomplete.`,
        incomplete_tree: gt`The delivered package is incomplete.`,
        unsafe_owner: gt`The source files have unsafe ownership or permissions.`,
        unsafe_permissions: gt`The source files have unsafe ownership or permissions.`,
        invalid_entry: gt`The package contains an invalid entry.`,
        duplicate_key: gt`The package contains the same entry twice.`,
        unsafe_file_type: gt`The package contains a file type that isn’t allowed.`,
        limit_exceeded: gt`The package is too large.`,
        budget_exceeded: gt`Together with your other entries, this version is too long. Shorten or disable some of them.`,
        concurrent_swap: gt`The source changed during the check.`,
        io_error: gt`Couldn’t read the source.`,
      };
      return `${map[code] ?? gt`Couldn’t read the source.`} ${gt`Tet tries again every minute.`}`;
    },
    removal(row: GuidanceRow) {
      const layer =
        row.underneathSourceKind ??
        (row.overridesRepo
          ? "repo"
          : row.overridesManaged
            ? "managed"
            : row.overridesBundled
              ? "bundled"
              : null);
      if (layer === "repo") {
        return {
          action: gt`Restore repository version`,
          question: gt`Remove your version and restore the repository version?`,
          status: gt`Repository version restored.`,
        };
      }
      if (layer === "managed") {
        return {
          action: gt`Restore managed version`,
          question: gt`Remove your version and restore the managed version? It will apply from your next message.`,
          status: gt`Managed version restored.`,
        };
      }
      if (layer === "bundled") {
        return {
          action: gt`Restore default`,
          question: gt`Remove your version and restore the default?`,
          status: gt`Default restored.`,
        };
      }
      return {
        action: gt`Remove`,
        question: gt`Remove this entry?`,
        status: gt`Removed`,
      };
    },
  };
}

function LastSuccessLine({ timestamp }: { timestamp: string }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const rel = useRelativeTime(timestamp);
  return <Text style={{ color: colors.muted }}>{gt`Last successful check: ${rel}`}</Text>;
}

function ManagedSourceCard({
  managed,
  hostName,
  disabled,
  onToggle,
}: {
  managed: ManagedStatus;
  hostName?: string | undefined;
  disabled: boolean;
  onToggle: (next: boolean) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const labels = useGuidanceLabels();
  const supplier = hostName
    ? gt`Supplied by the installation on ${hostName}`
    : gt`Supplied by the installation of Tet’s home`;
  const ver = shortDigest(managed.acceptedDigest);
  const stateParts = [labels.managedStateText(managed)];
  if (managed.state === "accepted" || managed.entryCount > 0) {
    stateParts.push(gt`Entries: ${managed.entryCount}`);
  }
  return (
    <View style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}>
      <Text style={{ color: colors.text, fontWeight: "600", fontSize: 16 }}>
        {gt`Managed source`}
      </Text>
      <Text style={{ color: colors.muted }}>{supplier}</Text>
      <Toggle
        label={gt`Use managed rules & skills`}
        value={managed.enabled}
        disabled={disabled}
        onChange={onToggle}
      />
      <Text style={{ color: colors.muted }}>
        {managed.enabled
          ? gt`If you turn this off, built-in versions apply where they exist. Other managed entries stop applying. Your personal versions stay.`
          : gt`Managed entries don’t apply. Updates still arrive, so the source will be current when you turn it on.`}
      </Text>
      <Text style={{ color: colors.muted }}>{stateParts.join(" · ")}</Text>
      {managed.lastSuccessAt ? (
        <LastSuccessLine timestamp={managed.lastSuccessAt} />
      ) : (
        <Text style={{ color: colors.muted }}>{gt`No successful check yet`}</Text>
      )}
      {ver ? (
        <Text style={{ color: colors.muted }}>
          {gt`Version ${ver} · revision ${managed.revision}`}
        </Text>
      ) : null}
      {managed.errorCode ? (
        <View style={{ gap: 2 }}>
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {labels.managedErrorText(managed.errorCode)}
          </Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{managed.errorCode}</Text>
        </View>
      ) : null}
    </View>
  );
}

function WhyBlock({ why }: { why: GuidanceWhy }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [open, setOpen] = useState(false);
  const source =
    why.sourceKind === "repo"
      ? gt`Git repo`
      : why.sourceKind === "managed"
        ? gt`Managed source`
        : why.sourceKind === "bundled"
          ? gt`Built-in`
          : gt`Personal`;
  const role = why.role === "tet" ? "Tet" : gt`Work agent`;
  const mode =
    why.deliveryMode === "always"
      ? gt`Standing rule`
      : why.deliveryMode === "skill"
        ? gt`On-demand skill`
        : undefined;
  const hostDisplay =
    why.sourceKind === "managed" || why.matchedHostName ? why.matchedHostName : why.matchedHost;
  const lower = why.shadowed ?? [];
  return (
    <View style={{ gap: 4 }}>
      <View style={{ alignItems: "flex-start", marginStart: -8 }}>
        <Action label={gt`Why here?`} onPress={() => setOpen(!open)} />
      </View>
      {open ? (
        <View style={{ gap: 4, paddingStart: 8 }}>
          <Text style={{ color: colors.muted }}>
            {[source, role, mode, why.invocation === "explicit" && gt`Manual only`]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {why.sourceKind === "repo" && (why.repoUrl || why.sourceHostName) ? (
            <Text style={{ color: colors.muted }}>{why.repoUrl ?? why.sourceHostName}</Text>
          ) : null}
          {hostDisplay ? (
            <Text style={{ color: colors.muted }}>{gt`Computer · ${hostDisplay}`}</Text>
          ) : null}
          {why.matchedHarness ? (
            <Text style={{ color: colors.muted }}>{gt`Agent · ${why.matchedHarness}`}</Text>
          ) : null}
          {why.overridesBundled || lower.some((r) => r.sourceKind === "bundled") ? (
            <Text style={{ color: colors.muted }}>{gt`Overrides built-in`}</Text>
          ) : null}
          {why.overridesManaged || lower.some((r) => r.sourceKind === "managed") ? (
            <Text style={{ color: colors.muted }}>
              {why.sourceKind === "repo"
                ? gt`Takes precedence over the managed version`
                : gt`Overrides the managed version`}
            </Text>
          ) : null}
          {lower
            .filter((r) => r.sourceKind === "repo")
            .map((r) => (
              <Text
                key={`${r.source}:${r.sourceId ?? ""}:${r.repoUrl ?? ""}`}
                style={{ color: colors.muted }}
              >
                {why.repoCollision
                  ? gt`Takes precedence over ${r.repoUrl ?? r.sourceId ?? r.source}`
                  : gt`Overrides the version from ${r.repoUrl ?? r.sourceId ?? r.source}`}
              </Text>
            ))}
        </View>
      ) : null}
    </View>
  );
}

function useGuidanceRead(workPreview?: GuidanceWorkContext) {
  const revision = useSyncExternalStore(
    tet.subscribe,
    () => tet.getSnapshot().catalog?.memoryRevisions?.personal ?? 0,
  );
  const load = useCallback(
    (signal: AbortSignal) =>
      tet.call<GuidanceSnapshot>(
        "getGuidance",
        "personal",
        {
          guidanceFormat: GUIDANCE_FORMAT,
          ...(workPreview ? { context: workPreview } : {}),
        },
        signal,
      ),
    [workPreview],
  );
  return useTetRead(load, true, String(revision));
}

function AccessDeniedNotice({ error }: { error: unknown }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  if (!isTetCallError(error) || error.status !== 403) return null;
  return (
    <Text style={{ color: colors.muted }}>
      {gt`This phone can’t edit Rules & Skills. Update Nostreka on the computer with Tet’s home, or check this phone’s access.`}
    </Text>
  );
}

async function callGuidanceMutation(
  method: "editGuidance" | "undoGuidance",
  params: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  try {
    await tet.call<GuidanceSnapshot>(method, "personal", params);
    return { ok: true };
  } catch (error: unknown) {
    return { ok: false, error };
  }
}

async function fetchLatestGuidance(): Promise<GuidanceSnapshot | null> {
  try {
    return await tet.call<GuidanceSnapshot>("getGuidance", "personal", {
      guidanceFormat: GUIDANCE_FORMAT,
    });
  } catch {
    return null;
  }
}

export function TetGuidanceScreen({ route }: StaticScreenProps<GuidanceParams | undefined>) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const labels = useGuidanceLabels();
  const navigation = useNavigation();
  const workPreview = route.params?.workPreview;
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const { data, error, status, reload } = useGuidanceRead(workPreview);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const offline = grant !== "online";
  const is403 = isTetCallError(error) && error.status === 403;

  async function toggleManagedSource(nextEnabled: boolean) {
    if (!data || busy || offline) return;
    setBusy(true);
    setNotice(undefined);
    const result = await callGuidanceMutation("editGuidance", {
      action: nextEnabled ? "enable" : "disable",
      targetLayer: "managedSource",
      baseRevision: data.revision,
      guidanceFormat: GUIDANCE_FORMAT,
    });
    if (result.ok) {
      setNotice(nextEnabled ? gt`Managed source turned on.` : gt`Managed source turned off.`);
    } else {
      Dialog.alert(
        isTetConflict(result.error)
          ? gt`Entries changed. Review the current version.`
          : gt`Could not confirm the action. Try again.`,
      );
    }
    reload();
    setBusy(false);
  }

  async function undoLast() {
    if (!data?.lastChange || busy || offline) return;
    setBusy(true);
    setNotice(undefined);
    const result = await callGuidanceMutation("undoGuidance", {
      expectedRevision: data.lastChange.revision,
      guidanceFormat: GUIDANCE_FORMAT,
    });
    if (result.ok) {
      setNotice(gt`Change undone.`);
    } else {
      Dialog.alert(
        isTetConflict(result.error)
          ? gt`Entries changed. Review the current version.`
          : gt`Could not confirm the action. Try again.`,
      );
    }
    reload();
    setBusy(false);
  }

  const rules = data?.entries.filter((row) => row.kind === "instruction") ?? [];
  const skills = data?.entries.filter((row) => row.kind === "skill") ?? [];
  const last = data?.lastChange;
  const canUndoLast = Boolean(last && data && last.revision === data.revision && !offline && !busy);
  const lastLabel = last?.targetLayer === "managedSource" ? gt`Managed source` : (last?.name ?? "");

  return (
    <TetPage title={gt`Rules & Skills`}>
      {is403 ? <AccessDeniedNotice error={error} /> : status}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>
          {notice}
        </Text>
      ) : null}
      {last ? (
        <View style={[styles.actions, { gap: 8 }]}>
          <Text style={{ color: colors.muted, flex: 1 }}>{gt`Last change · ${lastLabel}`}</Text>
          <Action label={gt`Undo`} disabled={!canUndoLast} onPress={() => void undoLast()} />
        </View>
      ) : null}
      {data?.managed ? (
        <ManagedSourceCard
          managed={data.managed}
          hostName={data.hostName}
          disabled={busy || offline}
          onToggle={(next) => void toggleManagedSource(next)}
        />
      ) : null}
      {data ? (
        <>
          <Row
            title={gt`What applies here?`}
            subtitle={workPreview ? gt`Work agents` : gt`Tet and work agents`}
            onPress={() => navigation.navigate("TetGuidanceApplies", { workPreview })}
          />
          <Heading>{gt`Rules`}</Heading>
          {rules.length === 0 ? (
            <Text style={{ color: colors.muted }}>{gt`No entries yet.`}</Text>
          ) : (
            rules.map((row) => {
              const lead =
                row.managedDetached && !row.managedVersion
                  ? gt`Not applied`
                  : !row.enabled
                    ? gt`Disabled`
                    : undefined;
              const subtitle = [
                lead,
                labels.recipients(row.forRoles, true),
                labels.sourceLabel(row),
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <Row
                  key={`${row.kind}:${row.name}`}
                  title={row.name}
                  subtitle={subtitle}
                  onPress={() =>
                    navigation.navigate("TetGuidanceEntry", { kind: row.kind, name: row.name })
                  }
                />
              );
            })
          )}
          <Heading>{gt`Skills`}</Heading>
          {skills.length === 0 ? (
            <Text style={{ color: colors.muted }}>{gt`No entries yet.`}</Text>
          ) : (
            skills.map((row) => {
              const lead =
                row.managedDetached && !row.managedVersion
                  ? gt`Not applied`
                  : !row.enabled
                    ? gt`Disabled`
                    : undefined;
              const subtitle = [
                lead,
                labels.recipients(row.forRoles, true),
                labels.sourceLabel(row),
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <Row
                  key={`${row.kind}:${row.name}`}
                  title={row.name}
                  subtitle={subtitle}
                  onPress={() =>
                    navigation.navigate("TetGuidanceEntry", { kind: row.kind, name: row.name })
                  }
                />
              );
            })
          )}
        </>
      ) : null}
    </TetPage>
  );
}

export function TetGuidanceAppliesScreen({ route }: StaticScreenProps<GuidanceParams | undefined>) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const workPreview = route.params?.workPreview;
  const { data, error, status } = useGuidanceRead(workPreview);
  const [role, setRole] = useState<"tet" | "work">(workPreview ? "work" : "tet");
  const is403 = isTetCallError(error) && error.status === 403;
  const rows = data ? previewEntries(data, workPreview ? false : role === "tet") : [];

  return (
    <TetPage title={gt`What applies here?`}>
      {is403 ? <AccessDeniedNotice error={error} /> : status}
      <Text style={{ color: colors.muted }}>
        {gt`Changes apply from your next message. Work already in progress won’t change.`}
      </Text>
      {!workPreview && data ? (
        <SegmentedControl
          options={[
            { value: "tet", label: gt`Tet` },
            { value: "work", label: gt`Work agents` },
          ]}
          selected={role}
          onSelect={setRole}
        />
      ) : null}
      {!workPreview && role === "work" && data?.hostName ? (
        <Text style={{ color: colors.muted }}>{gt`On ${data.hostName}`}</Text>
      ) : null}
      {data && rows.length === 0 ? (
        <Text style={{ color: colors.muted }}>{gt`No active entries.`}</Text>
      ) : (
        rows.map((row) => (
          <View
            key={`${row.name}:${row.why?.deliveryMode ?? ""}`}
            style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}
          >
            <Text style={{ color: colors.text, fontWeight: "600", fontSize: 16 }}>{row.name}</Text>
            <Entry entry={row} />
            {row.why ? <WhyBlock why={row.why} /> : null}
          </View>
        ))
      )}
    </TetPage>
  );
}

export function TetGuidanceEntryScreen({ route }: StaticScreenProps<EntryParams>) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const labels = useGuidanceLabels();
  const navigation = useNavigation();
  const { kind, name } = route.params;
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const { data, error, status, reload } = useGuidanceRead();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [showUpstream, setShowUpstream] = useState(false);
  const offline = grant !== "online";
  const is403 = isTetCallError(error) && error.status === 403;
  const row = data?.entries.find((e) => e.kind === kind && e.name === name);

  async function runEdit(
    payload: Record<string, unknown>,
    successMessage: string,
    goBackAfter = false,
  ) {
    if (!data || busy || offline) return;
    setBusy(true);
    setNotice(undefined);
    const result = await callGuidanceMutation("editGuidance", {
      ...payload,
      baseRevision: data.revision,
      guidanceFormat: GUIDANCE_FORMAT,
    });
    if (result.ok) {
      if (goBackAfter) {
        navigation.goBack();
        return;
      }
      setNotice(successMessage);
    } else {
      Dialog.alert(
        isTetConflict(result.error)
          ? gt`Entries changed. Review the current version.`
          : gt`Could not confirm the action. Try again.`,
      );
    }
    reload();
    setBusy(false);
  }

  async function undoLast() {
    if (!data?.lastChange || busy || offline) return;
    setBusy(true);
    const result = await callGuidanceMutation("undoGuidance", {
      expectedRevision: data.lastChange.revision,
      guidanceFormat: GUIDANCE_FORMAT,
    });
    if (result.ok) {
      setNotice(gt`Change undone.`);
    } else {
      Dialog.alert(
        isTetConflict(result.error)
          ? gt`Entries changed. Review the current version.`
          : gt`Could not confirm the action. Try again.`,
      );
    }
    reload();
    setBusy(false);
  }

  if (data && !row) {
    return (
      <TetPage title={name}>
        <Text style={{ color: colors.muted }}>{gt`This entry is no longer here.`}</Text>
      </TetPage>
    );
  }

  const isBundled = row?.sourceKind === "bundled";
  const isManaged = row?.sourceKind === "managed";
  const isRepo = row?.sourceKind === "repo";
  const rem = row ? labels.removal(row) : null;
  const noteText = !row
    ? null
    : isManaged
      ? row.underneathSourceKind === "bundled"
        ? gt`If you disable this, the built-in version will apply.`
        : gt`If you disable this, it will stop applying.`
      : row.managedDetached
        ? row.managedVersion
          ? gt`The source now covers fewer recipients or computers. Your copy applies only there until you keep it independently.`
          : gt`The source no longer includes this entry. Your copy is kept but doesn’t apply until you keep it independently.`
        : row.hidesNewerManaged
          ? gt`The managed version changed after you saved yours. Yours still applies.`
          : row.overridesManaged
            ? gt`If you disable this, no version of this entry will apply.`
            : null;
  const canUndoHere = Boolean(
    notice && data?.lastChange && data.lastChange.revision === data.revision && !offline && !busy,
  );

  return (
    <TetPage title={name}>
      {is403 ? <AccessDeniedNotice error={error} /> : status}
      {notice ? (
        <View style={[styles.actions, { gap: 8 }]}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, flex: 1 }}>
            {notice}
          </Text>
          {canUndoHere ? <Action label={gt`Undo`} onPress={() => void undoLast()} /> : null}
        </View>
      ) : null}
      {row ? (
        <>
          <View style={{ gap: 4 }}>
            {labels.sourceLabel(row, true) ? (
              <Text style={{ color: colors.muted }}>{labels.sourceLabel(row, true)}</Text>
            ) : null}
            {row.forRoles ? (
              <Text style={{ color: colors.muted }}>
                {gt`Recipients`} · {labels.recipients(row.forRoles)}
              </Text>
            ) : null}
          </View>
          {noteText ? (
            <View style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}>
              <Text style={{ color: colors.muted }}>{noteText}</Text>
            </View>
          ) : null}
          {isRepo ? (
            <Text style={{ color: colors.muted }}>{gt`Edit this in its Git repository.`}</Text>
          ) : null}
          <Entry entry={row} />
          {row.managedVersion ? (
            <View style={{ gap: 6 }}>
              <View style={{ alignItems: "flex-start", marginStart: -8 }}>
                <Action
                  label={showUpstream ? gt`Hide managed version` : gt`Managed version`}
                  onPress={() => setShowUpstream(!showUpstream)}
                />
              </View>
              {showUpstream ? (
                <View style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}>
                  {row.managedVersion.forRoles ? (
                    <Text style={{ color: colors.muted }}>
                      {labels.recipients(row.managedVersion.forRoles)}
                    </Text>
                  ) : null}
                  <Entry entry={row.managedVersion} />
                </View>
              ) : null}
            </View>
          ) : null}
          {!isRepo ? (
            <Text style={{ color: colors.muted }}>
              {gt`Changes apply from your next message. Work already in progress won’t change.`}
            </Text>
          ) : null}
          {!isRepo ? (
            <View style={{ gap: 10 }}>
              {row.managedDetached ? (
                <>
                  <Button
                    tone="primary"
                    label={gt`Keep independently`}
                    disabled={busy || offline}
                    onPress={() =>
                      void runEdit(
                        { action: "save", kind: row.kind, name: row.name, keep: true },
                        gt`Kept as your own entry.`,
                      )
                    }
                  />
                  {rem ? (
                    <Action
                      destructive
                      disabled={busy || offline}
                      label={rem.action}
                      onPress={() => {
                        void Dialog.confirm({
                          title: rem.action,
                          message: rem.question,
                          confirmText: rem.action,
                          destructive: true,
                          onConfirm: () => {
                            void runEdit(
                              { action: "remove", kind: row.kind, name: row.name },
                              rem.status,
                              !row.managedVersion,
                            );
                          },
                        });
                      }}
                    />
                  ) : null}
                </>
              ) : (
                <>
                  <Button
                    tone="primary"
                    label={isBundled || isManaged ? gt`Override with your own` : gt`Edit`}
                    disabled={busy || offline}
                    onPress={() =>
                      navigation.navigate("TetGuidanceEdit", { kind: row.kind, name: row.name })
                    }
                  />
                  <View style={[styles.buttons, { marginStart: -8 }]}>
                    {isBundled && row.managedDisabled ? (
                      <Action
                        disabled={busy || offline}
                        label={gt`Use managed version`}
                        onPress={() =>
                          void runEdit(
                            {
                              action: "enable",
                              kind: row.kind,
                              name: row.name,
                              targetLayer: "managed",
                            },
                            gt`Managed version restored.`,
                          )
                        }
                      />
                    ) : null}
                    <Action
                      disabled={busy || offline}
                      label={row.enabled ? gt`Disable` : gt`Enable`}
                      onPress={() =>
                        void runEdit(
                          {
                            action: row.enabled ? "disable" : "enable",
                            kind: row.kind,
                            name: row.name,
                          },
                          row.enabled ? gt`Disabled` : gt`Enabled`,
                        )
                      }
                    />
                    {!isBundled && !isManaged && rem ? (
                      <Action
                        destructive
                        disabled={busy || offline}
                        label={rem.action}
                        onPress={() => {
                          void Dialog.confirm({
                            title: rem.action,
                            message: rem.question,
                            confirmText: rem.action,
                            destructive: true,
                            onConfirm: () => {
                              void runEdit(
                                { action: "remove", kind: row.kind, name: row.name },
                                rem.status,
                                !row.underneathSourceKind,
                              );
                            },
                          });
                        }}
                      />
                    ) : null}
                  </View>
                </>
              )}
            </View>
          ) : null}
        </>
      ) : null}
    </TetPage>
  );
}

export function TetGuidanceEditScreen({ route }: StaticScreenProps<EntryParams>) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { kind, name } = route.params;
  const grant = useSyncExternalStore(tet.subscribe, () => tet.getSnapshot().grant);
  const { data, error, status, reload } = useGuidanceRead();
  const row = data?.entries.find((e) => e.kind === kind && e.name === name);
  const isSkill = kind === "skill";
  const defaultMode: "always" | "skill" = isSkill ? "skill" : "always";
  const offline = grant !== "online";
  const is403 = isTetCallError(error) && error.status === 403;

  const [initialized, setInitialized] = useState(false);
  const [baseRevision, setBaseRevision] = useState(0);
  const [purpose, setPurpose] = useState("");
  const [instructions, setInstructions] = useState("");
  const [files, setFiles] = useState<Record<string, string>>({});
  const [scope, setScope] = useState<"tet" | "work" | "all">("all");
  const [tetMode, setTetMode] = useState<"always" | "skill">(defaultMode);
  const [workMode, setWorkMode] = useState<"always" | "skill">(defaultMode);
  const [showDelivery, setShowDelivery] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [conflictLatest, setConflictLatest] = useState<GuidanceSnapshot>();

  if (data && row && !initialized) {
    setInitialized(true);
    setBaseRevision(data.revision);
    setPurpose(row.purpose ?? "");
    setInstructions(row.instructions ?? "");
    setFiles({ ...row.files });
    const initial = row.forRoles ?? (isSkill ? "work" : "all");
    setScope(audienceOf(initial));
    if (typeof initial === "object") {
      setTetMode(initial.tet || defaultMode);
      setWorkMode(initial.work || defaultMode);
      setShowDelivery(true);
    } else {
      setTetMode(defaultMode);
      setWorkMode(defaultMode);
    }
  }

  function buildForRoles(): Roles {
    const initial = row?.forRoles ?? (isSkill ? "work" : "all");
    const activeRoles: ("tet" | "work")[] = scope === "all" ? ["tet", "work"] : [scope];
    const modeMap = { tet: tetMode, work: workMode };
    if (
      scope === audienceOf(initial) &&
      activeRoles.every(
        (r) =>
          modeMap[r] === ((typeof initial === "object" ? initial[r] : undefined) || defaultMode),
      )
    ) {
      return initial;
    }
    if (activeRoles.every((r) => modeMap[r] === defaultMode)) return scope;
    const out: Partial<Record<"tet" | "work", RoleMode>> = {};
    for (const r of activeRoles) out[r] = modeMap[r];
    return out;
  }

  async function save(overrideRevision?: number) {
    if (busy || offline) return;
    setBusy(true);
    setSaveError(undefined);
    const result = await callGuidanceMutation("editGuidance", {
      action: "save",
      kind,
      name,
      instructions,
      ...(isSkill ? { purpose: purpose.trim(), files } : {}),
      forRoles: buildForRoles(),
      baseRevision: overrideRevision ?? baseRevision,
      guidanceFormat: GUIDANCE_FORMAT,
    });
    if (result.ok) {
      navigation.goBack();
      return;
    }
    if (isTetConflict(result.error)) {
      const latest = await fetchLatestGuidance();
      if (latest) {
        setConflictLatest(latest);
      } else {
        setSaveError(gt`Entries changed. Review the current version.`);
        reload();
      }
    } else {
      setSaveError(
        isTetCallError(result.error)
          ? result.error.message
          : gt`Could not confirm the action. Try again.`,
      );
    }
    setBusy(false);
  }

  function handleBack() {
    if (!dirty || busy) {
      navigation.goBack();
      return;
    }
    void Dialog.confirm({
      title: gt`Discard changes?`,
      message: gt`Your unsaved edits will be lost.`,
      confirmText: gt`Discard`,
      destructive: true,
      onConfirm: () => navigation.goBack(),
    });
  }

  if (conflictLatest) {
    const latestRow = conflictLatest.entries.find((e) => e.kind === kind && e.name === name);
    const repo = latestRow?.sourceKind === "repo";
    return (
      <TetFrame title={name} onBack={() => navigation.goBack()}>
        <View style={{ padding: 16, gap: 12 }}>
          <Text style={{ color: colors.muted }}>
            {repo
              ? gt`The current version is read-only. You can’t apply this draft here.`
              : gt`Entries changed. Review the current version.`}
          </Text>
          {latestRow ? (
            <View style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}>
              <Entry label={gt`Current version`} entry={latestRow} />
            </View>
          ) : (
            <Text style={{ color: colors.muted }}>{gt`Removed`}</Text>
          )}
          <View style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}>
            <Entry
              label={gt`Your draft`}
              entry={{
                purpose,
                instructions,
                ...(isSkill ? { files } : {}),
              }}
            />
          </View>
          <View style={styles.buttons}>
            <Button tone="outline" label={gt`Discard draft`} onPress={() => navigation.goBack()} />
            {!repo ? (
              <Button
                tone="primary"
                label={latestRow ? gt`Replace with draft` : gt`Create again`}
                disabled={busy || offline}
                onPress={() => void save(conflictLatest.revision)}
              />
            ) : null}
          </View>
        </View>
      </TetFrame>
    );
  }

  const canSave =
    !busy && !offline && Boolean(instructions.trim()) && (!isSkill || Boolean(purpose.trim()));

  return (
    <TetPage title={isSkill ? gt`Skill` : gt`Rule`} onBack={handleBack}>
      {is403 ? <AccessDeniedNotice error={error} /> : status}
      {row ? (
        <>
          <Text style={{ color: colors.muted }}>{gt`Name`}</Text>
          <Text style={{ color: colors.text, fontWeight: "600", fontSize: 16 }}>{name}</Text>

          <Text style={{ color: colors.muted }}>{gt`Recipients`}</Text>
          <SegmentedControl
            options={[
              { value: "tet", label: gt`Tet` },
              { value: "work", label: gt`Work agents` },
              { value: "all", label: gt`Both` },
            ]}
            selected={scope}
            onSelect={(v) => {
              setScope(v);
              setDirty(true);
            }}
          />

          <View style={{ alignItems: "flex-start", marginStart: -8 }}>
            <Action
              label={gt`Delivery by recipient`}
              onPress={() => setShowDelivery(!showDelivery)}
            />
          </View>
          {showDelivery ? (
            <View style={{ gap: 8 }}>
              {scope === "tet" || scope === "all" ? (
                <View style={{ gap: 4 }}>
                  <Text style={{ color: colors.muted }}>{gt`Tet`}</Text>
                  <SegmentedControl
                    size="compact"
                    options={[
                      { value: "always", label: gt`Standing rule` },
                      { value: "skill", label: gt`On-demand skill` },
                    ]}
                    selected={tetMode}
                    onSelect={(v) => {
                      setTetMode(v);
                      setDirty(true);
                    }}
                  />
                </View>
              ) : null}
              {scope === "work" || scope === "all" ? (
                <View style={{ gap: 4 }}>
                  <Text style={{ color: colors.muted }}>{gt`Work agents`}</Text>
                  <SegmentedControl
                    size="compact"
                    options={[
                      { value: "always", label: gt`Standing rule` },
                      { value: "skill", label: gt`On-demand skill` },
                    ]}
                    selected={workMode}
                    onSelect={(v) => {
                      setWorkMode(v);
                      setDirty(true);
                    }}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          {isSkill ? (
            <View style={{ gap: 4 }}>
              <Text style={{ color: colors.muted }}>{gt`When to use`}</Text>
              <TextInput
                value={purpose}
                editable={!busy}
                onChangeText={(v) => {
                  setPurpose(v);
                  setDirty(true);
                }}
                style={[styles.input, { backgroundColor: colors.surface, color: colors.text }]}
              />
            </View>
          ) : null}

          <View style={{ gap: 4 }}>
            <Text style={{ color: colors.muted }}>{isSkill ? gt`Steps` : gt`Content`}</Text>
            <TextInput
              multiline
              value={instructions}
              editable={!busy}
              onChangeText={(v) => {
                setInstructions(v);
                setDirty(true);
              }}
              style={[
                styles.input,
                {
                  minHeight: 140,
                  maxHeight: 320,
                  backgroundColor: colors.surface,
                  color: colors.text,
                },
              ]}
            />
          </View>

          {isSkill && Object.keys(files).length > 0 ? (
            <View style={{ gap: 8 }}>
              {Object.entries(files).map(([path, text]) => (
                <View key={path} style={{ gap: 4 }}>
                  <Text style={{ color: colors.muted }}>{path}</Text>
                  <TextInput
                    multiline
                    value={text}
                    editable={!busy}
                    onChangeText={(v) => {
                      setFiles((prev) => ({ ...prev, [path]: v }));
                      setDirty(true);
                    }}
                    style={[
                      styles.input,
                      {
                        minHeight: 96,
                        maxHeight: 240,
                        backgroundColor: colors.surface,
                        color: colors.text,
                      },
                    ]}
                  />
                </View>
              ))}
            </View>
          ) : null}

          {row.sourceKind === "managed" ? (
            <Text style={{ color: colors.muted }}>
              {gt`Source updates won’t change your version.`}
            </Text>
          ) : null}
          <Text style={{ color: colors.muted }}>
            {gt`Changes apply from your next message. Work already in progress won’t change.`}
          </Text>
          {saveError ? (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {saveError}
            </Text>
          ) : null}
          <Button tone="primary" label={gt`Save`} disabled={!canSave} onPress={() => void save()} />
        </>
      ) : null}
    </TetPage>
  );
}
