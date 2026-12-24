import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import * as Dialog from "../components/ui/Dialog";
import { SecretTextInput } from "../components/ui/SecretTextInput";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import { nostrekaBrowserTabs } from "./browserTabs";
import type { OnePassword, OnePasswordRequest } from "./connect/browser-page.mjs";
import { useLandscapeColors } from "./Landscape";
import { Action, styles } from "./TetControls";
import { TetCard } from "./TetMessage";
import { Heading, Row, TetPage } from "./TetPage";

type Connection = Extract<OnePassword, { available: true }>;

const GUIDE = "https://developer.1password.com/docs/service-accounts/get-started/";
const SHOWN_SITES = 8;

/** Coming to a screen only asks how things are. The person's own tap causes everything else. */
function useOnePassword(browser: string) {
  const [state, setState] = useState<{
    value: OnePassword | null;
    failed: boolean;
    after: OnePasswordRequest["action"];
  } | null>(null);
  const [doing, setDoing] = useState<OnePasswordRequest["action"] | null>(null);
  const latest = useRef(0);
  const run = useCallback(
    async (request: OnePasswordRequest) => {
      const turn = ++latest.current;
      setDoing(request.action);
      const next = await nostrekaBrowserTabs.onePassword(browser, request).then(
        (value) => ({ value, failed: false }),
        async () => ({
          // The request may have worked anyway, so ask how things are now.
          value:
            request.action === "status"
              ? null
              : await nostrekaBrowserTabs
                  .onePassword(browser, { action: "status" })
                  .catch(() => null),
          failed: true,
        }),
      );
      if (turn !== latest.current) return;
      setState({ ...next, after: request.action });
      setDoing(null);
    },
    [browser],
  );
  useFocusEffect(
    useCallback(() => {
      void run({ action: "status" });
    }, [run]),
  );
  return { state, doing, run };
}

function useStateName() {
  const gt = useGT();
  return (value: OnePassword | null) => {
    if (!value) return gt`Browser is unavailable.`;
    if (!value.available) return gt`Update Browser to connect 1Password.`;
    switch (value.problem) {
      case "key":
        return gt`Key refused`;
      case "limit":
        return gt`Request limit reached`;
      case "offline":
        return gt({ context: "state of the connection to 1Password" })`No answer`;
      case "empty":
        return gt`No logins`;
      case null:
        return value.connected ? gt`Connected` : gt`Not connected`;
    }
  };
}

const useBrowsers = () =>
  useSyncExternalStore(nostrekaBrowserTabs.subscribe, nostrekaBrowserTabs.browsers) ?? [];
const browserName = (id: string) => `Browser ${id.slice(0, 8)}`;

/** 1Password belongs to a Browser, but people look for it among the other integrations. */
export function OnePasswordRows() {
  const browsers = useBrowsers();
  return browsers.map((id) => <OnePasswordRow key={id} browser={id} named={browsers.length > 1} />);
}

function OnePasswordRow({ browser, named }: { browser: string; named: boolean }) {
  const navigation = useNavigation();
  const stateName = useStateName();
  const { state } = useOnePassword(browser);
  if (!state) return null;
  return (
    <Row
      title="1Password"
      subtitle={[stateName(state.value), named && browserName(browser)].filter(Boolean).join(" · ")}
      onPress={() => navigation.navigate("OnePassword", { browser })}
    />
  );
}

export function OnePasswordScreen({ route }: StaticScreenProps<{ browser: string }>) {
  const { browser } = route.params;
  const gt = useGT();
  const colors = useLandscapeColors();
  const named = useBrowsers().length > 1;
  const { state, doing, run } = useOnePassword(browser);
  const value = state?.value ?? null;
  const busy = doing !== null;
  const needsKey =
    value?.available === true &&
    (!value.connected ||
      value.problem === "key" ||
      (value.problem === "empty" && value.vaults.length === 0));
  return (
    <TetPage title="1Password">
      {named ? (
        <Text style={{ color: colors.text, fontWeight: "600" }}>{browserName(browser)}</Text>
      ) : null}
      {!state ? <Text style={{ color: colors.muted }}>{gt`Loading…`}</Text> : null}
      {state && !value ? (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {gt`Browser is unavailable.`}
          </Text>
          <View style={[styles.buttons, { marginLeft: -8 }]}>
            <Action
              label={gt`Try again`}
              disabled={busy}
              onPress={() => void run({ action: "status" })}
            />
          </View>
        </>
      ) : null}
      {value?.available === false ? (
        <Text style={{ color: colors.muted }}>{gt`Update Browser to connect 1Password.`}</Text>
      ) : null}
      {state?.failed && value ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {gt`Couldn’t confirm the change. This is how it is now.`}
        </Text>
      ) : null}
      {value?.available ? (
        <>
          {value.connected ? <Status value={value} doing={doing} run={run} /> : <Intro />}
          {!value.connected && value.problem ? (
            <Problem value={value} connecting={state?.after === "connect"} />
          ) : null}
          {needsKey ? (
            <KeyForm
              connecting={doing === "connect"}
              busy={busy}
              onConnect={(key) => void run({ action: "connect", key })}
            />
          ) : null}
          {value.connected ? <Sites sites={value.sites} /> : null}
        </>
      ) : null}
    </TetPage>
  );
}

function Intro() {
  const gt = useGT();
  const colors = useLandscapeColors();
  const steps = [
    gt`In 1Password, create a vault with only the logins your agents may use.`,
    gt`Create a service account that can only read this vault. It’s an account for programs, separate from yours.`,
    gt`Paste its key here. 1Password calls it a token and shows it once.`,
  ];
  return (
    <>
      <Text style={{ color: colors.text, fontSize: 16, lineHeight: 23 }}>
        {gt`When a site signs your agents’ browser out, the browser signs in again by itself with a login from 1Password. No model sees the password.`}
      </Text>
      <View style={{ gap: 8 }}>
        {steps.map((step, index) => (
          <View key={step} accessible style={{ flexDirection: "row", gap: 8 }}>
            <Text style={{ color: colors.muted, fontSize: 16, lineHeight: 23 }}>{index + 1}.</Text>
            <Text style={{ color: colors.text, fontSize: 16, lineHeight: 23, flex: 1 }}>
              {step}
            </Text>
          </View>
        ))}
      </View>
    </>
  );
}

/** The limit outlives a disconnect, so only an attempt to connect says what became of the key. */
function Problem({ value, connecting = false }: { value: Connection; connecting?: boolean }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const { problem, connected, pausedUntil, vaults } = value;
  const text = () => {
    switch (problem) {
      case null:
        return null;
      case "key":
        return gt`1Password refused the key. Check that you copied all of it, or create a new one.`;
      case "limit": {
        if (!pausedUntil) return gt`The limit of requests to 1Password is reached.`;
        const until = new Date(pausedUntil).toLocaleString(locale, {
          dateStyle: "medium",
          timeStyle: "short",
        });
        if (connected)
          return gt`The limit of requests to 1Password is reached until ${{ until }}. Until then the browser can’t sign in by itself.`;
        return connecting
          ? gt`The limit of requests to 1Password is reached until ${{ until }}. The key wasn’t saved.`
          : gt`The limit of requests to 1Password is reached until ${{ until }}.`;
      }
      case "offline":
        return connecting
          ? gt`1Password didn’t answer. Try again in a moment. The key wasn’t saved.`
          : gt`1Password didn’t answer. Try again in a moment.`;
      case "empty":
        return vaults.length
          ? gt`There is no login with a website yet. Add one in 1Password, then read the list again.`
          : gt`This service account can’t read any vault. Connect one that can.`;
    }
  };
  return (
    <Text accessibilityRole="alert" style={{ color: colors.danger }}>
      {text()}
    </Text>
  );
}

function Status({
  value,
  doing,
  run,
}: {
  value: Connection;
  doing: OnePasswordRequest["action"] | null;
  run: (request: OnePasswordRequest) => Promise<void>;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const stateName = useStateName();
  const { problem, vaults, readAt, requests } = value;
  const muted = { color: colors.muted, fontSize: 13, lineHeight: 19 };
  const read =
    readAt && new Date(readAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const disconnect = gt({ context: "verb, integration" })`Disconnect`;
  return (
    <TetCard>
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: problem ? colors.danger : colors.text, fontSize: 16, fontWeight: "600" }}
      >
        {stateName(value)}
      </Text>
      {problem ? <Problem value={value} /> : null}
      {vaults.length ? (
        <Text style={{ color: colors.text }}>
          {vaults.length > 1
            ? gt`Vaults: ${{ names: vaults.join(", ") }}`
            : gt`Vault: ${{ name: vaults[0] }}`}
        </Text>
      ) : null}
      {read && vaults.length ? (
        <Text style={muted}>{gt`List read ${{ read }}. Read it again after you add a login.`}</Text>
      ) : null}
      <Text style={muted}>
        {gt`${{ used: requests.used }} of ${{ limit: requests.limit }} requests to 1Password in the last 24 hours`}
      </Text>
      <View style={[styles.buttons, { marginLeft: -8 }]}>
        <Action
          label={doing === "refresh" ? gt`Reading the list…` : gt`Read again`}
          disabled={doing !== null}
          onPress={() => void run({ action: "refresh" })}
        />
        <Action
          label={disconnect}
          disabled={doing !== null}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Disconnect ${{ name: "1Password" }}?`,
              message: gt`Browser deletes the key and the list, but stays signed in to sites.`,
              confirmText: disconnect,
              onConfirm: () => void run({ action: "disconnect" }),
            })
          }
        />
      </View>
    </TetCard>
  );
}

/** The key leaves with the tap. The phone keeps it nowhere, also when the request fails. */
function KeyForm({
  connecting,
  busy,
  onConnect,
}: {
  connecting: boolean;
  busy: boolean;
  onConnect: (key: string) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [key, setKey] = useState("");
  const label = gt`Service account key`;
  const submit = (value: string) => {
    setKey("");
    if (value.trim()) onConnect(value.trim());
  };
  return (
    <View style={{ gap: 6 }}>
      <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
        <Action
          label={gt`How to create a service account`}
          onPress={() => void tryOpenExternalUrl(GUIDE)}
        />
      </View>
      <Text style={{ color: colors.muted, fontSize: 13 }}>{label}</Text>
      <SecretTextInput
        accessibilityLabel={label}
        placeholder=""
        value={key}
        editable={!busy}
        onChangeText={setKey}
        onSubmitEditing={submit}
      />
      <View style={{ alignItems: "flex-end" }}>
        <Action
          label={connecting ? gt`Connecting…` : gt({ context: "verb, integration" })`Connect`}
          disabled={busy || !key.trim()}
          onPress={() => submit(key)}
        />
      </View>
    </View>
  );
}

function Sites({ sites }: { sites: Connection["sites"] }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const locale = useFormattingLocale();
  const [all, setAll] = useState(false);
  if (sites.length === 0) return null;
  const sorted = [...sites].sort((a, b) =>
    a.title.localeCompare(b.title, locale, { numeric: true }),
  );
  // One button in place of two sites would save no room.
  const shown = all || sorted.length <= SHOWN_SITES + 2 ? sorted : sorted.slice(0, SHOWN_SITES);
  return (
    <>
      <Heading>{gt({ context: "websites" })`Sites`}</Heading>
      <View>
        {shown.map(({ title, site }, index) => (
          <View
            // oxlint-disable-next-line react/no-array-index-key -- Two logins can share a name and a site.
            key={`${title}/${site}/${index}`}
            accessible
            style={{
              paddingVertical: 10,
              gap: 2,
              borderBottomColor: colors.line,
              borderBottomWidth: 1,
            }}
          >
            <Text style={{ color: colors.text, fontSize: 16 }}>{title}</Text>
            {site === title ? null : <Text style={{ color: colors.muted }}>{site}</Text>}
          </View>
        ))}
      </View>
      {shown.length < sorted.length ? (
        <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
          <Action label={gt`Show all ${{ count: sorted.length }}`} onPress={() => setAll(true)} />
        </View>
      ) : null}
    </>
  );
}
