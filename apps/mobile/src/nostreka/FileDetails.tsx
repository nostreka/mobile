import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { fileNoticeLabel, type FileState } from "./fileState";
import { useTimeLabel } from "./useTimeLabel";

export type FileSender =
  | { readonly kind: "you" | "agent" | "helper" }
  | { readonly kind: "named"; readonly name: string };

export interface FileSource {
  readonly sender: FileSender;
  readonly at: string | number;
}

function SentBy({ source }: { source: FileSource }) {
  const gt = useGT();
  const { sender } = source;
  const time = useTimeLabel(source.at);
  return (
    <Text className="text-sm text-foreground-muted">
      {sender.kind === "named"
        ? gt`Sent by ${{ name: sender.name }} · ${{ time }}`
        : sender.kind === "you"
          ? gt`Sent by you · ${{ time }}`
          : sender.kind === "helper"
            ? gt`Sent by Tet’s helper · ${{ time }}`
            : gt`Sent by the agent · ${{ time }}`}
    </Text>
  );
}

function StateLine({ icon, label }: { icon: AppSymbolName; label: string }) {
  return (
    <View className="flex-row items-center gap-2">
      <SymbolView name={icon} size={14} tintColorClassName="accent-foreground-muted" />
      <Text className="min-w-0 flex-1 text-sm text-foreground">{label}</Text>
    </View>
  );
}

/** Under the reader's title: who sent this version, whether it is saved and whether a newer one exists. */
export function FileDetails({
  state,
  source,
  retry,
  onOpenNewer,
}: {
  state: FileState;
  retry?: React.ReactNode;
  source?: FileSource | undefined;
  /** Set when the newer version is among the files at hand. */
  onOpenNewer?: (() => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { notice, newer, saved } = state;
  if (!source && !notice && !saved) return null;
  return (
    <View className="gap-1.5 border-b border-border bg-sheet px-4 py-2.5">
      {source ? <SentBy source={source} /> : null}
      {saved ? <StateLine icon="checkmark.circle" label={gt`Saved in Files`} /> : null}
      {notice === "missing" ? (
        <StateLine icon="exclamationmark.triangle" label={gt`This version is unavailable`} />
      ) : null}
      {notice === "pending" || notice === "failed" || notice === "conflict" ? (
        <StateLine
          icon={notice === "pending" ? "clock" : "exclamationmark.triangle"}
          label={fileNoticeLabel(notice, messages)}
        />
      ) : null}
      {notice === "failed" ? retry : null}
      {newer ? (
        <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <View className="min-w-44 flex-1">
            <StateLine icon="info.circle" label={fileNoticeLabel("newer", messages)} />
          </View>
          {onOpenNewer ? (
            <Button size="compact" label={gt`Open newer version`} onPress={onOpenNewer} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Says that a link leads to a file on a computer, which nobody sent. */
export function useLiveFileLabel(computer: string | null) {
  const gt = useGT();
  return computer === null
    ? gt`File on a computer, not a copy in this conversation`
    : gt`File on ${{ computer }}, not a copy in this conversation`;
}

export function LiveFileNote({
  computer,
  onAsk,
}: {
  computer: string | null;
  onAsk?: (() => void) | undefined;
}) {
  const gt = useGT();
  const label = useLiveFileLabel(computer);
  return (
    <View className="border-b border-border bg-sheet px-4 py-2.5">
      <StateLine icon="desktopcomputer" label={label} />
      {onAsk ? (
        <Button
          size="compact"
          tone="text"
          label={gt`Ask the agent to attach this file`}
          onPress={onAsk}
        />
      ) : null}
    </View>
  );
}
