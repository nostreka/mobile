import { labeledSpaceName } from "../i18n/spaceName";
import {
  StackActions,
  useFocusEffect,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { useGT, useLocale } from "gt-react-native";
import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { Menu } from "../components/ui/Menu";
import { SecretTextInput } from "../components/ui/SecretTextInput";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import {
  callIntegrations,
  editedSpaces,
  fieldsComplete,
  initialFields,
  OAUTH_REDIRECT_URI,
  signInIntegration,
  submittedFields,
  toggledSpace,
  type DisconnectedIntegration,
  type FieldValues,
  type Integration,
  type IntegrationField,
  type IntegrationList,
  type IntegrationSource,
  type RegistryServer,
  type UpdatedIntegration,
} from "./integrations";
import { KeptSignIns } from "./KeptSignIns";
import { useLandscapeColors } from "./Landscape";
import { OnePasswordRows } from "./OnePassword";
import { Action, styles } from "./TetControls";
import { TetCard } from "./TetMessage";
import { Heading, Row, TetPage, useTetRead } from "./TetPage";
import { Field, Toggle } from "./TetReminderEditor";
import { isSpace, isTetCallError, isTetConflict, nostrekaTetClient as tet } from "./tetClient";

const readIntegrations = (signal: AbortSignal) =>
  callIntegrations<IntegrationList>({ op: "list" }, signal);

/** Also follows changes made elsewhere, such as a sign-in finished on a computer. */
function useIntegrations() {
  const result = useTetRead(readIntegrations, true);
  const { reload } = result;
  useFocusEffect(
    useCallback(() => {
      let { catalog } = tet.getSnapshot();
      return tet.subscribe(() => {
        const next = tet.getSnapshot().catalog;
        if (next === catalog) return;
        catalog = next;
        if (next) reload();
      });
    }, [reload]),
  );
  return result;
}

function useIntegrationLabels() {
  const gt = useGT();
  return {
    sources: {
      builtin: gt({ context: "integration source" })`Built-in`,
      catalog: gt({ context: "integration source" })`Catalog`,
      url: gt({ context: "integration source" })`Own URL`,
      registry: gt({ context: "integration source" })`MCP Registry`,
      managed: gt({ context: "integration source, set up by the server's operator" })`Managed`,
    },
    states: {
      not_connected: gt`Not connected`,
      needs_client: gt`Client required`,
      needs_sign_in: gt`Sign in required`,
      connected: gt`Connected`,
      listed: gt`Tools available`,
      working: gt({ context: "integration state, its test passed" })`Working`,
      failed: gt`Failed`,
    },
  };
}

/** One request at a time, with its failure in words. Resolves false when it failed. */
function useRequest() {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (request: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    let problem: string | null = null;
    try {
      await request();
    } catch (cause) {
      problem = isTetConflict(cause)
        ? gt`Settings changed. Refresh and try again.`
        : isTetCallError(cause) && cause.status !== null
          ? cause.message
          : gt`Could not confirm the action. Try again.`;
    }
    setError(problem);
    setBusy(false);
    return problem === null;
  };
  return { busy, error, run };
}

function Problem({ text }: { text: string | null }) {
  const colors = useLandscapeColors();
  return text ? (
    <Text accessibilityRole="alert" style={{ color: colors.danger }}>
      {text}
    </Text>
  ) : null;
}

function Hint({ children }: { children: string }) {
  const colors = useLandscapeColors();
  return (
    <Text selectable style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
      {children}
    </Text>
  );
}

function Choice({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<readonly [id: string, title: string]>;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const colors = useLandscapeColors();
  const shown = options.find(([id]) => id === value)?.[1] ?? value;
  const row = (
    <View style={[styles.actions, { gap: 12, minHeight: 44, opacity: disabled ? 0.6 : 1 }]}>
      <Text style={{ color: colors.text, fontSize: 16 }}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
        <Text style={{ color: colors.accent, fontSize: 16, fontWeight: "600", flexShrink: 1 }}>
          {shown}
        </Text>
        <SymbolView name="chevron.down" size={12} tintColor={colors.accent} />
      </View>
    </View>
  );
  if (disabled) return row;
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${shown}`}
      actions={options.map(([id, title]) => ({
        id,
        title,
        state: id === value ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) => onChange(nativeEvent.event)}
    >
      {row}
    </Menu>
  );
}

function SecretField({
  label,
  stored = false,
  value,
  disabled,
  onChange,
}: {
  label: string;
  stored?: boolean;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.muted, fontSize: 13 }}>{label}</Text>
      <SecretTextInput
        accessibilityLabel={label}
        placeholder={stored ? gt`Saved. Leave blank to keep.` : ""}
        value={value}
        editable={!disabled}
        onChangeText={onChange}
        onSubmitEditing={onChange}
      />
    </View>
  );
}

function SettingFields({
  fields,
  values,
  stored = {},
  disabled,
  onChange,
}: {
  fields: ReadonlyArray<IntegrationField>;
  values: FieldValues;
  stored?: Integration["secrets"];
  disabled: boolean;
  onChange: (values: FieldValues) => void;
}) {
  const polish = useLocale() === "pl";
  return fields.map(({ name, type, options = [], ...field }) => {
    const label = polish ? field.label.pl : field.label.en;
    const value = values[name];
    const change = (next: string | boolean) => onChange({ ...values, [name]: next });
    if (type === "boolean")
      return (
        <Toggle
          key={name}
          label={label}
          value={value === true}
          disabled={disabled}
          onChange={change}
        />
      );
    const text = String(value ?? "");
    if (type === "select")
      return (
        <Choice
          key={name}
          label={label}
          value={text}
          options={options.map((option) => [option, option])}
          disabled={disabled}
          onChange={change}
        />
      );
    if (type === "secret")
      return (
        <SecretField
          key={name}
          label={label}
          stored={stored[name] === "set"}
          value={text}
          disabled={disabled}
          onChange={change}
        />
      );
    return (
      <Field
        key={name}
        label={label}
        value={text}
        editable={!disabled}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={
          type === "url" ? "url" : type === "number" ? "numbers-and-punctuation" : "default"
        }
        onChangeText={change}
      />
    );
  });
}

export function TetIntegrationsScreen() {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { sources, states } = useIntegrationLabels();
  const { data, status } = useIntegrations();
  return (
    <TetPage title={gt`Integrations`}>
      {status}
      {data ? (
        <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
          <Action
            label={gt`Add integration`}
            onPress={() => navigation.navigate("TetIntegrationAdd")}
          />
        </View>
      ) : null}
      {data?.entries.length === 0 ? (
        <Text style={{ color: colors.muted }}>{gt`No integrations yet.`}</Text>
      ) : null}
      <View>
        {data?.entries.map((entry) => (
          <Row
            key={entry.id}
            title={entry.name}
            subtitle={[
              entry.setup ? gt`Waiting for your review` : states[entry.status.state],
              sources[entry.source],
              entry.account,
            ]
              .filter(Boolean)
              .join(" · ")}
            onPress={() => navigation.navigate("TetIntegration", { id: entry.id })}
          />
        ))}
        <OnePasswordRows />
      </View>
      <KeptSignIns />
    </TetPage>
  );
}

export function TetIntegrationScreen({ route }: StaticScreenProps<{ id: string }>) {
  const { id } = route.params;
  const gt = useGT();
  const colors = useLandscapeColors();
  const { data, status, reload } = useIntegrations();
  const entry = data?.entries.find((row) => row.id === id);
  return (
    <TetPage title={entry?.name ?? gt`Integrations`}>
      {status}
      {data && !entry ? (
        <Text style={{ color: colors.muted }}>{gt`This integration is no longer here.`}</Text>
      ) : null}
      {data && entry ? (
        <>
          <Connection entry={entry} builtins={data.builtins} reload={reload} />
          {/* A new connection replaces the form, and with it anything typed into a secret field. */}
          <Settings
            key={entry.connection ?? entry.revision}
            entry={entry}
            list={data}
            reload={reload}
          />
          <Rules entry={entry} reload={reload} />
        </>
      ) : null}
    </TetPage>
  );
}

function Connection({
  entry,
  builtins,
  reload,
}: {
  entry: Integration;
  builtins: IntegrationList["builtins"];
  reload: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { sources, states } = useIntegrationLabels();
  const { busy, error, run } = useRequest();
  const [notReturned, setNotReturned] = useState<{ signedIn: boolean } | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const { id, name, kind, source, status, secrets, url, account, setup } = entry;
  const managed = entry.readOnly === true || source === "managed";
  const canSignIn = !kind || builtins.some((item) => item.kind === kind && item.signIn === true);
  const needsClient = status.state === "needs_client";
  const signedIn = secrets.grant === "set" || secrets.token === "set";

  const confirmHosts = (issuerHost: string, host: string) =>
    new Promise<boolean>((resolve) => {
      void Dialog.confirm({
        title: gt`Sign in at ${{ issuerHost }}?`,
        message: gt`You’ll sign in at ${{ issuerHost }}. ${{ host }} gets the access.`,
        confirmText: gt`Continue`,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  const signIn = async (ownClient?: { clientId: string; clientSecret?: string }) => {
    setNotReturned(null);
    setClientSecret("");
    await run(async () => {
      const outcome = await signInIntegration(entry, { ownClient, confirmHosts });
      if (outcome === "not-returned") setNotReturned({ signedIn });
    });
    reload();
  };
  const act = async (request: () => Promise<unknown>) => {
    setNotReturned(null);
    await run(request);
    reload();
  };
  const disconnect = async (op: "disconnect" | "remove") => {
    const { revocation } = await callIntegrations<DisconnectedIntegration>({ op, id });
    if (!revocation) return;
    const { state, provider, url: page } = revocation;
    const messages = {
      revoked: gt`${{ provider }} confirmed that Tet’s access is revoked.`,
      failed: gt`${{ provider }} didn’t confirm that the access is revoked. Remove the app you signed in with in your account settings there.`,
      unsupported: gt`Tet no longer has access, but ${{ provider }} can’t revoke it from here. Remove the app you signed in with in your account settings there.`,
      kept: gt`Tet deleted the saved token, password or link, but it may still work at the provider (${{ provider }}). If you don’t use it elsewhere, revoke it there.`,
    };
    Dialog.alert(
      op === "remove" ? gt`${{ name }} removed` : gt`${{ name }} disconnected`,
      messages[state],
      [
        ...(page
          ? [{ text: gt`Open settings`, onPress: () => void tryOpenExternalUrl(page) }]
          : []),
        { text: gt`Done`, style: "cancel" as const },
      ],
    );
  };
  const remove = () =>
    void Dialog.confirm({
      title: gt`Remove ${{ name }}?`,
      message: gt`Tet will lose access to it, and its settings and saved sign-in will be deleted.`,
      confirmText: gt({ context: "verb, removes an integration" })`Remove`,
      destructive: true,
      onConfirm: () =>
        void run(() => disconnect("remove")).then((removed) => {
          if (removed) navigation.goBack();
          else reload();
        }),
    });
  return (
    <TetCard>
      <Text
        style={{
          color: status.state === "failed" ? colors.danger : colors.text,
          fontSize: 16,
          fontWeight: "600",
        }}
      >
        {states[status.state]}
      </Text>
      <Hint>{[sources[source], account, url].filter(Boolean).join(" · ")}</Hint>
      {status.detail ? <Hint>{status.detail}</Hint> : null}
      {setup ? (
        <Text style={{ color: colors.question }}>
          {gt`Review these settings and save or sign in to enable this integration.`}
        </Text>
      ) : null}
      {managed ? (
        <Hint>{gt`The person who runs your Tet home manages this integration.`}</Hint>
      ) : null}
      {needsClient && !managed ? (
        <>
          <Hint>{gt`Register this redirect URI`}</Hint>
          <Text selectable style={{ color: colors.text }}>
            {OAUTH_REDIRECT_URI}
          </Text>
          <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
            <Action
              label={gt`Copy`}
              onPress={() => copyTextWithHaptic(OAUTH_REDIRECT_URI, { target: "redirect URI" })}
            />
          </View>
          <Field
            label={gt`Client ID`}
            value={clientId}
            editable={!busy}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setClientId}
          />
          <SecretField
            label={gt`Client secret`}
            value={clientSecret}
            disabled={busy}
            onChange={setClientSecret}
          />
        </>
      ) : null}
      {/* The page's link can still finish it later. */}
      {notReturned?.signedIn === signedIn ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.question }}>
          {gt`The sign-in didn’t return to the app. If you finished it in the browser, tap the link on its last page.`}
        </Text>
      ) : null}
      <Problem text={error} />
      {managed ? null : (
        <View
          style={[
            styles.actions,
            { justifyContent: "flex-start", flexWrap: "wrap", marginLeft: -8 },
          ]}
        >
          {canSignIn ? (
            <Action
              label={signedIn ? gt`Sign in again` : gt({ context: "verb, integration" })`Connect`}
              disabled={busy || (needsClient && !clientId.trim())}
              onPress={() =>
                void signIn(
                  needsClient
                    ? { clientId: clientId.trim(), ...(clientSecret ? { clientSecret } : {}) }
                    : undefined,
                )
              }
            />
          ) : null}
          {setup ? null : (
            <Action
              label={gt({ context: "verb, checks an integration" })`Test`}
              disabled={busy}
              onPress={() => void act(() => callIntegrations({ op: "test", id }))}
            />
          )}
          <Action
            label={gt({ context: "verb, integration" })`Disconnect`}
            disabled={busy}
            onPress={() =>
              void Dialog.confirm({
                title: gt`Disconnect ${{ name }}?`,
                message: gt`Its settings stay, but its saved sign-in and secrets will be deleted.`,
                confirmText: gt({ context: "verb, integration" })`Disconnect`,
                onConfirm: () => void act(() => disconnect("disconnect")),
              })
            }
          />
          <Action
            label={gt({ context: "verb, removes an integration" })`Remove`}
            disabled={busy}
            onPress={remove}
          />
        </View>
      )}
    </TetCard>
  );
}

function Settings({
  entry,
  list,
  reload,
}: {
  entry: Integration;
  list: IntegrationList;
  reload: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { busy, error, run } = useRequest();
  const { id, kind, revision, source, secrets, setup } = entry;
  const managed = entry.readOnly === true || source === "managed";
  const fields = managed ? [] : (list.builtins.find((item) => item.kind === kind)?.fields ?? []);
  const [values, setValues] = useState(() => initialFields(fields, entry.settings));
  const [token, setToken] = useState("");
  const [edits, setEdits] = useState<Readonly<Record<string, boolean>>>({});
  // What the home answered to the last save, until the list has caught up.
  const [answer, setAnswer] = useState<{ to: Integration; spaces: Integration["spaces"] }>();
  const current = answer?.to === entry ? answer.spaces : entry.spaces;
  const { chosen, update: spacesUpdate } = editedSpaces(current, edits);
  const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState(false);
  const catalogItem = list.catalog.find((item) => item.id === entry.catalogId);
  const takesToken = !managed && !kind && (source !== "catalog" || !!catalogItem?.auth?.token);
  // Legacy project assignments stay listed while chosen, so they stay removable.
  const spaces = (tet.getSnapshot().catalog?.spaces ?? [])
    .filter((space) => isSpace(space) || entry.spaces.includes(space.id))
    .sort(
      (a, b) =>
        Number(b.id === "personal") - Number(a.id === "personal") ||
        Number(a.archived ?? false) - Number(b.archived ?? false),
    );
  const save = async () => {
    const update = {
      op: "update",
      id,
      revision,
      ...spacesUpdate,
      ...(fields.length ? submittedFields(fields, values) : {}),
      ...(token ? { token } : {}),
    };
    setSaved(false);
    setConflict(false);
    setToken("");
    setValues({
      ...values,
      ...Object.fromEntries(
        fields.flatMap(({ name, type }) => (type === "secret" ? [[name, ""]] : [])),
      ),
    });
    setSaved(
      await run(async () => {
        const { spaces, conflicts } = await callIntegrations<UpdatedIntegration>(update);
        setConflict(!!conflicts?.length);
        setAnswer({ to: entry, spaces });
        setEdits({});
      }),
    );
    reload();
  };
  return (
    <>
      <Heading>{gt`Spaces`}</Heading>
      <Hint>{gt`Tet can use this integration in the Spaces you choose.`}</Hint>
      <View>
        {spaces.map((space) => (
          <Toggle
            key={space.id}
            label={labeledSpaceName(space, gt) ?? space.id}
            value={chosen.includes(space.id)}
            disabled={managed || busy}
            onChange={(on) => {
              setSaved(false);
              setEdits(toggledSpace(current, edits, space.id, on));
            }}
          />
        ))}
      </View>
      {fields.length || takesToken ? <Heading>{gt`Connection`}</Heading> : null}
      <SettingFields
        fields={fields}
        values={values}
        stored={secrets}
        disabled={busy}
        onChange={(next) => {
          setSaved(false);
          setValues(next);
        }}
      />
      {takesToken ? (
        <SecretField
          label={gt`New token (optional)`}
          stored={secrets.token === "set"}
          value={token}
          disabled={busy}
          onChange={setToken}
        />
      ) : null}
      <Problem text={error} />
      {managed ? null : (
        <>
          {chosen.length ? null : (
            <Text style={{ color: colors.question }}>{gt`Select at least one Space.`}</Text>
          )}
          {conflict ? (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.question }}>
              {gt`Spaces were also changed on another device, so that choice stays. Your other changes are saved.`}
            </Text>
          ) : saved ? (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
              {gt({ context: "confirmation after a setting was saved" })`Saved`}
            </Text>
          ) : null}
          <View style={{ alignItems: "flex-end" }}>
            <Action
              label={
                busy
                  ? gt`Saving…`
                  : setup && kind
                    ? gt({ context: "verb, integration" })`Connect`
                    : gt`Save`
              }
              disabled={busy || !chosen.length || !fieldsComplete(fields, values, secrets)}
              onPress={() => void save()}
            />
          </View>
        </>
      )}
    </>
  );
}

/** Whom Tet may always write to. The person's own choice, so a managed integration has it too. */
function Rules({ entry, reload }: { entry: Integration; reload: () => void }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { busy, error, run } = useRequest();
  const { id, rules = [], asks } = entry;
  if (!rules.length && !asks) return null;
  return (
    <>
      <Heading>{gt`Always send without asking`}</Heading>
      {rules.length === 0 ? (
        <Hint>{gt`Nobody yet. Choose “Send and always to this person” on a card.`}</Hint>
      ) : asks?.send_mail === "always" ? (
        <Hint>{gt`Sending is set to always ask, so these don’t apply now.`}</Hint>
      ) : null}
      <View>
        {rules.map(({ tool, recipient }) => (
          <View
            key={`${tool} ${recipient}`}
            style={[styles.actions, { gap: 12, minHeight: 44, marginRight: -8 }]}
          >
            <Text selectable style={{ color: colors.text, fontSize: 16, flexShrink: 1 }}>
              {recipient}
            </Text>
            <Action
              label={gt({ context: "verb, removes a person from a list" })`Remove`}
              accessibilityLabel={gt`Remove ${{ name: recipient }}`}
              disabled={busy}
              onPress={() =>
                void run(() => callIntegrations({ op: "removeRule", id, tool, recipient })).then(
                  reload,
                )
              }
            />
          </View>
        ))}
      </View>
      <Problem text={error} />
    </>
  );
}

type AddableSource = Exclude<IntegrationSource, "managed">;

export function TetIntegrationAddScreen() {
  const gt = useGT();
  const { sources } = useIntegrationLabels();
  const { data, status } = useTetRead(readIntegrations, true);
  const [source, setSource] = useState<AddableSource>("builtin");
  const addable = ["builtin", "catalog", "url", "registry"] as const;
  return (
    <TetPage title={gt`Add integration`}>
      {status}
      {data ? (
        <>
          <Choice
            label={gt({ context: "where an integration comes from" })`Source`}
            value={source}
            options={addable.map((id) => [id, sources[id]])}
            onChange={(next) => setSource(addable.find((id) => id === next) ?? source)}
          />
          {source === "builtin" ? (
            <AddBuiltin builtins={data.builtins} />
          ) : source === "catalog" ? (
            <AddFromCatalog catalog={data.catalog} />
          ) : source === "url" ? (
            <AddUrl />
          ) : (
            <AddFromRegistry />
          )}
        </>
      ) : null}
    </TetPage>
  );
}

function useAdd() {
  const navigation = useNavigation();
  const { busy, error, run } = useRequest();
  const add = (params: Readonly<Record<string, unknown>>) =>
    run(async () => {
      const { id } = await callIntegrations<Integration>({ op: "add", ...params });
      navigation.dispatch(StackActions.replace("TetIntegration", { id }));
    });
  return { busy, error, run, add };
}

function AddButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const gt = useGT();
  return (
    <View style={{ alignItems: "flex-end" }}>
      <Action
        label={gt({ context: "verb, adds an integration" })`Add`}
        disabled={disabled}
        onPress={onPress}
      />
    </View>
  );
}

function AddBuiltin({ builtins }: { builtins: IntegrationList["builtins"] }) {
  const gt = useGT();
  const { busy, error, add } = useAdd();
  const [kind, setKind] = useState(builtins[0]?.kind ?? "");
  const fields = builtins.find((item) => item.kind === kind)?.fields ?? [];
  const [values, setValues] = useState(() => initialFields(fields));
  const submit = () => {
    const submitted = submittedFields(fields, values);
    setValues({
      ...values,
      ...Object.fromEntries(Object.keys(submitted.secrets).map((name) => [name, ""])),
    });
    void add({ source: "builtin", kind, ...submitted });
  };
  return (
    <>
      <Choice
        label={gt({ context: "noun" })`Integration`}
        value={kind}
        options={builtins.map((item) => [item.kind, item.name])}
        disabled={busy}
        onChange={(next) => {
          setKind(next);
          setValues(initialFields(builtins.find((item) => item.kind === next)?.fields ?? []));
        }}
      />
      <SettingFields fields={fields} values={values} disabled={busy} onChange={setValues} />
      <Problem text={error} />
      <AddButton disabled={busy || !kind || !fieldsComplete(fields, values)} onPress={submit} />
    </>
  );
}

function AddFromCatalog({ catalog }: { catalog: IntegrationList["catalog"] }) {
  const gt = useGT();
  const { busy, error, add } = useAdd();
  const [catalogId, setCatalogId] = useState(catalog[0]?.id ?? "");
  const [token, setToken] = useState("");
  const item = catalog.find((row) => row.id === catalogId);
  return (
    <>
      <Choice
        label={gt({ context: "noun" })`Integration`}
        value={catalogId}
        options={catalog.map((row) => [row.id, row.name])}
        disabled={busy}
        onChange={(next) => {
          setCatalogId(next);
          setToken("");
        }}
      />
      {item ? <Hint>{item.url}</Hint> : null}
      {item?.auth?.token ? (
        <SecretField
          label={gt`Token (optional)`}
          value={token}
          disabled={busy}
          onChange={setToken}
        />
      ) : null}
      <Problem text={error} />
      <AddButton
        disabled={busy || !item}
        onPress={() => {
          setToken("");
          void add({ source: "catalog", catalogId, ...(token ? { token } : {}) });
        }}
      />
    </>
  );
}

function AddUrl() {
  const gt = useGT();
  const { busy, error, add } = useAdd();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  return (
    <>
      <Field
        label="URL"
        value={url}
        editable={!busy}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onChangeText={setUrl}
      />
      <Field label={gt`Name (optional)`} value={name} editable={!busy} onChangeText={setName} />
      <SecretField label={gt`Token (optional)`} value={token} disabled={busy} onChange={setToken} />
      <Problem text={error} />
      <AddButton
        disabled={busy || !url.trim()}
        onPress={() => {
          setToken("");
          void add({
            source: "url",
            url: url.trim(),
            ...(name.trim() ? { name: name.trim() } : {}),
            ...(token ? { token } : {}),
          });
        }}
      />
    </>
  );
}

function AddFromRegistry() {
  const gt = useGT();
  const colors = useLandscapeColors();
  const { busy, error, run, add } = useAdd();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{
    term: string;
    servers: ReadonlyArray<RegistryServer>;
    nextCursor?: string;
  } | null>(null);
  const search = (term: string, cursor?: string) =>
    void run(async () => {
      const page = await callIntegrations<{
        servers: ReadonlyArray<RegistryServer>;
        nextCursor?: string;
      }>({ op: "searchRegistry", query: term, cursor });
      setFound({ term, ...page });
    });
  const next = found?.nextCursor;
  return (
    <>
      <Field
        label={gt`Server name (3+ characters)`}
        value={query}
        editable={!busy}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setQuery}
      />
      <View style={{ alignItems: "flex-end" }}>
        <Action
          label={gt({ context: "verb, search button" })`Search`}
          disabled={busy || query.trim().length < 3}
          onPress={() => search(query.trim())}
        />
      </View>
      <Problem text={error} />
      {found?.servers.length === 0 ? (
        <Text style={{ color: colors.muted }}>{gt`No results`}</Text>
      ) : null}
      {found?.servers.map((server) => (
        <RegistryResult
          key={server.registryName}
          server={server}
          disabled={busy}
          onAdd={(token) =>
            void add({
              source: "registry",
              registryName: server.registryName,
              url: server.url,
              name: server.title,
              ...(token ? { token } : {}),
            })
          }
        />
      ))}
      {found && next ? (
        <Action
          label={gt({ context: "next page of results" })`Next`}
          disabled={busy}
          onPress={() => search(found.term, next)}
        />
      ) : null}
    </>
  );
}

function RegistryResult({
  server,
  disabled,
  onAdd,
}: {
  server: RegistryServer;
  disabled: boolean;
  onAdd: (token: string) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [token, setToken] = useState("");
  const { host, publisher, needsToken, title, registryName, description } = server;
  return (
    <TetCard>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>{host}</Text>
      <Text style={{ color: colors.question }}>{gt`Not reviewed by Nostreka`}</Text>
      {host === publisher ? null : (
        <Text style={{ color: colors.question }}>
          {gt`The computer differs from the publisher, ${{ publisher }}.`}
        </Text>
      )}
      <Text style={{ color: colors.text }}>{title}</Text>
      <Hint>{[registryName, description].filter(Boolean).join("\n")}</Hint>
      {needsToken ? (
        <SecretField
          label={gt({ context: "access token" })`Token`}
          value={token}
          disabled={disabled}
          onChange={setToken}
        />
      ) : null}
      <AddButton
        disabled={disabled || (needsToken && !token)}
        onPress={() => {
          setToken("");
          onAdd(token);
        }}
      />
    </TetCard>
  );
}
