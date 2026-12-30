import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { effortName } from "../i18n/providerLabels";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatModelSelectionEffort } from "@t3tools/client-runtime/state/thread-execution";
import type {
  ModelSelection,
  ProviderInstanceId,
  ServerConfig,
  TaskComplexity,
} from "@t3tools/contracts";
import { draftModelPickMatchesThread, formatModelSlugName } from "@t3tools/shared/model";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { uuidv4 } from "../lib/uuid";
import { candidateSelection, conversationTiers, previewTier } from "../state/model-routing";
import { saveMobilePreferences } from "../state/preferences";
import { useAtomCommand } from "../state/use-atom-command";
import { useLandscapeColors } from "./Landscape";
import { nostrekaTetClient } from "./tetClient";
import type { useModelRouting } from "./useModelRouting";

export function AutoModelPicker(props: {
  routing: ReturnType<typeof useModelRouting>;
  config: ServerConfig | null;
  current: ModelSelection;
  lockedProvider?: ProviderInstanceId | undefined;
  onPick: (model: ModelSelection) => void;
  onTier?: (tier: TaskComplexity) => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const select = useSelectWorkspaceDetail();
  const save = useAtomCommand(saveMobilePreferences);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<TaskComplexity>();
  const { top, bottom } = useSafeAreaInsets();
  const { preview, pending } = props.routing;
  const tier = chosen ? previewTier(preview, chosen) : props.routing.tier;
  if (full || (!tier && !pending)) return props.children;
  const winner = tier?.winner;
  const candidates = winner
    ? [winner, ...tier.alternatives.filter((row) => row.modelFamily !== winner.modelFamily)]
    : (tier?.alternatives ?? []);
  const curate = async () => {
    setBusy(true);
    const text = locale.startsWith("pl")
      ? "Sprawdź nasze podłączone harnessy i aktualną politykę routingu modeli narzędziem model_routing, zrób research aktualnych opinii, benchmarków oraz limitów/kosztów w sieci i zaproponuj zaktualizowane tiery routine, standard, complex oraz all_in do mojego zatwierdzenia."
      : "Inspect our connected harnesses and current model routing policy using model_routing, research current reviews, benchmarks and subscription limits on the web, and propose updated routine, standard, complex and all_in tiers for my confirmation.";
    try {
      await nostrekaTetClient.sendTet({ commandId: uuidv4(), text });
    } catch {
      setBusy(false);
      Dialog.alert(gt`Could not send the request to Tet`);
      return;
    }
    setBusy(false);
    if (navigation.isFocused()) select({ name: "Tet", params: undefined });
  };
  return (
    <ScrollView
      style={{ backgroundColor: colors.paper }}
      contentContainerStyle={{
        paddingHorizontal: 20,
        paddingTop: Math.max(top, 24),
        paddingBottom: bottom + 20,
        gap: 12,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text
          style={{ flex: 1, fontSize: 19, fontWeight: "600", color: colors.text }}
        >{gt`Model and reasoning settings`}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Close`}
          onPress={() => navigation.goBack()}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <SymbolView name="xmark" size={18} tintColor={colors.muted} />
        </Pressable>
      </View>
      <View
        style={{
          flexDirection: "row",
          borderRadius: 16,
          backgroundColor: colors.surface,
          padding: 4,
        }}
      >
        {conversationTiers.map((id) => {
          const enabled = preview?.tiers.some((row) => row.enabled && row.complexity === id);
          const selected = id === tier?.complexity;
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: !enabled }}
              disabled={!enabled}
              onPress={() => {
                if (props.onTier) {
                  props.onTier(id);
                  void save({ autoTier: id });
                } else {
                  setChosen(id);
                }
              }}
              style={{
                flex: 1,
                minHeight: 44,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: selected ? colors.selected : undefined,
                borderRadius: 13,
                opacity: enabled ? 1 : 0.45,
              }}
            >
              <Text style={{ color: selected ? colors.accent : colors.text, fontWeight: "600" }}>
                {id === "standard" ? gt`Standard` : id === "complex" ? gt`Complex` : gt`All in`}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {!winner?.available ? (
        <Text style={{ color: colors.muted }}>
          {pending
            ? gt`Choosing a model…`
            : tier?.status === "waiting"
              ? gt`All models in this tier are temporarily unavailable.`
              : tier?.status === "unsatisfiable"
                ? gt`No models meet the requirements for this tier.`
                : gt`No model available`}
        </Text>
      ) : null}
      {tier
        ? candidates.map((row) => {
            const model = candidateSelection(row);
            const provider = props.config?.providers.find(
              (item) => item.instanceId === row.instanceId,
            );
            const entry = provider?.models.find((item) => item.slug === row.model);
            const effort = formatModelSelectionEffort(model, provider?.models);
            const selected = draftModelPickMatchesThread(model, props.current);
            const disabled =
              !row.available || (!!props.lockedProvider && row.instanceId !== props.lockedProvider);
            const reset = row.availableAt
              ? new Date(row.availableAt).toLocaleString(locale, {
                  dateStyle: "short",
                  timeStyle: "short",
                })
              : null;
            const hint = disabled
              ? row.reasonCode === "exhausted"
                ? gt`Limit reached`
                : gt`Unavailable`
              : row.reserve
                ? gt`Session limit nearly reached`
                : null;
            return (
              <Pressable
                key={row.candidateId}
                accessibilityRole="button"
                accessibilityState={{ disabled, selected }}
                disabled={disabled}
                onPress={() => {
                  if (row === winner && props.onTier) props.onTier(tier.complexity);
                  else props.onPick(model);
                  navigation.goBack();
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  minHeight: 62,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  borderRadius: 18,
                  backgroundColor: selected ? colors.surface : colors.quiet,
                }}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <Text
                    style={{
                      color: disabled ? colors.muted : colors.text,
                      fontSize: 16,
                      fontWeight: "600",
                    }}
                  >
                    {entry?.name ?? formatModelSlugName(row.model)}
                  </Text>
                  <Text style={{ color: colors.muted, fontSize: 13 }}>
                    {[
                      row === winner ? gt`Auto` : null,
                      effort && effortName(effort, m),
                      row.harness,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {hint ? (
                    <Text style={{ color: colors.question, fontSize: 13 }}>
                      {[hint, disabled && reset ? gt`Resets ${{ reset }}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  ) : null}
                </View>
                {selected ? (
                  <SymbolView name="checkmark" size={18} tintColor={colors.accent} />
                ) : null}
              </Pressable>
            );
          })
        : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => setFull(true)}
        style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10 }}
      >
        <SymbolView name="slider.horizontal.3" size={19} tintColor={colors.muted} />
        <Text
          style={{ color: colors.text, fontSize: 16, flex: 1 }}
        >{gt`All models & options`}</Text>
        <SymbolView name="chevron.right" size={15} tintColor={colors.muted} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void curate()}
        style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10 }}
      >
        <SymbolView name="bubble.left" size={19} tintColor={colors.accent} />
        <Text
          style={{ color: colors.accent, fontSize: 16, flex: 1 }}
        >{gt`Update models with Tet`}</Text>
      </Pressable>
    </ScrollView>
  );
}
