import { AppState, Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { useConnectSession } from "../../nostreka/useConnectSession";
import type { ComputerManagement } from "../../nostreka/computerManagement";
import { UsageScreen } from "../usage/UsageRouteScreen";
import { ComputerPage, Field } from "./computerSettings";
import { SettingsSection } from "./components/SettingsSection";
import { ComputerDictation } from "./ComputerDictation";
import { ComputerPeer } from "./ComputerPeer";
import { ComputerProviders } from "./ComputerProviders";
import { ComputerStorage } from "./ComputerStorage";
import { ComputerTools } from "./ComputerTools";

const services = {
  providers: "listProviders",
  usage: "getUsageLimits",
  tools: "tools.agentMcpServers",
  storage: "server.getDatabaseStorage",
  dictation: "dictation.state",
} as const;
type Page = keyof typeof services;
type Action = (panel: ComputerManagement) => Promise<void>;

export function ComputerSettingsRouteScreen({
  route,
}: StaticScreenProps<{ hostId: string; page?: Page }>) {
  const { hostId, page } = route.params;
  const { computers, phase } = useConnectSession();
  const computer = computers?.find((c) => c.hostId === hostId);
  const navigation = useNavigation();
  const gt = useGT();
  const [interrupted, setInterrupted] = useState(false);
  const titles = {
    providers: gt`Providers`,
    usage: gt`Limits & usage`,
    tools: gt`MCP & Tools`,
    storage: gt`Threads & storage`,
    dictation: gt`Dictation`,
  };
  const title = page ? titles[page] : (computer?.name ?? gt`Computer settings`);
  if (computer?.status === "blocked") {
    return (
      <ComputerPage title={title} name={page ? computer.name : undefined}>
        <AppText accessibilityRole="alert" className="text-foreground-muted">
          {gt`This computer is blocked.`}
        </AppText>
      </ComputerPage>
    );
  }
  const peer =
    !page && computer?.runsAgents ? (
      <ComputerPeer key={hostId} computer={computer} connected={phase === "connected"} />
    ) : null;
  const notice = interrupted ? (
    <AppText className="text-foreground-muted">{gt`Sign-in ended when the connection closed. Reconnect and choose Sign in again.`}</AppText>
  ) : null;
  if (!computer || phase !== "connected" || computer.status !== "online" || !computer.routeId) {
    return (
      <ComputerPage title={title} name={page ? computer?.name : undefined}>
        {notice}
        {peer}
        {(computer?.status === "confirm" || computer?.status === "withdrawn") &&
        phase === "connected" ? (
          <>
            {computer.status === "withdrawn" ? (
              <AppText className="text-foreground-muted">{gt`Access ended. Refresh Fleet access to reconnect.`}</AppText>
            ) : null}
            <Confirmation />
          </>
        ) : (
          <AppText className="text-foreground-muted">
            {phase === "offline" || phase === "connecting" || computer?.status === "offline"
              ? gt`Offline`
              : computer?.status === "update"
                ? gt`Update required`
                : gt`Access ended`}
          </AppText>
        )}
      </ComputerPage>
    );
  }
  if (interrupted)
    return (
      <ComputerPage title={title} name={computer.name}>
        {notice}
        <SettingsSection>
          <ListActionRow label={gt`Reconnect`} onPress={() => setInterrupted(false)} />
        </SettingsSection>
      </ComputerPage>
    );
  if (!page)
    return (
      <ComputerPage title={title}>
        {peer}
        <SettingsSection>
          <ListRow
            label={gt`Roles and access`}
            onPress={() =>
              navigation.dispatch(
                StackActions.push("SettingsFleetComputer", { computerId: hostId }),
              )
            }
          />
          {(Object.keys(titles) as Page[]).map((key) => (
            <ListRow
              key={key}
              label={titles[key]}
              onPress={() =>
                navigation.dispatch(StackActions.push("SettingsComputer", { hostId, page: key }))
              }
            />
          ))}
        </SettingsSection>
      </ComputerPage>
    );
  return (
    <Connected
      key={computer.routeId + page}
      hostId={hostId}
      routeId={computer.routeId}
      name={computer.name}
      title={title}
      page={page}
      onInterrupted={() => setInterrupted(true)}
    />
  );
}

export interface FleetConfirmationResult {
  readonly changed: boolean;
  readonly added: ReadonlyArray<string>;
}

export function FleetConfirmation(props: {
  readonly title?: string;
  readonly target?: string;
  readonly description?: string;
  readonly confirmLabel?: string;
  readonly onSuccess: (result: FleetConfirmationResult) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  return (
    <Modal visible presentationStyle="pageSheet" onRequestClose={props.onCancel}>
      <View className="flex-1 bg-sheet">
        <SafeAreaView style={{ flex: 1 }}>
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-4 px-5 pt-6 pb-8"
          >
            <AppText
              accessibilityRole="header"
              textRole="headline"
              className="text-center font-t3-semibold"
            >
              {props.title ?? gt`Unlock Fleet`}
            </AppText>
            {props.target ? (
              <AppText className="text-center font-t3-medium text-foreground">
                {props.target}
              </AppText>
            ) : null}
            {props.description ? (
              <AppText className="text-center text-sm text-foreground-muted">
                {props.description}
              </AppText>
            ) : null}
            <Confirmation
              confirmLabel={props.confirmLabel}
              description={props.description}
              onSuccess={props.onSuccess}
              onCancel={props.onCancel}
            />
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function Confirmation({
  confirmLabel,
  description,
  onSuccess,
  onCancel,
}: {
  readonly confirmLabel?: string;
  readonly description?: string;
  readonly onSuccess?: (result: FleetConfirmationResult) => void;
  readonly onCancel?: () => void;
}) {
  const gt = useGT();
  const [value, setValue] = useState("");
  const [failure, setFailure] = useState<"wrong" | "network" | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the prompt cancels the vault read
  useEffect(() => () => request.current?.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clear typed passphrase when leaving the app, keeping the prompt open
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") setValue("");
    });
    return () => subscription.remove();
  }, []);
  const confirm = async () => {
    if (!value || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailure(null);
    const typed = value;
    setValue("");
    await session.unlockFleetForManagement(typed, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) onSuccess?.(result);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const status =
          typeof error === "object" && error !== null && "status" in error
            ? (error as { readonly status?: unknown }).status
            : undefined;
        setFailure(status === 403 ? "wrong" : "network");
      },
    );
    request.current = null;
    setBusy(false);
  };
  const footer =
    failure === "wrong"
      ? gt`Passphrase doesn’t match. Try again.`
      : failure === "network"
        ? gt`Couldn’t check the passphrase. Check your connection and try again.`
        : description
          ? undefined
          : gt`Refresh access to your computers and allow provider sign-ins for 30 minutes.`;
  return (
    <SettingsSection footer={footer}>
      <Field
        label={gt`Fleet passphrase`}
        secureTextEntry
        value={value}
        editable={!busy}
        onChangeText={setValue}
        onSubmitEditing={confirm}
      />
      <ListActionRow
        label={confirmLabel ?? gt`Unlock`}
        disabled={!value}
        loading={busy}
        onPress={confirm}
      />
      {onCancel ? <ListActionRow label={gt`Cancel`} onPress={onCancel} /> : null}
    </SettingsSection>
  );
}

function Connected({
  hostId,
  routeId,
  page,
  title,
  name,
  onInterrupted,
}: {
  onInterrupted: () => void;
  hostId: string;
  routeId: string;
  page: Page;
  title: string;
  name: string;
}) {
  const gt = useGT();
  const [panel, setPanel] = useState<ComputerManagement>();
  const [failed, setFailed] = useState(false);
  const [attempt, reconnect] = useState({ hostId, routeId });
  const [prompt, ask] = useState<Action>();
  const pending = useRef<Action | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the management channel for this host and grant
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const lost = () => {
      if (!signal.aborted) {
        pending.current = undefined;
        setPanel(undefined);
        setFailed(true);
      }
    };
    void session.openManagement(attempt.hostId, attempt.routeId, signal).then(async (client) => {
      if (signal.aborted) return;
      client.disconnected.addEventListener("abort", lost, { once: true });
      signal.addEventListener(
        "abort",
        () => client.disconnected.removeEventListener("abort", lost),
        { once: true },
      );
      if (!client.active) {
        lost();
        return;
      }
      setPanel(client);
      const action = pending.current;
      pending.current = undefined;
      if (action && client.criticalUntil > Date.now()) await action(client);
    }, lost);
    return () => controller.abort();
  }, [attempt]);
  const unlock = prompt ? (
    <FleetConfirmation
      onCancel={() => ask(undefined)}
      onSuccess={() => {
        pending.current = prompt;
        ask(undefined);
        setFailed(false);
        reconnect({ hostId, routeId });
      }}
    />
  ) : null;
  if (!panel)
    return (
      <ComputerPage title={title} name={name}>
        {failed ? (
          <SettingsSection>
            <ListActionRow
              label={gt`Try again`}
              description={gt`Check the connection and update the computer.`}
              onPress={() => {
                setFailed(false);
                reconnect({ hostId, routeId });
              }}
            />
          </SettingsSection>
        ) : (
          <AppActivityIndicator />
        )}
      </ComputerPage>
    );
  if (!panel.supports(services[page]))
    return (
      <ComputerPage title={title} name={name}>
        <AppText className="text-foreground-muted">{gt`Update required`}</AppText>
      </ComputerPage>
    );
  if (page === "usage")
    return <UsageScreen tabParam={undefined} computer={{ hostId, name, panel }} />;
  return (
    <ComputerPage title={title} name={name}>
      {unlock}
      {page === "providers" ? (
        <ComputerProviders
          hostId={hostId}
          panel={panel}
          onInterrupted={onInterrupted}
          authorize={(action) => {
            if (panel.criticalUntil > Date.now()) void action(panel);
            else ask(() => action);
          }}
        />
      ) : page === "tools" ? (
        <ComputerTools panel={panel} onInterrupted={onInterrupted} />
      ) : page === "dictation" ? (
        <ComputerDictation panel={panel} />
      ) : (
        <ComputerStorage panel={panel} />
      )}
    </ComputerPage>
  );
}
