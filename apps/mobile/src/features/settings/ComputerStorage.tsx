import { formatBytes } from "@t3tools/shared/formatBytes";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ListActionRow as Action } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import * as Dialog from "../../components/ui/Dialog";
import type {
  ComputerManagement,
  ComputerSettings,
  ManagedLimits,
  Retention,
} from "../../nostreka/computerManagement";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { ComputerSharedSettings } from "./ComputerSharedSettings";
import { removalSummary, storagePreviewRows } from "./storagePreviewRows";
import { Field, Waiting, useComputerAction, useComputerRead } from "./computerSettings";

export function ComputerStorage({ panel }: { panel: ComputerManagement }) {
  const gt = useGT();
  const query = useComputerRead(panel, async () => {
    const [settings, database, report] = await Promise.all([
      panel.request("getHostSettings"),
      panel.request("server.getDatabaseStorage"),
      panel.request("server.getStorageCleanupReport"),
    ]);
    return { settings, database, report };
  });
  const { busy, run } = useComputerAction(panel, query.reload);
  if (!query.data) return <Waiting {...query} />;
  const { settings, database, report } = query.data;
  const modes = {
    auto: gt`Automatic approval`,
    "approval-required": gt`Ask`,
    "full-access": gt`Full access`,
  };
  return (
    <>
      <SettingsSection
        title={gt`Permissions`}
        footer={gt`Existing threads keep their permissions.`}
      >
        {(["auto", "approval-required", "full-access"] as const).map((defaultRuntimeMode) => (
          <ListChoiceRow
            key={defaultRuntimeMode}
            label={modes[defaultRuntimeMode]}
            selected={defaultRuntimeMode === settings.defaultRuntimeMode}
            disabled={busy}
            description={
              defaultRuntimeMode === "full-access"
                ? gt`Agents can change files and run commands without asking.`
                : undefined
            }
            onPress={() => void run(() => panel.request("setHostSettings", { defaultRuntimeMode }))}
          />
        ))}
      </SettingsSection>
      <SettingsSection title={gt`Threads`}>
        <SettingsSwitchRow
          label={gt`Resume after a limit`}
          value={settings.autoResumeLimitedThreads}
          disabled={busy}
          onValueChange={(autoResumeLimitedThreads) =>
            void run(() => panel.request("setHostSettings", { autoResumeLimitedThreads }))
          }
        />
        <SettingsSwitchRow
          label={gt`Suggest the next message`}
          value={settings.promptSuggestionsEnabled}
          disabled={busy}
          onValueChange={(promptSuggestionsEnabled) =>
            void run(() => panel.request("setHostSettings", { promptSuggestionsEnabled }))
          }
        />
      </SettingsSection>
      <SettingsSection title={gt`Compact idle threads`}>
        {(
          [
            { id: "onReturn", label: gt`When you return` },
            { id: "beforeCacheExpires", label: gt`Before the cache expires (beta)` },
            { id: "off", label: gt`Never` },
          ] as const
        ).map(({ id, label }) => (
          <ListChoiceRow
            key={id}
            label={label}
            selected={id === settings.idleCompaction}
            disabled={busy}
            onPress={() => void run(() => panel.request("setHostSettings", { idleCompaction: id }))}
          />
        ))}
      </SettingsSection>
      <ComputerSharedSettings panel={panel} />
      {database ? (
        <SettingsSection title={gt`Database`}>
          <ListRowLayout label={gt`Size`} detail={formatBytes(database.databaseBytes)} />
          <ListRowLayout label={gt`Reclaimable`} detail={formatBytes(database.reclaimableBytes)} />
        </SettingsSection>
      ) : null}
      <Cleanup
        key={JSON.stringify(settings.storageCleanup)}
        panel={panel}
        settings={settings}
        reload={query.reload}
      />
      {settings.managedStorage && panel.supports("server.previewStorageCleanup") ? (
        <AgentStorage
          key={JSON.stringify(settings.managedStorage)}
          panel={panel}
          saved={settings.managedStorage}
          reload={query.reload}
        />
      ) : null}
      {report ? (
        <SettingsSection
          title={gt`Last cleanup`}
          footer={new Date(report.finishedAt).toLocaleString()}
        >
          <ListRowLayout label={gt`Freed`} detail={formatBytes(report.bytesFreed)} />
          <ListRowLayout label={gt`Removed`} detail={String(report.counts.removed)} />
          <ListRowLayout label={gt`Kept`} detail={String(report.counts.kept)} />
          <ListRowLayout label={gt`Failed`} detail={String(report.counts.failed)} />
          {report.entries
            .filter((e) => e.outcome === "failed")
            .map((entry) => (
              <ListRowLayout
                key={JSON.stringify([entry.kind, entry.threadId, entry.path, entry.reason])}
                label={entry.threadTitle ?? entry.path ?? entry.kind}
                description={entry.reason}
              />
            ))}
        </SettingsSection>
      ) : null}
    </>
  );
}

type Limits = NonNullable<ComputerSettings["managedStorage"]>;
type LimitField =
  | "managedBudgetGiB"
  | "setupReserveGiB"
  | Exclude<keyof Limits["managedRetention"], "discardLocalChanges">;

function cancelPreview(panel: ComputerManagement, includeManagedStorage: boolean) {
  if (panel.supports("cancelStoragePreview"))
    void panel.request("cancelStoragePreview", { includeManagedStorage }).catch(() => {});
}

function AgentStorage({
  panel,
  saved,
  reload,
}: {
  panel: ComputerManagement;
  saved: Limits;
  reload: () => void;
}) {
  const gt = useGT();
  const { busy, run } = useComputerAction(panel, reload);
  const [expanded, expand] = useState(false);
  const [draft, edit] = useState<Partial<Record<LimitField, string>>>({});
  const [discard, setDiscard] = useState<boolean>();
  const [pending, preview] = useState<ManagedLimits>();
  const result = useComputerRead(
    pending ? panel : undefined,
    async () => {
      if (!pending) return;
      const report = await panel.request("server.previewStorageCleanup", {
        storageCleanup: pending,
        includeManagedStorage: true,
      });
      if (!report.managedStorage) throw new Error("Missing storage report");
      return report;
    },
    JSON.stringify(pending),
  );
  const fields: Array<[LimitField, string]> = [
    ["managedBudgetGiB", gt`Idle worktree budget (GiB)`],
    ["setupReserveGiB", gt`Reserve per setup (GiB)`],
    ["childTempMinutes", gt`Subagent temporary files (min)`],
    ["tempHours", gt`Thread temporary files (h)`],
    ["buildHours", gt`Build outputs (h)`],
    ["dependencyHours", gt`Installed dependencies (h)`],
    ["finishedHours", gt`Worktrees of closed threads (h)`],
  ];
  const values = { ...saved, ...saved.managedRetention };
  const patch: ManagedLimits = {};
  if (values.scratchHours !== undefined)
    fields.push(["scratchHours", gt`Scratch folders of closed threads (h)`]);
  if (
    values.discardLocalChanges !== undefined &&
    discard !== undefined &&
    discard !== values.discardLocalChanges
  )
    Object.assign(patch, { managedRetention: { discardLocalChanges: discard } });
  let error = "";
  for (const [key, label] of fields) {
    const text = draft[key];
    if (text === undefined) continue;
    if (text === "" && key === "managedBudgetGiB") {
      if (saved.managedBudgetGiB !== null) Object.assign(patch, { managedBudgetGiB: null });
      continue;
    }
    if (text === "" && key === "scratchHours") {
      if (values.scratchHours !== null)
        Object.assign(patch, {
          managedRetention: { ...patch.managedRetention, scratchHours: null },
        });
      continue;
    }
    const gib = key === "managedBudgetGiB" || key === "setupReserveGiB";
    const min = gib ? 0 : 1,
      max = gib ? 1048576 : key === "childTempMinutes" ? 525600 : 8760;
    const value = Number(text);
    if (!/^\d+$/.test(text) || value < min || value > max) {
      error = label + " · " + min + "–" + max;
      break;
    }
    if (value !== values[key])
      Object.assign(
        patch,
        gib ? { [key]: value } : { managedRetention: { ...patch.managedRetention, [key]: value } },
      );
  }
  const report = pending && !result.refreshing ? result.data?.managedStorage : undefined;
  const removals = removalSummary(report?.removals);
  const measured = (bytes: number) =>
    report?.complete ? formatBytes(bytes) : bytes ? "≥ " + formatBytes(bytes) : gt`Unknown`;
  const field = ([key, label]: [LimitField, string]) => (
    <Field
      key={key}
      label={
        key === "scratchHours"
          ? label +
            "\n" +
            gt`The whole folder is permanently deleted, but messages, attachments and files of open threads stay.`
          : label
      }
      style={{ minHeight: 44 }}
      keyboardType="number-pad"
      placeholder={key === "managedBudgetGiB" || key === "scratchHours" ? gt`No limit` : undefined}
      editable={!busy}
      value={draft[key] ?? String(values[key] ?? "")}
      onChangeText={(text) => {
        edit({ ...draft, [key]: text });
        preview(undefined);
      }}
    />
  );
  return (
    <>
      <SettingsSection
        title={gt`Agent workspaces`}
        footer={
          error ||
          gt`Clear the budget to turn it off. Retention still applies. Worktrees and scratch folders of open threads never expire.`
        }
      >
        {fields.slice(0, 2).map(field)}
        <Action
          label={expanded ? gt`Show less` : gt`Retention`}
          onPress={() => expand(!expanded)}
        />
        {expanded
          ? fields
              .slice(2)
              .filter(([key]) => key !== "scratchHours")
              .map(field)
          : null}
        {expanded && values.discardLocalChanges !== undefined ? (
          <SettingsSwitchRow
            label={gt`Discard local changes at expiry`}
            subtitle={gt`Local edits, untracked and ignored files and commits on no branch are lost for good, but branches and files of open threads stay.`}
            value={discard ?? values.discardLocalChanges}
            disabled={busy}
            onValueChange={(value) => {
              setDiscard(value);
              preview(undefined);
            }}
          />
        ) : null}
        {expanded ? fields.filter(([key]) => key === "scratchHours").map(field) : null}
        <Action
          label={gt`Preview agent storage`}
          disabled={!!error || busy}
          onPress={() => {
            preview(patch);
            result.reload();
          }}
        />
        {Object.keys(patch).length ? (
          <Action
            label={gt`Save limits`}
            description={gt`Saving also starts regular cleanup using the saved rules.`}
            disabled={!!error}
            loading={busy}
            onPress={() =>
              void run(async () => {
                await panel.request("setHostSettings", { storageCleanup: patch });
                preview(undefined);
              })
            }
          />
        ) : null}
      </SettingsSection>
      {pending && !report ? (
        <>
          <Waiting {...result} />
          <Action
            label={gt`Cancel`}
            onPress={() => {
              preview(undefined);
              cancelPreview(panel, true);
            }}
          />
        </>
      ) : null}
      {report ? (
        <SettingsSection
          title={gt`Preview`}
          footer={
            report.complete ? undefined : gt`Incomplete scan. Some folders could not be measured.`
          }
        >
          <ListRowLayout label={gt`Idle worktrees`} detail={measured(report.idleLogicalBytes)} />
          <ListRowLayout label={gt`Expired builds`} detail={measured(report.expiredBuildBytes)} />
          <ListRowLayout
            label={gt`Expired dependencies`}
            detail={measured(report.expiredDependencyBytes)}
          />
          <ListRowLayout
            label={gt`Protected folders`}
            detail={
              report.complete || report.protectedCount ? String(report.protectedCount) : gt`Unknown`
            }
          />
          {report.volumes.length ? (
            report.volumes.map(({ volume, active, reservedBytes }) => (
              <ListRowLayout
                key={volume}
                label={gt`Reserved space`}
                description={gt`Volume ${{ volume }} · active setups: ${{ active }}`}
                detail={formatBytes(reservedBytes)}
              />
            ))
          ) : (
            <ListRowLayout label={gt`Reserved space`} detail={formatBytes(0)} />
          )}
        </SettingsSection>
      ) : null}
      {report?.removals ? (
        <SettingsSection title={gt`Would remove` + " · " + report.removals.length}>
          {removals.listed.map((entry) => {
            const size = entry.bytes === null ? gt`Unknown` : formatBytes(entry.bytes);
            return (
              <ListRowLayout
                key={entry.kind + entry.path}
                label={
                  entry.kind === "worktree"
                    ? gt`Worktree`
                    : entry.kind === "scratch"
                      ? gt`Scratch folder`
                      : gt`Builds and dependencies`
                }
                description={[
                  entry.path,
                  entry.threads.map((thread) => thread.title || thread.threadId).join(", "),
                  entry.inactiveSince &&
                    gt`Idle since ${{ date: new Date(entry.inactiveSince).toLocaleString() }}`,
                ]
                  .filter(Boolean)
                  .join("\n")}
                detail={
                  entry.bytes === null || entry.bytesComplete ? size : gt`at least ${{ size }}`
                }
              />
            );
          })}
          {removals.more > 0 ? (
            <ListRowLayout
              label={gt`Remaining items: ${{ count: removals.more }}`}
              description={
                removals.bytesComplete
                  ? formatBytes(removals.bytes)
                  : gt`at least ${{ size: formatBytes(removals.bytes) }}`
              }
            />
          ) : null}
        </SettingsSection>
      ) : null}
      {report?.largest.length ? (
        <SettingsSection
          title={gt`Largest measured worktrees`}
          footer={gt`Copies and links can share disk space.`}
        >
          {report.largest.map(({ threadId, logicalBytes, reclaimableBytes, reason }) => (
            <ListRowLayout
              key={threadId + ":" + logicalBytes + ":" + reason}
              label={
                result.data?.entries.find((e) => e.threadId === threadId)?.threadTitle ?? threadId
              }
              description={
                reason +
                "\n" +
                gt`Reclaimable` +
                " · " +
                (reclaimableBytes === null ? gt`Unknown` : formatBytes(reclaimableBytes))
              }
              detail={formatBytes(logicalBytes)}
            />
          ))}
        </SettingsSection>
      ) : null}
    </>
  );
}

function Cleanup({
  panel,
  settings,
  reload,
}: {
  panel: ComputerManagement;
  settings: ComputerSettings;
  reload: () => void;
}) {
  const gt = useGT();
  const { busy, run } = useComputerAction(panel, reload);
  const { storageCleanup: saved, worktreeRules } = settings;
  const [draft, edit] = useState<Partial<Record<keyof Retention, string>>>({});
  const canPreview = panel.supports("server.previewStorageCleanup");
  const [checked, check] = useState<Retention | undefined>(saved);
  const [pending, preview] = useState(false);
  const result = useComputerRead(
    canPreview && checked ? panel : undefined,
    () => panel.request("server.previewStorageCleanup", { storageCleanup: checked ?? saved }),
    JSON.stringify(checked),
  );
  const categories = storagePreviewRows(gt, result.data?.categories ?? []);
  const measured = categories.filter((category) => category.used !== undefined);
  const days = (field: keyof Retention) =>
    draft[field] === undefined ? saved[field] : draft[field] ? Number(draft[field]) : null;
  const storageCleanup = {
    worktreeAfterDays: days("worktreeAfterDays"),
    browserArtifactsAfterDays: days("browserArtifactsAfterDays"),
    logsAfterDays: days("logsAfterDays"),
  };
  const valid = Object.values(storageCleanup).every(
    (d) => d === null || (Number.isInteger(d) && d >= 1 && d <= 3650),
  );
  const changed = Object.keys(storageCleanup).some(
    (key) => storageCleanup[key as keyof Retention] !== saved[key as keyof Retention],
  );
  const clean = () =>
    void Dialog.confirm({
      title: changed ? gt`Save and clean up` : gt`Clean up now`,
      message: worktreeRules.removesUntracked
        ? gt`Untracked files may be deleted. This cannot be undone.`
        : gt`This cannot be undone.`,
      confirmText: gt`Clean up`,
      destructive: true,
      onConfirm: () =>
        void run(async () => {
          const latest = await panel.request("getHostSettings");
          if (
            JSON.stringify(latest.storageCleanup) !== JSON.stringify(saved) ||
            JSON.stringify(latest.worktreeRules) !== JSON.stringify(worktreeRules)
          ) {
            reload();
            throw new Error("Settings changed.");
          }
          await panel.request("server.runStorageCleanup", { storageCleanup });
          preview(false);
          result.reload();
          edit({});
        }),
    });
  const field = (key: keyof Retention, label: string) => (
    <Field
      label={label}
      style={{ minHeight: 44 }}
      keyboardType="number-pad"
      placeholder={gt`Never`}
      maxLength={4}
      editable={!busy}
      value={draft[key] ?? String(saved[key] ?? "")}
      onChangeText={(value) => {
        edit({ ...draft, [key]: value.replace(/\D/g, "") });
        preview(false);
      }}
    />
  );
  return (
    <>
      {measured.length > 0 ? (
        <SettingsSection title={gt`Space used`}>
          {measured.map(({ kind, label, used }) => (
            <ListRowLayout key={kind} label={label} detail={used} />
          ))}
        </SettingsSection>
      ) : canPreview && checked && !pending && !result.data ? (
        <Waiting {...result} />
      ) : null}
      <SettingsSection
        title={gt`Cleanup`}
        footer={[
          gt`Days to keep, from 1 to 3650. Leave blank to keep everything.`,
          worktreeRules.custom ? gt`Custom worktree rules also apply.` : "",
          !canPreview ? gt`Update required` : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {field("worktreeAfterDays", gt`Worktrees`)}
        {field("browserArtifactsAfterDays", gt`Browser artifacts`)}
        {field("logsAfterDays", gt`Logs`)}
        {canPreview ? (
          <Action
            label={gt`Preview`}
            disabled={!valid || busy}
            onPress={() => {
              check(storageCleanup);
              preview(true);
              if (!result.refreshing) result.reload();
            }}
          />
        ) : changed ? (
          <Action label={gt`Save and clean up`} disabled={!valid || busy} onPress={clean} />
        ) : null}
      </SettingsSection>
      {pending ? (
        result.data && !result.refreshing ? (
          <SettingsSection title={gt`Preview`}>
            {categories.map(({ kind, label, reclaimable, description }) => (
              <ListRowLayout
                key={kind}
                label={label}
                detail={reclaimable}
                description={description}
              />
            ))}
            {result.data.entries
              .filter((e) => e.outcome !== "keep")
              .map((e) => (
                <ListRowLayout
                  key={JSON.stringify([e.kind, e.threadId, e.path, e.reason])}
                  label={e.threadTitle ?? e.path ?? e.kind}
                  description={e.reason}
                  detail={e.outcome === "unknown" ? gt`Unknown` : gt`Remove`}
                />
              ))}
            <Action
              label={changed ? gt`Save and clean up` : gt`Clean up now`}
              tone="danger"
              loading={busy}
              onPress={clean}
            />
            <Action label={gt`Cancel`} disabled={busy} onPress={() => preview(false)} />
          </SettingsSection>
        ) : (
          <>
            <Waiting {...result} />
            <Action
              label={gt`Cancel`}
              onPress={() => {
                preview(false);
                check(undefined);
                cancelPreview(panel, false);
              }}
            />
          </>
        )
      ) : null}
    </>
  );
}
