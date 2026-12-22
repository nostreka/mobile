import { RegistryContext } from "@effect/atom-react";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { use, useEffect, useEffectEvent, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { Sheet } from "../components/ui/Sheet";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { serverEnvironment } from "../state/server";
import { nostrekaConnectSession } from "./connectSession";
import { nostrekaHostRouter } from "./hostRouter";
import { useLandscapeColors } from "./Landscape";
import type { HostLoad } from "./remoteClient";

const TIMEOUT_MS = 12_000;
// An older sample, or one from a skewed host clock, does not describe the load now.
const FRESH_MS = 30_000;

export function ComputerPicker({
  choices,
  selected,
  onPick,
  onClose,
}: {
  choices: readonly { environmentId: EnvironmentId; environmentLabel: string }[];
  selected: EnvironmentId | null;
  onPick: (environmentId: EnvironmentId) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const registry = use(RegistryContext);
  const [loads, setLoads] = useState<ReadonlyMap<EnvironmentId, HostLoad | null>>(new Map());

  const read = async (environmentId: EnvironmentId, signal: AbortSignal) => {
    const granted = nostrekaConnectSession
      .getSnapshot()
      .authorizedHosts.find((host) => host.online && host.environmentId === environmentId);
    if (granted) return nostrekaHostRouter.hostLoad(granted.hostId, signal);
    const result = await executeAtomQuery(
      registry,
      serverEnvironment.hostResources({ environmentId, input: {} }),
      { signal, reportFailure: false, reportDefect: false },
    );
    return AsyncResult.isSuccess(result) ? result.value : null;
  };
  const readAll = useEffectEvent((signal: AbortSignal) => {
    for (const { environmentId } of choices) {
      void read(environmentId, signal)
        .catch(() => null)
        .then((load) => {
          if (load && Math.abs(Date.now() - load.sampledAt) > FRESH_MS) return null;
          return load;
        })
        .then((load) => setLoads((current) => new Map(current).set(environmentId, load)));
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each opening reads every computer once; closing drops the reads still in flight
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    readAll(controller.signal);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const usage = (load: HostLoad) => {
    const percent = (value: number) =>
      value.toLocaleString(locale, { style: "percent", maximumFractionDigits: 0 });
    const gigabytes = (bytes: number) =>
      (bytes / 2 ** 30).toLocaleString(locale, { maximumFractionDigits: 1 });
    const used = load.totalMemoryBytes - load.availableMemoryBytes;
    return [
      load.cpuUtilization === null ? null : gt`CPU ${{ cpu: percent(load.cpuUtilization) }}`,
      gt`RAM ${{ memory: percent(used / load.totalMemoryBytes) }} (${{ used: gigabytes(used) }} / ${{ total: gigabytes(load.totalMemoryBytes) }} GB)`,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  return (
    <Sheet title={gt`Computer`} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16, gap: 8 }}
      >
        {choices.map(({ environmentId, environmentLabel }) => {
          const load = loads.get(environmentId);
          const checked = environmentId === selected;
          return (
            <Pressable
              key={environmentId}
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              onPress={() => onPick(environmentId)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                minHeight: 62,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 18,
                backgroundColor: checked ? colors.surface : colors.quiet,
              }}
            >
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
                  {environmentLabel}
                </Text>
                <Text style={{ color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] }}>
                  {load ? usage(load) : load === null ? gt`No reading` : gt`Checking load…`}
                </Text>
              </View>
              {checked ? <SymbolView name="checkmark" size={18} tintColor={colors.accent} /> : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}
