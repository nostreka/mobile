import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { useLandscapeColors } from "./Landscape";
import { callStatus } from "./reminders";
import { Heading, Row, TetPage, useTetRead } from "./TetPage";
import { nostrekaTetClient as tet } from "./tetClient";

interface ModelChoice {
  readonly instanceId: string;
  readonly model: string;
}

interface TetModelSettings {
  /** Null follows the automatic model. */
  readonly choice: ModelChoice | null;
  readonly available: boolean;
  readonly automatic: { readonly provider: string; readonly name: string } | null;
  readonly providers: ReadonlyArray<{
    readonly instanceId: string;
    readonly name: string;
    readonly models: ReadonlyArray<{ readonly model: string; readonly name: string }>;
  }>;
}

const read = (signal: AbortSignal) =>
  tet.call<TetModelSettings>("tetModel", "personal", {}, signal);

function ModelRow({
  title,
  subtitle,
  checked,
  disabled,
  onPress,
}: {
  title: string;
  subtitle?: string | undefined;
  checked: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 48,
        paddingVertical: 10,
        borderBottomColor: colors.line,
        borderBottomWidth: 1,
      }}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: colors.text, fontSize: 16 }}>{title}</Text>
        {subtitle ? <Text style={{ color: colors.muted, fontSize: 13 }}>{subtitle}</Text> : null}
      </View>
      {checked ? <SymbolView name="checkmark" size={18} tintColor={colors.accent} /> : null}
    </Pressable>
  );
}

export function TetModelScreen() {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { data, error, status } = useTetRead(read);
  const [saved, setSaved] = useState<{ from: TetModelSettings; settings: TetModelSettings }>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const settings = saved?.from === data ? saved?.settings : data;
  const pick = async (choice: ModelChoice | null) => {
    if (!data) return;
    setBusy(true);
    setFailed(false);
    try {
      setSaved({ from: data, settings: await tet.call("tetModel", "personal", { choice }) });
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };
  const refused = callStatus(error);
  const choice = settings?.choice;
  return (
    <TetPage title={gt`Tet’s model`}>
      {refused && refused >= 400 && refused < 500 ? (
        <Text style={{ color: colors.muted }}>
          {gt`Update your Tet home to choose its model here.`}
        </Text>
      ) : (
        status
      )}
      {settings ? (
        <>
          <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
            {gt`Tet uses it for everything: conversation, memory, ideas and background work. A change applies from your next message.`}
          </Text>
          {failed ? (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {gt`Could not save the model. Try again.`}
            </Text>
          ) : null}
          {settings.providers.length === 0 ? (
            <Text style={{ color: colors.text }}>
              {gt`Sign in to Codex, Claude Code or Antigravity on Tet’s host.`}
            </Text>
          ) : !settings.available ? (
            <Text style={{ color: colors.danger }}>
              {gt`Tet can’t answer on this model now. Choose another one or sign in to its provider.`}
            </Text>
          ) : null}
          <Row title={gt`Token usage`} onPress={() => navigation.navigate("TetUsage")} />
          <View accessibilityRole="radiogroup">
            <ModelRow
              title={gt({ context: "model choice" })`Automatic`}
              subtitle={
                settings.automatic
                  ? `${settings.automatic.name} · ${settings.automatic.provider}`
                  : undefined
              }
              checked={!choice}
              disabled={busy}
              onPress={() => void pick(null)}
            />
            {choice && !settings.available ? (
              <ModelRow
                title={choice.model}
                subtitle={gt({ context: "model" })`Unavailable`}
                checked
                disabled
                onPress={() => {}}
              />
            ) : null}
            {settings.providers.map(({ instanceId, name, models }) => (
              <View key={instanceId} style={{ paddingTop: 8 }}>
                <Heading>{name}</Heading>
                {models.map((entry) => (
                  <ModelRow
                    key={entry.model}
                    title={entry.name}
                    checked={choice?.instanceId === instanceId && choice.model === entry.model}
                    disabled={busy}
                    onPress={() => void pick({ instanceId, model: entry.model })}
                  />
                ))}
              </View>
            ))}
          </View>
        </>
      ) : null}
    </TetPage>
  );
}
