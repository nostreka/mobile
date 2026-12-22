import { RegistryContext } from "@effect/atom-react";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { use, useEffect, useState } from "react";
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

type Choice = { environmentId: EnvironmentId; environmentLabel: string };

/** Undefined while reading, null without an answer. Each row reads once when it appears. */
function useHostLoad(environmentId: EnvironmentId) {
  const registry = use(RegistryContext);
  const [load, setLoad] = useState<HostLoad | null | undefined>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the computer while its row is shown
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let shown = true;
    const settle = (reading: HostLoad | null) => {
      if (!shown) return;
      const fresh = reading && Math.abs(Date.now() - reading.sampledAt) <= FRESH_MS;
      setLoad(fresh ? reading : null);
    };
    const timer = setTimeout(() => {
      controller.abort();
      settle(null);
    }, TIMEOUT_MS);
    const read = async () => {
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
    void read()
      .then(settle, () => settle(null))
      .finally(() => clearTimeout(timer));
    return () => {
      shown = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [environmentId, registry]);
  return load;
}

function ComputerRow({
  choice: { environmentId, environmentLabel },
  checked,
  onPick,
}: {
  choice: Choice;
  checked: boolean;
  onPick: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const load = useHostLoad(environmentId);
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
    <Pressable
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
}

export function ComputerPicker({
  choices,
  selected,
  onPick,
  onClose,
}: {
  choices: readonly Choice[];
  selected: EnvironmentId | null;
  onPick: (environmentId: EnvironmentId) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  return (
    <Sheet title={gt`Computer`} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16, gap: 8 }}
      >
        {choices.map((choice) => (
          <ComputerRow
            key={choice.environmentId}
            choice={choice}
            checked={choice.environmentId === selected}
            onPick={onPick}
          />
        ))}
      </ScrollView>
    </Sheet>
  );
}
