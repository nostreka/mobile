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
  Retention,
} from "../../nostreka/computerManagement";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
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
  const [checked, check] = useState(saved);
  const [pending, preview] = useState(false);
  const result = useComputerRead(
    canPreview ? panel : undefined,
    () => panel.request("server.previewStorageCleanup", { storageCleanup: checked }),
    JSON.stringify(checked),
  );
  const categoryLabel = (kind: string) =>
    kind === "worktree" ? gt`Worktrees` : kind === "logs" ? gt`Logs` : gt`Browser artifacts`;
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
      {canPreview && (!pending || result.data) ? (
        <SettingsSection title={gt`Space used`}>
          {result.data ? (
            result.data.categories.map((category) => (
              <ListRowLayout
                key={category.kind}
                label={categoryLabel(category.kind)}
                detail={
                  category.bytes == null
                    ? gt`Unknown`
                    : (category.bytesComplete === false ? "≥ " : "") + formatBytes(category.bytes)
                }
              />
            ))
          ) : (
            <Waiting {...result} />
          )}
        </SettingsSection>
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
            {result.data.categories.map((category) => (
              <ListRowLayout
                key={category.kind}
                label={categoryLabel(category.kind)}
                detail={
                  (category.removable.bytesComplete ? "" : "≥ ") +
                  formatBytes(category.removable.bytes)
                }
                description={[
                  gt`Reclaimable`,
                  gt`Remove` + " " + category.counts.remove,
                  gt`Unknown` + " " + category.counts.unknown,
                ].join(" · ")}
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
          <Waiting {...result} />
        )
      ) : null}
    </>
  );
}
