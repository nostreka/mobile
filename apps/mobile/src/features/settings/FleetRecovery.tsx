import * as WebBrowser from "expo-web-browser";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import type {
  BlockDevice,
  ConnectStatusResponse,
  OldFleet,
} from "../../nostreka/connect/NostrekaConnect.d.mts";
import { nostrekaConnectSession as session } from "../../nostreka/connectSession";
import { suggestPhrase } from "../../nostreka/fleetWords";
import { SettingsSection } from "./components/SettingsSection";
import { FleetMoveCode } from "./FleetMoveCode";
import { FleetPassphraseField, useFleetPassphrase } from "./FleetPassphraseField";
import { FleetPhoneKeyQuestion, phoneKeyQuestion } from "./FleetPhoneKeyQuestion";
import { errorStatus } from "./fleetShared";

type Step =
  | "lost"
  | "device"
  | "devask"
  | "blocking"
  | "blocked"
  | "lostphrase"
  | "fresh"
  | "save"
  | "own"
  | "check"
  | "notme"
  | "restore"
  | "restored"
  | "question"
  | "moves";
export type RecoveryEntry = "lost" | "notme" | "moves" | OldFleet;

function Heading({ children }: { readonly children: string }) {
  return (
    <Text accessibilityRole="header" className="text-2xl font-t3-semibold text-foreground">
      {children}
    </Text>
  );
}

function Detail({ children }: { readonly children: string }) {
  return <Text className="text-base leading-6 text-foreground-muted">{children}</Text>;
}

export function FleetRecovery({
  entry,
  status,
  origin,
  onClose,
  onDone,
}: {
  readonly entry: RecoveryEntry;
  readonly status: ConnectStatusResponse;
  readonly origin: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [step, setStep] = useState<Step>(typeof entry === "string" ? entry : "restore");
  const [old, setOld] = useState(typeof entry === "string" ? undefined : entry);
  const [device, setDevice] = useState<BlockDevice>();
  const [leak, setLeak] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [own, setOwn] = useState(false);
  const [copied, setCopied] = useState(false);
  const [answer, setAnswer] = useState(["", ""]);
  const field = useFleetPassphrase(false);
  const oldPhrase = useFleetPassphrase(step === "restore", old?.id);
  const [faceId, setFaceId] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const request = useRef<AbortController | null>(null);
  const start = gt`Start a new Fleet`;
  const back = gt({ context: "Fleet recovery action" })`Back`;
  const date = (at: number) =>
    new Date(at).toLocaleDateString(locale, { day: "numeric", month: "long" });
  const devices = status.blockDevices?.filter((d) => !d.blocked);
  const deviceName = (d: BlockDevice) =>
    d.kind === "host"
      ? gt`Computer with agents`
      : d.kind === "session"
        ? gt`Phone or web browser`
        : d.kind === "storage"
          ? gt`Storage`
          : d.kind === "browser-host"
            ? gt`Remote browser`
            : gt`Nostreka on a computer`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel in-flight Connect requests when the route or sheet closes.
  useEffect(() => () => request.current?.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opening or closing the sign-in page does not mean Connect accepted the block.
  useEffect(() => {
    if (step !== "blocking" || !device) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const status = await session.recoveryStatus(controller.signal).catch(() => null);
      if (controller.signal.aborted) return;
      if (
        status?.status === "pending" &&
        status.blockDevices &&
        !status.blockDevices.some((d) => d.id === device.id && !d.blocked)
      ) {
        setStep("blocked");
        return;
      }
      timer = setTimeout(() => void poll(), 2000);
    };
    void poll();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [step, device]);
  const go = (next: Step) => {
    setError(undefined);
    setAnswer(["", ""]);
    field.clear();
    oldPhrase.clear();
    setStep(next);
  };
  const run = async (action: (signal: AbortSignal) => Promise<void>) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    setBusy(true);
    try {
      await action(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          errorStatus(cause) === 403 && step === "restore"
            ? gt`Passphrase doesn’t match. Try again.`
            : errorStatus(cause) === 426
              ? gt`Update Connect to manage Fleet here.`
              : gt`Could not update the connection. Try again.`,
        );
    }
    request.current = null;
    setBusy(false);
  };
  const account = async (hash: string) => {
    await WebBrowser.openBrowserAsync(origin + "/login" + hash);
  };
  const button = (label: string, action: () => void, primary = false) => (
    <Button
      fullWidth
      tone={primary ? "primary" : "text"}
      disabled={busy}
      loading={primary && busy}
      label={label}
      onPress={action}
    />
  );
  const oldRows = status.oldFleets?.map((fleet) => (
    <ListRow
      key={fleet.id}
      label={step === "notme" ? gt`Restore your Fleet` : gt`Restore the old Fleet`}
      description={
        step === "notme"
          ? gt`With your passphrase, until ${{ until: date(fleet.until) }}`
          : gt`Can be restored until ${{ until: date(fleet.until) }}`
      }
      onPress={() => {
        setOld(fleet);
        go("restore");
      }}
    />
  ));
  const saveWords = () => {
    setOwn(false);
    setCopied(false);
    setOld(undefined);
    setPhrase(suggestPhrase());
    go("save");
  };
  const saveOwn = () => {
    const value = field.value.trim();
    if (value.length < 15)
      return setError(gt`Too short. Characters missing: ${{ count: 15 - value.length }}.`);
    setOld(undefined);
    setPhrase(value);
    setOwn(true);
    go("check");
  };
  const enter = (value: string, restore?: OldFleet) =>
    void run(async (signal) => {
      await session.switchFleet(
        value,
        restore ? { restore: restore.id } : { kind: own ? "own" : "words" },
        signal,
      );
      if (signal.aborted) return;
      const ask = await phoneKeyQuestion().catch(() => null);
      if (signal.aborted) return;
      setPhrase(restore && !ask ? "" : value);
      if (ask) setFaceId(ask.faceId);
      go(ask ? "question" : restore ? "restored" : "moves");
    });
  const check = () => {
    if (own) {
      if (field.value.trim() !== phrase) return setError(gt`Passphrase doesn’t match. Try again.`);
    } else {
      if (answer.some((a) => !a.trim())) return setError(gt`Fill in both words.`);
      if (answer.some((a, i) => a.trim().toLowerCase() !== phrase.split(" ")[i === 0 ? 1 : 4]))
        return setError(gt`The words don’t match. Check your copy.`);
    }
    enter(phrase);
  };
  const restore = () => {
    if (old && oldPhrase.complete) enter(oldPhrase.value, old);
  };
  const words = phrase.split(" ");
  const [deadline] = useState(() => Date.now() + 30 * 86400000);
  const until = date(deadline);
  const startRecovery = () => {
    setLeak(false);
    go("fresh");
  };
  if (step === "moves")
    return (
      <FleetMoveCode
        initial={phrase || undefined}
        onConsumed={() => setPhrase("")}
        onDone={onDone}
      />
    );
  if (step === "question")
    return (
      <FleetPhoneKeyQuestion
        faceId={faceId}
        passphrase={phrase}
        onDone={() => {
          if (old) setPhrase("");
          go(old ? "restored" : "moves");
        }}
      />
    );
  return (
    <>
      {step === "lost" && (
        <>
          <Heading>{gt`What did you lose?`}</Heading>
          <SettingsSection>
            <ListRow
              label={gt`A device`}
              description={gt`Block it without the passphrase`}
              onPress={() => (devices?.length ? go("device") : void run(() => account("")))}
            />
            <ListRow
              label={gt`My passphrase`}
              description={gt`Set a new one`}
              onPress={() => go("lostphrase")}
            />
            <ListRow
              label={gt`All my devices`}
              description={gt`Unlock Fleet with the passphrase`}
              onPress={onClose}
            />
          </SettingsSection>
          {oldRows?.length ? <SettingsSection>{oldRows}</SettingsSection> : null}
          {button(back, onClose)}
        </>
      )}
      {step === "device" && (
        <>
          <Heading>{gt`Which device?`}</Heading>
          <SettingsSection>
            {devices?.map((d) => (
              <ListRow
                key={d.id}
                label={deviceName(d)}
                description={[
                  d.online
                    ? gt`Online`
                    : d.lastUsed
                      ? gt`Last seen ${{ when: new Date(d.lastUsed).toLocaleString(locale) }}`
                      : gt`Offline`,
                  "ID " + d.id.slice(0, 8),
                ].join(", ")}
                onPress={() => {
                  setDevice(d);
                  go("devask");
                }}
              />
            ))}
          </SettingsSection>
          <Detail>{gt`Unlock Fleet to see the names.`}</Detail>
          {button(back, () => go("lost"))}
        </>
      )}
      {(step === "devask" || step === "blocking") && device && (
        <>
          <Heading>{gt`Block ${{ name: locale.startsWith("pl") && device.kind !== "browser" ? deviceName(device).toLocaleLowerCase(locale) : deviceName(device) }}?`}</Heading>
          <Detail>{gt`This device will lose access to Fleet, Tet and your computers. Data on its disk will stay.`}</Detail>
          {step === "blocking" && <Detail>{gt`Confirm the block on the page that opened.`}</Detail>}
          <Button
            fullWidth
            tone="primary"
            label={gt`Block`}
            onPress={() => {
              go("blocking");
              void account("#block=" + device.id).catch(() =>
                setError(gt`Could not open the sign-in page.`),
              );
            }}
          />
          {button(back, () => go("device"))}
        </>
      )}
      {step === "blocked" && device && (
        <>
          <Heading>{gt`Blocked: ${{ name: deviceName(device) }}`}</Heading>
          {devices?.some((d) => d.kind === "host" && !d.online && d.id !== device.id) && (
            <Detail>{gt`One of your computers is offline. It will block this device when it reconnects.`}</Detail>
          )}
          {device.kind === "host" && (
            <>
              <Text className="font-t3-medium">{gt`Sign it out of other services`}</Text>
              <Detail>{gt`Agents may have left sign-ins to GitHub, model providers and other services on it. This block doesn’t cover them.`}</Detail>
            </>
          )}
          <Text className="font-t3-medium">{gt`Was your Fleet passphrase on it?`}</Text>
          <Detail>{gt`In a note or a photo, for example.`}</Detail>
          {button(gt`No`, onClose)}
          {button(gt`Yes, or not sure`, () => {
            setLeak(true);
            go("fresh");
          })}
          <Detail>{gt`If you find the device, unblock it with your passphrase.`}</Detail>
        </>
      )}
      {step === "lostphrase" && (
        <>
          <Heading>{gt`Set a new passphrase on your phone`}</Heading>
          <Detail>{gt`You need a phone with Face ID or fingerprint turned on for Fleet.`}</Detail>
          <Text>{gt`On the phone, open Settings → Fleet.`}</Text>
          <Text>{gt`Choose Set a new passphrase.`}</Text>
          {button(gt`I don’t have such a phone`, startRecovery)}
          {button(back, () => go("lost"))}
        </>
      )}
      {step === "fresh" && (
        <>
          <Heading>{start}</Heading>
          <Detail>
            {leak
              ? gt`Whoever knows your passphrase may already have the key to your Fleet. Changing the passphrase won’t revoke it.`
              : gt`You can’t open the old Fleet without its passphrase. Conversations and files stay on your computers.`}
          </Detail>
          <Text>{gt`Save a new passphrase.`}</Text>
          <Text>{gt`Enter a code at each computer with agents.`}</Text>
          <Detail>
            {leak
              ? gt`Move your computers right away. Until then, the old passphrase works on them.`
              : gt`Computers work as before until you move them. If you find the old passphrase, you can restore the old Fleet until ${{ until }}.`}
          </Detail>
          <Detail>{gt`Contacts with other people's Tets have to be confirmed again on both sides.`}</Detail>
          {button(start, saveWords, true)}
          {button(back, () => go(leak ? "blocked" : "lost"))}
        </>
      )}
      {step === "save" && (
        <>
          <Heading>{gt`Save your new passphrase`}</Heading>
          <Detail>{gt`You’ll need it to open Fleet on a new device. We can’t recover it.`}</Detail>
          <View className="gap-2 rounded-2xl bg-grouped-card p-4">
            {words.map((word, i) => (
              <Text key={word} className="text-base font-t3-medium">
                {i + 1}. {word}
              </Text>
            ))}
          </View>
          {button(gt`I’ve saved it`, () => go("check"), true)}
          {button(copied ? gt`Copied` : gt({ context: "Fleet recovery action" })`Copy`, () => {
            void copyTextWithHaptic(phrase);
            setCopied(true);
          })}
          {button(gt`Use your own`, () => go("own"))}
          {button(back, () => go("fresh"))}
        </>
      )}
      {step === "own" && (
        <>
          <Heading>{gt`Your own passphrase`}</Heading>
          <Detail>{gt`At least 15 characters. Don’t reuse a password.`}</Detail>
          <FleetPassphraseField phrase={field} disabled={busy} onSubmit={saveOwn} />
          {button(gt({ context: "Fleet recovery action" })`Continue`, saveOwn, true)}
          {button(gt`Use six words`, saveWords)}
        </>
      )}
      {step === "check" && (
        <>
          <Heading>{own ? gt`Repeat your passphrase` : gt`Check your copy`}</Heading>
          <Detail>
            {own ? gt`Enter it from your saved copy.` : gt`Enter two words from your saved copy.`}
          </Detail>
          {own ? (
            <FleetPassphraseField phrase={field} disabled={busy} onSubmit={check} />
          ) : (
            [2, 5].map((number, i) => (
              <AppTextInput
                key={number}
                placeholder={gt`Word ${{ number }}`}
                accessibilityLabel={gt`Word ${{ number }}`}
                value={answer[i]}
                autoCorrect={false}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                editable={!busy}
                className="min-h-[52px] rounded-2xl bg-grouped-card px-4 py-3 text-base"
                onChangeText={(value) => setAnswer((current) => current.with(i, value))}
              />
            ))
          )}
          <Button
            fullWidth
            tone="primary"
            label={start}
            onPress={check}
            disabled={busy}
            loading={busy}
          />
          {button(own ? back : gt`Show passphrase`, () => {
            go(own ? "own" : "save");
            if (own) field.setOwn(phrase);
          })}
        </>
      )}
      {step === "notme" && (
        <>
          <Heading>{gt`Someone has access to your account`}</Heading>
          <Detail>{gt`They can’t move your computers without a code entered at each one.`}</Detail>
          <SettingsSection>
            <ListRow
              label={gt`Change your account password`}
              description={gt`This signs them out`}
              onPress={() => void run(() => account("#password"))}
            />
            {oldRows}
          </SettingsSection>
          {button(back, onClose)}
        </>
      )}
      {step === "restore" && (
        <>
          <Heading>{gt`Restore the old Fleet`}</Heading>
          <Detail>{gt`Its devices come back too. Computers you moved to the new one have to be moved back.`}</Detail>
          <FleetPassphraseField
            label={gt`Old Fleet passphrase`}
            phrase={oldPhrase}
            disabled={busy}
            onSubmit={restore}
          />
          <Button
            fullWidth
            tone="primary"
            label={gt`Restore`}
            onPress={restore}
            disabled={busy || !oldPhrase.complete}
            loading={busy}
          />
          {button(gt`Cancel`, () => (typeof entry === "string" ? go(entry) : onClose()))}
        </>
      )}
      {step === "restored" && (
        <>
          <Heading>{gt`Old Fleet restored.`}</Heading>
          {button(gt({ context: "Fleet recovery action" })`Done`, onDone, true)}
        </>
      )}
      {error && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </Text>
      )}
    </>
  );
}
