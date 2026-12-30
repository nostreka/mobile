import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { PierreEntryIcon } from "../components/PierreEntryIcon";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { fileNoticeLabel, fileTypeLabel, fileVersionLabel, type FileState } from "./fileState";

/** A document somebody sent: its icon, name, and a quiet line with its type, version and state. */
export function FileCard({
  file,
  state,
  disabled = false,
  busy = false,
  onPress,
  onLongPress,
  children,
}: {
  file: { name: string; mimeType: string; version?: number | string | undefined };
  state: FileState;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  /** A control of its own at the end of the card. */
  children?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const missing = state.notice === "missing";
  const blocked = disabled || busy || missing;
  const details = [
    fileTypeLabel(file, messages),
    ...(file.version === undefined ? [] : [fileVersionLabel(file.version)]),
    ...(state.notice ? [fileNoticeLabel(state.notice, messages)] : []),
  ];
  return (
    <View className="min-w-0 flex-row items-center overflow-hidden rounded-xl border border-border bg-card">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          missing ? file.name : gt`Open ${{ name: file.name }}`,
          ...details,
        ].join(", ")}
        accessibilityState={{ disabled: blocked, busy }}
        disabled={blocked}
        className="min-w-0 flex-1 flex-row items-center gap-3 p-3 active:bg-subtle"
        onPress={onPress}
        onLongPress={onLongPress}
      >
        <View className="h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-subtle">
          {busy ? (
            <AppActivityIndicator size="small" />
          ) : (
            <PierreEntryIcon path={file.name} kind="file" size={26} />
          )}
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <Text className="font-t3-medium text-sm text-foreground" numberOfLines={2}>
            {file.name}
          </Text>
          <Text className="text-xs text-foreground-muted" numberOfLines={2}>
            {details.join(" · ")}
          </Text>
        </View>
        {missing ? null : (
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        )}
      </Pressable>
      {missing ? null : children}
    </View>
  );
}
