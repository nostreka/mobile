import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useNowMinuteMs } from "../lib/clock";
import { useSavedRemoteConnection } from "../state/use-remote-environment-registry";
import { nostrekaConnectSession, type AuthorizedConnectHost } from "./connectSession";
import { extractRemoteHostSlug } from "./hostRouter";
import { useConnectSession } from "./useConnectSession";

export type RelayLimit = NonNullable<AuthorizedConnectHost["relayLimit"]>;

export function relayLimitEnd({ until }: RelayLimit, now: number, locale: string | undefined) {
  if (until === null) return null;
  const end = new Date(until);
  const today = end.toDateString() === new Date(now).toDateString();
  return end.toLocaleString(locale, {
    timeStyle: "short",
    ...(today ? {} : { dateStyle: "short" }),
  });
}

/** Set while Connect refuses to relay for this computer, so a preview can say so instead of waiting. */
export function useRelayLimit(environmentId: EnvironmentId) {
  const connection = useSavedRemoteConnection(environmentId);
  const { authorizedHosts } = useConnectSession();
  const slug = connection && extractRemoteHostSlug(connection.httpBaseUrl);
  const host = slug
    ? authorizedHosts.find((entry) => extractRemoteHostSlug(entry.httpBaseUrl) === slug)
    : undefined;
  const limit = host?.relayLimit ?? null;
  const now = useNowMinuteMs(limit?.until != null);
  return host && limit && (limit.until === null || limit.until > now)
    ? { hostId: host.hostId, limit, now }
    : null;
}

export function RelayLimitNotice({
  hostId,
  limit,
  now,
  compact = false,
}: NonNullable<ReturnType<typeof useRelayLimit>> & { readonly compact?: boolean }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [busy, setBusy] = useState(false);
  const time = relayLimitEnd(limit, now, locale);
  const retry = () => {
    setBusy(true);
    // A refused attempt updates the limit this notice shows.
    void nostrekaConnectSession
      .retryHost(hostId)
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  return (
    <View className="flex-1 items-center justify-center gap-4 px-6">
      <AppText className="text-center text-sm text-foreground-muted">
        {time === null ? gt`Relay limit reached` : gt`Relay limit reached until ${{ time }}`}
      </AppText>
      {compact ? null : (
        <View className="items-center">
          <Button label={gt`Retry`} tone="secondary" loading={busy} onPress={retry} />
        </View>
      )}
    </View>
  );
}
