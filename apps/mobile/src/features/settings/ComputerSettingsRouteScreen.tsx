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
import { ComputerPage } from "./computerSettings";
import { SettingsSection } from "./components/SettingsSection";
import { ComputerDictation } from "./ComputerDictation";
import { ComputerPeer } from "./ComputerPeer";
import { ComputerProviders } from "./ComputerProviders";
import { ComputerStorage } from "./ComputerStorage";
import { ComputerTools } from "./ComputerTools";
import {
  FleetConfirmation,
  FleetPassphraseConfirmation,
  type FleetConfirmationResult,
  unlockForManagement,
} from "./FleetConfirmation";
import { FleetPhoneKeyQuestionSheet, phoneKeyQuestion } from "./FleetPhoneKeyQuestion";

export { FleetConfirmation, type FleetConfirmationResult };

const services = {
  providers: "listProviders",
  usage: "getUsageLimits",
  tools: "tools.agentMcpServers",
  storage: "server.getDatabaseStorage",
  dictation: "dictation.state",
} as const;
type Page = keyof typeof services;
type Action = (panel: ComputerManagement) => Promise<void>;

type ScreenProps = StaticScreenProps<{ hostId: string; page?: Page }>;

/** Unlocking replaces the page that asked for the passphrase, so the question belongs above it. */
export function ComputerSettingsRouteScreen({ route }: ScreenProps) {
  const [question, setQuestion] = useState<{
    readonly passphrase: string;
    readonly faceId: boolean;
  } | null>(null);
  const unlock: typeof unlockForManagement = async (passphrase, signal) => {
    const result = await unlockForManagement(passphrase, signal);
    const ask = await phoneKeyQuestion().catch(() => null);
    if (ask) setQuestion({ ...ask, passphrase });
    return result;
  };
  return (
    <>
      <ComputerSettings route={route} unlock={unlock} />
      {question ? (
        <FleetPhoneKeyQuestionSheet {...question} onDone={() => setQuestion(null)} />
      ) : null}
    </>
  );
}

function ComputerSettings({
  route,
  unlock,
}: ScreenProps & { readonly unlock: typeof unlockForManagement }) {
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
            <FleetPassphraseConfirmation unlock={unlock} />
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
