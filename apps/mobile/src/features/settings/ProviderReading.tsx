import { useAtomValue } from "@effect/atom-react";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts";
import { remainingPercent, providerLimitWindows } from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react-native";
import { AppText } from "../../components/ui/AppText";
import { usageWindowName } from "../../i18n/providerLabels";
import { useNowMinuteMs } from "../../lib/clock";
import type { ManagedProvider } from "../../nostreka/computerManagement";
import { environmentPresentations } from "../../state/presentation";
import { useConnectSession } from "../../nostreka/useConnectSession";
import { useQuotaLabel } from "../usage/UsageLimitsSection";

export function ProviderReading({
  hostId,
  row,
  sources,
}: {
  hostId: string;
  row: ManagedProvider;
  sources: UsageLimitSourceSnapshots;
}) {
  const now = useNowMinuteMs();
  const gt = useGT();
  const m = useMessages();
  const quotaLabel = useQuotaLabel();
  const { authorizedHosts } = useConnectSession();
  const id = authorizedHosts.find((host) => host.hostId === hostId && host.online)?.environmentId;
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const host = id ? presentations.get(id) : undefined;
  const providers =
    host?.connection.phase === "connected" ? host.serverConfig?.providers : undefined;
  const windows = providerLimitWindows(row, providers ?? [], sources, now);
  if (!windows.length) return null;
  const labels = windows
    .sort((a, b) => remainingPercent(a) - remainingPercent(b))
    .slice(0, 2)
    .map((w) =>
      [
        usageWindowName(w.label, m),
        quotaLabel(w),
        w.resetsAt
          ? gt({
              context: "limit reading",
            })`Resets ${{ time: new Date(w.resetsAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) }}`
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
    );
  return <AppText className="px-4 pb-3 text-sm text-foreground-muted">{labels.join("\n")}</AppText>;
}
