import { useAtomValue } from "@effect/atom-react";
import { CLOUD_SPEECH_PROVIDER_NAMES, type CloudSpeechProvider } from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { ListActionRow as Action } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Progress } from "../../components/ui/Progress";
import type {
  ComputerDictationSettings,
  ComputerManagement,
} from "../../nostreka/computerManagement";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { localVoiceTranscriberAtom } from "../voice-input/VoiceInputProvider";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { Field, LinkRow, Waiting, useComputerAction, useComputerRead } from "./computerSettings";
import { languageLabel } from "./VoiceModelSection";

const KEY_PAGES: Record<CloudSpeechProvider, string> = {
  openai: "https://platform.openai.com/api-keys",
  xai: "https://console.x.ai",
  openrouter: "https://openrouter.ai/keys",
  elevenlabs: "https://elevenlabs.io/app/settings/api-keys",
};
const PROVIDERS = Object.keys(KEY_PAGES) as CloudSpeechProvider[];
const LANGUAGES =
  "ar bg ca cs da de el en es fa fi fr hi hr hu id it ja ko mk ms nl no pl pt ro ru sk sv th tr uk ur vi zh".split(
    " ",
  );

type Run = ReturnType<typeof useComputerAction>["run"];
type SectionProps = {
  readonly panel: ComputerManagement;
  readonly state: ComputerDictationSettings;
  readonly prefer: string;
  readonly busy: boolean;
  readonly run: Run;
};

/** What this computer turns speech into text with, for every phone and browser that dictates to it. */
export function ComputerDictation({ panel }: { panel: ComputerManagement }) {
  const gt = useGT();
  const locale = useLocale();
  const prefer = locale.toLowerCase().split("-")[0]!;
  const query = useComputerRead(panel, () => panel.request("dictation.state", { prefer }));
  const { busy, run } = useComputerAction(panel, query.reload);
  const [picked, pick] = useState<"local" | "online">();
  const { data: state } = query;
  const poll = useEffectEvent(query.reload);
  const downloading = state?.model.state === "downloading" || state?.model.state === "verifying";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows a download running on the computer
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => poll(), 1_000);
    return () => clearInterval(timer);
  }, [downloading]);
  if (!state) return <Waiting {...query} />;
  const method = picked ?? (state.engine && (state.engine === "local" ? "local" : "online"));
  const section = { panel, state, prefer, busy, run };
  return (
    <>
      <SettingsSection
        title={gt`How should dictation work on this computer?`}
        footer={gt`Using Wispr Flow or a similar app? It types into the message box by itself, so you don’t need to set anything up here.`}
      >
        <ListChoiceRow
          label={gt`Local model`}
          description={gt`One download, no account. The recording stays on your computers.`}
          selected={method === "local"}
          onPress={() => pick("local")}
        />
        <ListChoiceRow
          label={gt`Online service`}
          description={gt`Uses your own key. The recording goes to the company you pick.`}
          selected={method === "online"}
          separated
          onPress={() => pick("online")}
        />
      </SettingsSection>
      {method === "local" ? <LocalModel {...section} /> : null}
      {method === "online" ? <OnlineService {...section} /> : null}
      <OnThisPhone />
      <SettingsSection
        title={gt`Language`}
        footer={gt`A set language helps with short recordings. The local model may need another download for it.`}
      >
        {[
          { code: "auto", label: gt`Detect automatically` },
          ...LANGUAGES.map((code) => ({ code, label: languageLabel(code, locale) })).sort((a, b) =>
            a.label.localeCompare(b.label, locale),
          ),
        ].map(({ code, label }, index) => (
          <ListChoiceRow
            key={code}
            label={label}
            selected={code === state.language}
            separated={index > 0}
            disabled={busy}
            onPress={() => {
              if (code !== state.language)
                void run(() => panel.request("dictation.choose", { language: code, prefer }));
            }}
          />
        ))}
      </SettingsSection>
    </>
  );
}

function LocalModel({ panel, state, prefer, busy, run }: SectionProps) {
  const gt = useGT();
  const { engine, model } = state;
  const size = formatBytes(model.size);
  if (model.state === "downloading" || model.state === "verifying") {
    const done = model.downloaded ?? 0;
    return (
      <SettingsSection title={model.name}>
        <View className="gap-3 bg-grouped-card px-4 py-3">
          <AppText className="text-sm text-foreground-muted">
            {model.state === "verifying"
              ? gt`Checking the download…`
              : gt`Downloading: ${{ done: formatBytes(done) }} of ${{ size }}. You can leave this open or close it.`}
          </AppText>
          <Progress
            label={gt`Download progress`}
            percent={
              model.state === "verifying" ? undefined : Math.floor((done / model.size) * 100)
            }
          />
        </View>
        <Action
          label={gt`Cancel download`}
          disabled={busy}
          onPress={() => void run(() => panel.request("dictation.cancel", { prefer }))}
        />
      </SettingsSection>
    );
  }
  if (model.state === "installed")
    return (
      <SettingsSection title={model.name}>
        {engine === "local" ? (
          <ListRowLayout label={gt`Ready`} detail={size} />
        ) : (
          <Action
            label={gt`Use the local model`}
            disabled={busy}
            onPress={() =>
              void run(() => panel.request("dictation.choose", { engine: "local", prefer }))
            }
          />
        )}
        <Action
          label={gt`Remove from this computer`}
          tone="danger"
          disabled={busy}
          onPress={() => void run(() => panel.request("dictation.remove", { prefer }))}
        />
      </SettingsSection>
    );
  return (
    <SettingsSection
      title={model.name}
      footer={
        model.failed
          ? gt`The download didn’t finish. Try again and it continues where it stopped.`
          : undefined
      }
    >
      <Action
        icon="tray.and.arrow.down"
        label={gt`Download ${{ size }}`}
        disabled={busy}
        onPress={() =>
          void run(async () => {
            await panel.request("dictation.choose", { engine: "local", prefer });
            await panel.request("dictation.download", { prefer });
          })
        }
      />
    </SettingsSection>
  );
}

function OnlineService({ panel, state, prefer, busy, run }: SectionProps) {
  const gt = useGT();
  const [provider, setProvider] = useState<CloudSpeechProvider>(
    state.engine && state.engine !== "local"
      ? state.engine
      : (PROVIDERS.find((id) => state.keys[id]) ?? "openai"),
  );
  const [replacing, replace] = useState(false);
  const [key, setKey] = useState("");
  const name = CLOUD_SPEECH_PROVIDER_NAMES[provider];
  const value = key.trim();
  const save = () => {
    if (!value) return;
    void run(async () => {
      await panel.request("dictation.setKey", { provider, key: value });
      setKey("");
      replace(false);
      await panel.request("dictation.choose", { engine: provider, prefer });
    });
  };
  return (
    <>
      <SettingsSection title={gt`Service`}>
        {PROVIDERS.map((id, index) => (
          <ListChoiceRow
            key={id}
            label={CLOUD_SPEECH_PROVIDER_NAMES[id]}
            selected={id === provider}
            separated={index > 0}
            disabled={busy}
            onPress={() => {
              setProvider(id);
              setKey("");
              replace(false);
            }}
          />
        ))}
      </SettingsSection>
      {state.keys[provider] && !replacing ? (
        <SettingsSection
          footer={
            state.engine === provider
              ? gt`Ready. Recordings go to ${{ provider: name }}.`
              : undefined
          }
        >
          {state.engine === provider ? null : (
            <Action
              label={gt`Use ${{ provider: name }}`}
              disabled={busy}
              onPress={() =>
                void run(() => panel.request("dictation.choose", { engine: provider, prefer }))
              }
            />
          )}
          <Action label={gt`Replace key`} disabled={busy} onPress={() => replace(true)} />
          <Action
            label={gt`Remove key`}
            tone="danger"
            disabled={busy}
            onPress={() =>
              void run(() => panel.request("dictation.setKey", { provider, key: null }))
            }
          />
        </SettingsSection>
      ) : (
        <SettingsSection footer={gt`The key stays on this computer and is never shown again.`}>
          <Field
            label={gt`API key`}
            secureTextEntry
            autoComplete="off"
            value={key}
            editable={!busy}
            onChangeText={setKey}
            onSubmitEditing={save}
          />
          <Action
            label={gt`Use ${{ provider: name }}`}
            disabled={!value}
            loading={busy}
            onPress={save}
          />
          <LinkRow label={gt`Get a key`} url={KEY_PAGES[provider]} />
        </SettingsSection>
      )}
    </>
  );
}

/** The other way to dictate, for someone who came here from the microphone and wants none of the above. */
function OnThisPhone() {
  const gt = useGT();
  const transcriber = useAtomValue(localVoiceTranscriberAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  if (!AsyncResult.isSuccess(preferences)) return null;
  const dictateOnPhone = preferences.value.dictateOnPhone === true;
  if (!dictateOnPhone && (transcriber === null || transcriber === "checking")) return null;
  return (
    <SettingsSection>
      <SettingsSwitchRow
        label={gt`Transcribe on this phone instead`}
        subtitle={gt`Applies to every computer. You can change it in Voice settings.`}
        value={dictateOnPhone}
        disabled={preferences.waiting}
        onValueChange={(next) => void save({ dictateOnPhone: next })}
      />
    </SettingsSection>
  );
}
