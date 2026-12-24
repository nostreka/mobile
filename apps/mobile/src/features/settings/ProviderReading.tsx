import type { UsageLimitSourceSnapshots } from "@t3tools/contracts";
import { remainingPercent, staleLimit } from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react-native";
import { AppText } from "../../components/ui/AppText";
import { usageWindowName } from "../../i18n/providerLabels";
import { useNowMinuteMs } from "../../lib/clock";
import type { ManagedProvider } from "../../nostreka/computerManagement";

export function ProviderReading({
  row,
  sources,
}: {
  row: ManagedProvider;
  sources: UsageLimitSourceSnapshots;
}) {
  const now = useNowMinuteMs();
  const gt = useGT();
  const m = useMessages();
  const direct = row.usageLimits;
  const hub = sources.flatMap((s) => s.accounts).filter((a) => a.driver === row.driver);
  const fromHub = !direct?.windows.length && hub.length > 0;
  const readings = fromHub ? hub.map((a) => a.usageLimits) : direct ? [direct] : [];
  const windows = readings
    .flatMap((r) =>
      r.unavailable || r.needsUsageAccess
        ? []
        : r.windows.filter((w) => !staleLimit(r.checkedAt, w.resetsAt, now)),
    )
    .sort((a, b) => remainingPercent(a) - remainingPercent(b));
  const labels = windows.slice(0, fromHub ? 1 : 2).map((w) =>
    [
      fromHub ? gt`Hub minimum` : null,
      usageWindowName(w.label, m),
      gt({ context: "provider reading" })`${{ remaining: remainingPercent(w) }}% left`,
      w.resetsAt
        ? gt({
            context: "limit reading",
          })`Resets ${{ time: new Date(w.resetsAt).toLocaleString() }}`
        : null,
    ]
      .filter(Boolean)
      .join(" · "),
  );
  return (
    <AppText className="px-4 pb-3 text-sm text-foreground-muted">
      {labels.length ? labels.join("\n") : gt`No current reading`}
    </AppText>
  );
}
