import { msg, useGT, useMessages } from "gt-react-native";
import { useCallback, useRef, useState } from "react";
import { Text, View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import type { MessageResolver } from "../i18n/messages";
import { useLandscapeColors } from "./Landscape";
import {
  DELIVERY_ACTIONS,
  nostrekaTetClient as tet,
  type DeliveryAction,
  type DeliveryChange,
  type DeliveryGrant,
  type DeliveryPublicationChoice,
  type DeliveryState,
  type DeliveryTarget,
} from "./tetClient";
import { Action } from "./TetControls";
import { useTetRead } from "./TetPage";
import { Field, Toggle } from "./TetReminderEditor";

const ACTIONS = {
  merge: [msg("Merge reviewed changes"), msg("After a good review and passing checks.")],
  update: [msg("Update the branch"), msg("When the base branch has changed the same files.")],
  retry: [msg("Retry failed checks"), msg("Once for each version of a change.")],
  timetable: [
    msg("Start releases on schedule"),
    msg("At the hours set on that computer. Turn it off to pause new releases."),
  ],
} as const;

function nameOf(repository: string, resolve: MessageResolver) {
  const name = repository.replace(/\/\*$/, "").replace(/^github\.com\//, "");
  return repository.endsWith("/*") ? resolve(msg`${{ name }} (all)`) : name;
}

function ActionToggle({
  action,
  value,
  disabled,
  onChange,
}: {
  action: DeliveryAction;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const m = useMessages();
  const colors = useLandscapeColors();
  const [label, hint] = ACTIONS[action];
  return (
    <View>
      <Toggle label={m(label)} value={value} disabled={disabled} onChange={onChange} />
      <Text style={{ color: colors.muted, lineHeight: 20 }}>{m(hint)}</Text>
    </View>
  );
}

function Pick({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<readonly [id: string, name: string]>;
  onPick: (id: string) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const shown =
    options.find(([id]) => id === value)?.[1] ??
    gt({ context: "verb, pick an option from a menu" })`Choose`;
  const items: AppBarMenuItem[] = options.map(([id, title]) => ({
    id,
    title,
    selected: id === value,
    onPress: () => onPick(id),
  }));
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${shown}`}
      title={label}
      actions={menuActionsFromAppBarItems(items)}
      onPressAction={({ nativeEvent }) => findAppBarMenuItem(items, nativeEvent.event)?.onPress()}
    >
      <View style={{ minHeight: 44, justifyContent: "center", paddingVertical: 6, gap: 2 }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{label}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ color: colors.text, fontSize: 16, flexShrink: 1 }}>{shown}</Text>
          <SymbolView name="chevron.down" size={12} tintColor={colors.muted} />
        </View>
      </View>
    </Menu>
  );
}

/** Each choice narrows the next, and nothing is allowed before the person has seen the account. */
function NewGrant({
  spaceId,
  hosts,
  onAdd,
  onClose,
}: {
  spaceId: string;
  hosts: DeliveryState["hosts"];
  onAdd: (add: NonNullable<DeliveryChange["add"]>) => Promise<boolean>;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const [environmentId, setEnvironmentId] = useState(hosts[0]?.environmentId ?? "");
  const [picked, setPicked] = useState<string>();
  const [branch, setBranch] = useState<string>();
  const [wanted, setWanted] = useState<readonly DeliveryAction[]>(["merge"]);
  const [saving, setSaving] = useState(false);
  const list = useTetRead(
    useCallback(
      (signal: AbortSignal) => tet.deliveryRepositories(spaceId, environmentId, signal),
      [spaceId, environmentId],
    ),
  );
  const repositories = list.data?.repositories;
  const repository = picked ?? repositories?.[0];
  const found = useTetRead<DeliveryTarget | null>(
    useCallback(
      async (signal: AbortSignal) =>
        repository ? tet.deliveryTarget(spaceId, environmentId, repository, signal) : null,
      [spaceId, environmentId, repository],
    ),
  );
  const target = found.data;
  const base = branch ?? target?.base;
  const host = hosts.find((row) => row.environmentId === environmentId);
  // The computer's own tool can do more than its GitHub account, and follows releases by itself.
  const tool = target?.tool === true;
  const supported = (tool ? target.actions : host?.actions) ?? [];
  const canPublish = !tool && host?.canPublish === true;
  const actions = wanted.filter((action) => supported.includes(action));
  const add = async () => {
    if (!target || !base) return;
    setSaving(true);
    const { accountId } = target;
    const added = await onAdd({
      environmentId,
      repository: target.repository,
      base,
      accountId,
      actions,
    });
    setSaving(false);
    if (added) onClose();
    // The account may be another one by now, so the person sees it before they try again.
    else found.reload();
  };
  return (
    <View style={{ gap: 8 }}>
      {hosts.length > 1 ? (
        <Pick
          label={gt`Computer`}
          value={environmentId}
          options={hosts.map((host) => [host.environmentId, host.name] as const)}
          onPick={(id) => {
            setEnvironmentId(id);
            setPicked(undefined);
            setBranch(undefined);
          }}
        />
      ) : null}
      {list.status}
      {repositories?.length === 0 ? (
        <Text style={{ color: colors.muted }}>
          {gt`There is no GitHub repository on this computer.`}
        </Text>
      ) : null}
      {repositories && repository ? (
        <>
          <Pick
            label={gt`Repository`}
            value={repository}
            options={repositories.map((name) => [name, nameOf(name, m)] as const)}
            onPick={(name) => {
              setPicked(name);
              setBranch(undefined);
            }}
          />
          {found.status}
        </>
      ) : null}
      {target ? (
        <>
          <Pick
            label={gt`Into the branch`}
            value={base ?? ""}
            options={target.branches.map((name) => [name, name] as const)}
            onPick={setBranch}
          />
          <Text style={{ color: colors.muted, lineHeight: 20 }}>
            {tool
              ? gt`The delivery tool on this computer will act as @${{ account: target.account }}.`
              : gt`Nostreka will act as @${{ account: target.account }} on GitHub.`}
          </Text>
          {supported.map((action) => (
            <ActionToggle
              key={action}
              action={action}
              value={wanted.includes(action)}
              disabled={saving}
              onChange={(on) =>
                setWanted((before) =>
                  on ? [...before, action] : before.filter((other) => other !== action),
                )
              }
            />
          ))}
          {canPublish ? (
            <Text style={{ color: colors.muted, lineHeight: 20 }}>
              {gt`You can set up following releases next, even with everything off.`}
            </Text>
          ) : null}
        </>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginLeft: -8 }}>
        <Action
          label={gt({ context: "verb, let Nostreka act in a repository" })`Allow`}
          disabled={saving || !target || !base || (actions.length === 0 && !canPublish)}
          onPress={() => void add()}
        />
        <Action label={gt`Cancel`} disabled={saving} onPress={onClose} />
      </View>
    </View>
  );
}

/** The person points at an earlier run, and Nostreka looks for the same step and file after a merge. */
function PublicationForm({
  spaceId,
  grant,
  disabled,
  onSave,
  onClose,
}: {
  spaceId: string;
  grant: DeliveryGrant;
  disabled: boolean;
  onSave: (choice: DeliveryPublicationChoice) => Promise<boolean>;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const saved = grant.publication;
  const [runId, setRunId] = useState(saved?.runId);
  const [mark, setMark] = useState<{ job: string; step: string } | undefined>(saved);
  const [file, setFile] = useState(saved?.asset);
  const [place, setPlace] = useState(saved?.environment);
  const [starts, setStarts] = useState(saved?.inputs !== undefined);
  const [inputs, setInputs] = useState(() =>
    Object.entries(saved?.inputs ?? {}).map(([name, value], id) => ({ id, name, value })),
  );
  const nextInput = useRef(inputs.length);
  const examples = useTetRead(
    useCallback(
      (signal: AbortSignal) => tet.deliveryExamples(spaceId, grant.id, signal),
      [spaceId, grant.id],
    ),
    true,
  );
  const { runs = [], environments = [] } = examples.data ?? {};
  const run =
    runs.find((row) => row.runId === runId) ??
    runs.find((row) => row.workflowId === saved?.workflowId) ??
    runs[0];
  // A choice holds only while the chosen run has it too.
  const stepIndex =
    run?.steps.findIndex((row) => row.job === mark?.job && row.step === mark.step) ?? -1;
  const step = run?.steps[stepIndex];
  const files = step?.assets ?? run?.assets ?? [];
  const asset = files.find((name) => name === file);
  const environmentIndex = environments.findIndex((name) => name === place);
  const environment = environments[environmentIndex];
  const filled = inputs
    .map(({ name, value }) => [name.trim(), value] as const)
    .filter(([name, value]) => name || value);
  const named =
    filled.every(([name]) => name) && new Set(filled.map(([name]) => name)).size === filled.length;
  const save = async () => {
    if (!run || !step || !asset) return;
    const done = await onSave({
      runId: run.runId,
      job: step.job,
      step: step.step,
      asset,
      ...(environment !== undefined ? { environment } : {}),
      ...(starts ? { inputs: Object.fromEntries(filled) } : {}),
    });
    if (done) onClose();
  };
  const edit = (id: number, change: { name?: string; value?: string }) =>
    setInputs((before) => before.map((row) => (row.id === id ? { ...row, ...change } : row)));
  return (
    <View style={{ gap: 8 }}>
      {examples.status}
      {examples.data && !run ? (
        <Text style={{ color: colors.muted, lineHeight: 20 }}>
          {gt`There is no earlier release run to choose from.`}
        </Text>
      ) : null}
      {run ? (
        <>
          <Pick
            label={gt`Earlier run`}
            value={String(run.runId)}
            options={runs.map(
              (row) => [String(row.runId), `${row.name} · ${row.sha.slice(0, 7)}`] as const,
            )}
            onPick={(id) => setRunId(Number(id))}
          />
          <Pick
            label={gt`Step that publishes`}
            value={String(stepIndex)}
            options={run.steps.map(
              (row, index) => [String(index), `${row.job} · ${row.step}`] as const,
            )}
            onPick={(index) => setMark(run.steps[Number(index)])}
          />
          <Pick
            label={gt`Published file`}
            value={asset ?? ""}
            options={files.map((name) => [name, name] as const)}
            onPick={setFile}
          />
          {environments.length > 0 ? (
            <Pick
              label={gt`Deployment to check too`}
              value={String(environmentIndex)}
              options={[
                ["-1", gt({ context: "no deployment environment" })`None`] as const,
                ...environments.map((name, index) => [String(index), name] as const),
              ]}
              onPick={(index) => setPlace(environments[Number(index)])}
            />
          ) : null}
          <View>
            <Toggle
              label={gt`Start this workflow after a merge`}
              value={starts}
              disabled={disabled}
              onChange={setStarts}
            />
            <Text style={{ color: colors.muted, lineHeight: 20 }}>
              {starts
                ? gt`Runs on the branch ${{ branch: grant.base }}. Inputs are visible on GitHub, so don’t enter secrets.`
                : gt`Leave this off if GitHub already starts it.`}
            </Text>
          </View>
          {starts ? (
            <>
              {inputs.map((row) => (
                <View key={row.id} style={{ gap: 6 }}>
                  <Field
                    label={gt`Input name`}
                    value={row.name}
                    editable={!disabled}
                    autoCapitalize="none"
                    autoCorrect={false}
                    onChangeText={(name) => edit(row.id, { name })}
                  />
                  <Field
                    label={gt`Input value`}
                    value={row.value}
                    editable={!disabled}
                    autoCapitalize="none"
                    autoCorrect={false}
                    onChangeText={(value) => edit(row.id, { value })}
                  />
                  <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
                    <Action
                      label={gt`Remove input`}
                      accessibilityLabel={
                        row.name ? gt`Remove ${{ name: row.name }}` : gt`Remove input`
                      }
                      disabled={disabled}
                      onPress={() =>
                        setInputs((before) => before.filter((other) => other.id !== row.id))
                      }
                    />
                  </View>
                </View>
              ))}
              {!named ? (
                <Text style={{ color: colors.muted, lineHeight: 20 }}>
                  {gt`Give each input its own name.`}
                </Text>
              ) : null}
              <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
                <Action
                  label={gt`Add an input`}
                  disabled={disabled}
                  onPress={() => {
                    const id = nextInput.current++;
                    setInputs((before) => [...before, { id, name: "", value: "" }]);
                  }}
                />
              </View>
            </>
          ) : null}
        </>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginLeft: -8 }}>
        <Action
          label={gt`Save`}
          disabled={disabled || !grant.ready || !step || !asset || (starts && !named)}
          onPress={() => void save()}
        />
        <Action label={gt`Cancel`} disabled={disabled} onPress={onClose} />
      </View>
    </View>
  );
}

function Publication({
  spaceId,
  grant,
  disabled,
  send,
}: {
  spaceId: string;
  grant: DeliveryGrant;
  disabled: boolean;
  send: (change: DeliveryChange) => Promise<boolean>;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const [editing, setEditing] = useState(false);
  const { publication } = grant;
  const supported = grant.canPublish === true;
  if (!supported && !publication && !editing) return null;
  const name = nameOf(grant.repository, m);
  const inputs = Object.entries(publication?.inputs ?? {});
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.text, fontSize: 16 }}>{gt`Release after a merge`}</Text>
      {editing ? (
        <PublicationForm
          spaceId={spaceId}
          grant={grant}
          disabled={disabled}
          onSave={(choice) => send({ publication: { id: grant.id, ...choice } })}
          onClose={() => setEditing(false)}
        />
      ) : (
        <>
          {publication ? (
            <>
              <Text style={{ color: colors.muted, lineHeight: 20 }}>
                {[
                  publication.name,
                  `${publication.job} · ${publication.step}`,
                  publication.asset,
                  ...(publication.environment !== undefined ? [publication.environment] : []),
                ].join("\n")}
              </Text>
              {publication.inputs ? (
                <Text style={{ color: colors.muted, lineHeight: 20 }}>
                  {[
                    gt`Nostreka starts it on the branch ${{ branch: grant.base }}.`,
                    ...inputs.map(([key, value]) => `${key}: ${value}`),
                  ].join("\n")}
                </Text>
              ) : null}
            </>
          ) : (
            <Text style={{ color: colors.muted, lineHeight: 20 }}>
              {gt`Nostreka can check that the release went out. Show it an earlier run.`}
            </Text>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginLeft: -8 }}>
            {supported ? (
              <Action
                label={publication ? gt`Change release setup` : gt`Set up release`}
                accessibilityLabel={
                  publication
                    ? gt`Change release setup for ${{ name }}`
                    : gt`Set up release for ${{ name }}`
                }
                disabled={disabled || !grant.ready}
                onPress={() => setEditing(true)}
              />
            ) : null}
            {publication ? (
              <Action
                label={gt`Remove release setup`}
                accessibilityLabel={gt`Remove release setup for ${{ name }}`}
                disabled={disabled}
                onPress={() => void send({ publication: { id: grant.id, remove: true } })}
              />
            ) : null}
          </View>
        </>
      )}
    </View>
  );
}

/** The repositories where Nostreka may act on pull requests, and what exactly it may do in each. */
export function DeliveryGrants({ spaceId }: { spaceId: string }) {
  const gt = useGT();
  const m = useMessages();
  const colors = useLandscapeColors();
  const { data, reload } = useTetRead(
    useCallback((signal: AbortSignal) => tet.delivery(spaceId, {}, signal), [spaceId]),
    true,
  );
  const [saved, setSaved] = useState<{ over: DeliveryState | undefined; state: DeliveryState }>();
  const [pending, setPending] = useState<DeliveryChange>();
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const busy = useRef(false);
  // An answer to a change is newer than the read before it. The next read replaces it.
  const state = saved && saved.over === data ? saved.state : data;
  // A home from before this setting refuses the request, and everything stays manual.
  if (!state || (state.grants.length === 0 && state.hosts.length === 0)) return null;
  const send = async (change: DeliveryChange) => {
    if (busy.current) return false;
    busy.current = true;
    setPending(change);
    setFailed(false);
    let done = true;
    try {
      setSaved({ over: data, state: await tet.delivery(spaceId, change) });
    } catch {
      // The home may have taken a change whose answer got lost.
      done = false;
      setFailed(true);
      reload();
    }
    busy.current = false;
    setPending(undefined);
    return done;
  };
  const isOn = (grant: DeliveryGrant, action: DeliveryAction) =>
    pending?.change?.id === grant.id && pending.change.action === action
      ? pending.change.on
      : grant.actions.includes(action);
  return (
    <View
      style={{ gap: 12, marginTop: 8, paddingTop: 12, borderTopWidth: 1, borderColor: colors.line }}
    >
      <View style={{ gap: 2 }}>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "500" }}>
          {gt`Act on pull requests for me`}
        </Text>
        <Text style={{ color: colors.muted, lineHeight: 20 }}>
          {gt`Only in these repositories, and only on pull requests handed over after you allow it.`}
        </Text>
      </View>
      {state.grants.map((grant) => (
        <View key={grant.id} style={{ gap: 6 }}>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
            {nameOf(grant.repository, m)}
          </Text>
          <Text style={{ color: colors.muted }}>
            {`${grant.base} · ${grant.host} · @${grant.account}`}
          </Text>
          {/* A consent stays in reach to take back, also when its computer can no longer do it. */}
          {DELIVERY_ACTIONS.filter(
            (action) => grant.supported.includes(action) || grant.actions.includes(action),
          ).map((action) => (
            <ActionToggle
              key={action}
              action={action}
              value={isOn(grant, action)}
              disabled={pending !== undefined || (!grant.actions.includes(action) && !grant.ready)}
              onChange={(on) => void send({ change: { id: grant.id, action, on } })}
            />
          ))}
          <Publication
            spaceId={spaceId}
            grant={grant}
            disabled={pending !== undefined}
            send={send}
          />
          {!grant.ready ? (
            <Text style={{ color: colors.muted, lineHeight: 20 }}>
              {gt`${{ computer: grant.host }} is offline, so nothing happens until it is back.`}
            </Text>
          ) : grant.supported.length === 0 && grant.canPublish !== true ? (
            <Text style={{ color: colors.muted, lineHeight: 20 }}>
              {gt`Update Nostreka AI on ${{ computer: grant.host }}. Until then this stays with you.`}
            </Text>
          ) : null}
          <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
            <Action
              label={gt`Remove`}
              accessibilityLabel={gt`Remove ${{ name: nameOf(grant.repository, m) }}`}
              disabled={pending !== undefined}
              onPress={() => void send({ remove: grant.id })}
            />
          </View>
        </View>
      ))}
      {adding ? (
        <NewGrant
          spaceId={spaceId}
          hosts={state.hosts}
          onAdd={(add) => send({ add })}
          onClose={() => setAdding(false)}
        />
      ) : state.hosts.length > 0 ? (
        <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
          <Action label={gt`Add a repository`} onPress={() => setAdding(true)} />
        </View>
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger, lineHeight: 20 }}>
          {gt`Couldn’t confirm the change. This is how it is now.`}
        </Text>
      ) : null}
    </View>
  );
}
