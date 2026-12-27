import { msg, useGT, useMessages } from "gt-react-native";
import { useCallback, useRef, useState } from "react";
import { Text, View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { useLandscapeColors } from "./Landscape";
import {
  DELIVERY_ACTIONS,
  nostrekaTetClient as tet,
  type DeliveryAction,
  type DeliveryChange,
  type DeliveryGrant,
  type DeliveryState,
  type DeliveryTarget,
} from "./tetClient";
import { Action } from "./TetControls";
import { useTetRead } from "./TetPage";
import { Toggle } from "./TetReminderEditor";

const ACTIONS = {
  merge: [msg("Merge reviewed changes"), msg("After a good review and passing checks.")],
  update: [msg("Update the branch"), msg("When the base branch has changed the same files.")],
  retry: [msg("Retry failed checks"), msg("Once for each version of a change.")],
  release: [msg("Start releases"), msg("With the release workflow of this repository.")],
} as const;

const nameOf = (repository: string) => repository.replace(/^github\.com\//, "");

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
  const colors = useLandscapeColors();
  const shown = options.find(([id]) => id === value)?.[1] ?? "";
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
  const supported = hosts.find((host) => host.environmentId === environmentId)?.actions ?? [];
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
            options={repositories.map((name) => [name, nameOf(name)] as const)}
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
            {gt`Nostreka will act as @${{ account: target.account }} on GitHub.`}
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
        </>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginLeft: -8 }}>
        <Action
          label={gt({ context: "verb, let Nostreka act in a repository" })`Allow`}
          disabled={saving || !target || !base || actions.length === 0}
          onPress={() => void add()}
        />
        <Action label={gt`Cancel`} disabled={saving} onPress={onClose} />
      </View>
    </View>
  );
}

/** The repositories where Nostreka may act on pull requests, and what exactly it may do in each. */
export function DeliveryGrants({ spaceId }: { spaceId: string }) {
  const gt = useGT();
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
            {nameOf(grant.repository)}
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
          {!grant.ready ? (
            <Text style={{ color: colors.muted, lineHeight: 20 }}>
              {gt`${{ computer: grant.host }} is offline, so nothing happens until it is back.`}
            </Text>
          ) : grant.supported.length === 0 ? (
            <Text style={{ color: colors.muted, lineHeight: 20 }}>
              {gt`Update Nostreka AI on ${{ computer: grant.host }}. Until then this stays with you.`}
            </Text>
          ) : null}
          <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
            <Action
              label={gt`Remove`}
              accessibilityLabel={gt`Remove ${{ name: nameOf(grant.repository) }}`}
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
