import { useAtom } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useCallback, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { Menu } from "../components/ui/Menu";
import { FileReader, useLoadedDocument } from "../features/files/FileReader";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { fileVersionLabel } from "./fileState";
import { useTetRead } from "./TetPage";
import { entryOf, isDelivered, type FileHistory } from "./fileHistory";
import {
  nameOf,
  selectionKey,
  toggleSelected,
  type CollectionEntry,
  type FileMatch,
} from "./spaceCollection";
import { loadCollectionFile } from "./spaceFileSource";
import { fileSelectionAtom, useMatchReason, usePlaceLabel } from "./SpaceFileRows";
import { nostrekaTetClient as tet } from "./tetClient";
import { useOpenTetLink } from "./useOpenTetLink";

/** A file from the Files of a Space. Back returns to the list as it was. */
export function SpaceFileScreen({
  route,
}: StaticScreenProps<{
  entry: CollectionEntry;
  selectionId?: string;
  /** Opens this version instead of the current one. */
  revisionId?: string | undefined;
  /** Says that it is a copy living on its own. */
  copy?: string | undefined;
}>) {
  const { entry } = route.params;
  const [revisionId, setRevisionId] = useState(route.params.revisionId ?? entry.revisionId);
  const history = useTetRead(
    useCallback(
      async (signal: AbortSignal) =>
        isDelivered(entry) && entry.currentRevisionId && entry.versions.length < 2
          ? tet.call<FileHistory>(
              "fileHistory",
              entry.spaceId,
              { id: entry.itemId, revisionId: entry.revisionId },
              signal,
            )
          : null,
      [entry],
    ),
  );
  const known =
    history.data && isDelivered(entry)
      ? { ...entryOf(entry, history.data), currentRevisionId: history.data.currentRevisionId }
      : entry;
  return (
    <Reader
      key={revisionId}
      entry={known}
      revisionId={revisionId}
      // Only the version that the search read holds the passage.
      passage={
        entry.match?.kind === "content" && revisionId === entry.revisionId ? entry.match : undefined
      }
      onSelect={setRevisionId}
      selectionId={route.params.selectionId}
      copy={route.params.copy}
    />
  );
}

function Reader({
  entry,
  revisionId,
  passage,
  onSelect,
  selectionId,
  copy,
}: {
  selectionId: string | undefined;
  copy: string | undefined;
  entry: CollectionEntry;
  revisionId: string;
  passage: FileMatch | undefined;
  onSelect: (revisionId: string) => void;
}) {
  const { spaceId } = entry;
  const name = nameOf(entry, revisionId);
  const gt = useGT();
  const [picked, setPicked] = useAtom(fileSelectionAtom(selectionId ?? ""));
  const shown = {
    ...entry,
    name,
    revisionId,
    currentRevisionId: entry.currentRevisionId ?? entry.revisionId,
  };
  const placeLabel = usePlaceLabel();
  const quote = useMatchReason(passage, name);
  const { catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  // The computer whose rules the links and images of a Markdown file follow.
  const environmentId = catalog ? EnvironmentId.make(catalog.homeEnvironmentId) : null;
  // The library tells the type of a file only together with its bytes.
  const [mimeType, setMimeType] = useState(entry.source === "folder" ? entry.file.mime : "");
  const { attachment, document } = useLoadedDocument(
    { id: `${entry.key}:${revisionId}`, name, mimeType },
    environmentId,
    async (signal) => {
      const { copy, mime } = await loadCollectionFile(entry, revisionId, signal);
      if (!signal.aborted) setMimeType(mime);
      return copy;
    },
  );
  const openLink = useOpenTetLink(
    spaceId,
    entry.source === "folder"
      ? entry.file.path
      : entry.source === "document"
        ? entry.path
        : undefined,
  );
  return (
    <FileReader
      // The type decides at the start whether the system's viewer opens over the page.
      key={mimeType}
      file={{ name, mimeType }}
      subtitle={placeLabel(entry)}
      page={passage?.page}
      imageOnPage={!!passage?.ocr}
      details={
        <>
          {copy ? <Text className="bg-sheet px-4 py-2 text-sm text-foreground">{copy}</Text> : null}
          {entry.source === "library" && entry.versions.length > 1 ? (
            <Versions
              versions={entry.versions}
              shown={revisionId}
              current={entry.currentRevisionId ?? entry.revisionId}
              onSelect={onSelect}
            />
          ) : null}
          {entry.source === "library" &&
          entry.versions.length === 1 &&
          (((entry.versionCount ?? 0) > 1 && entry.versions[0]?.version !== undefined) ||
            shown.currentRevisionId !== revisionId) ? (
            <Text className="bg-sheet px-4 py-2 text-sm text-foreground">
              {entry.versions[0]?.version !== undefined
                ? fileVersionLabel(entry.versions[0].version)
                : gt`Earlier version`}
            </Text>
          ) : null}
          {quote ? (
            <Text numberOfLines={2} className="bg-sheet px-4 py-2 text-sm text-foreground-muted">
              {quote}
            </Text>
          ) : null}
          {passage?.ocr ? (
            <Text className="bg-sheet px-4 pb-2 text-sm text-foreground">
              {passage.ocr === "uncertain"
                ? gt`This text was recognized from an image (OCR) and parts of it are uncertain. Check dates and numbers in the original below.`
                : gt`This text was recognized from an image (OCR). Check dates and numbers in the original below.`}
            </Text>
          ) : null}
          {selectionId && catalog?.fileSearchVersion === 1 ? (
            <View className="min-h-11 flex-row items-center bg-sheet px-4">
              <Button
                label={
                  picked?.has(selectionKey(shown))
                    ? gt`Deselect this version`
                    : gt`Select this version`
                }
                onPress={() => setPicked((before) => toggleSelected(before, shown))}
              />
            </View>
          ) : null}
        </>
      }
      document={document}
      nativeSource={attachment && { attachment }}
      environmentId={environmentId}
      onOpenLink={(href) => void openLink(href)}
    />
  );
}

function Versions({
  versions,
  shown,
  current,
  onSelect,
}: {
  versions: Extract<CollectionEntry, { source: "library" }>["versions"];
  shown: string;
  current: string;
  onSelect: (revisionId: string) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const labelOf = ({ id, createdAt, version }: (typeof versions)[number]) =>
    [
      ...(version === undefined ? [] : [fileVersionLabel(version)]),
      new Date(createdAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }),
      ...(id === current ? [gt({ context: "the newest version of a file" })`Current`] : []),
    ].join(" · ");
  const version = versions.find(({ id }) => id === shown);
  const label = version ? labelOf(version) : gt`Versions: ${{ count: versions.length }}`;
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-x-3 border-b border-border bg-sheet px-4 py-1.5">
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Choose a version. Shown now: ${{ version: label }}`}
        actions={versions.map((row) => ({
          id: row.id,
          title: labelOf(row),
          state: row.id === shown ? ("on" as const) : ("off" as const),
        }))}
        onPressAction={({ nativeEvent }) => onSelect(nativeEvent.event)}
      >
        <View className="min-h-11 flex-row items-center gap-2">
          <Text className="shrink text-sm text-foreground">{label}</Text>
          <SymbolView name="chevron.down" size={12} tintColorClassName="accent-foreground-muted" />
        </View>
      </Menu>
      {shown === current ? null : (
        <Button
          size="compact"
          label={gt({ context: "verb, opens the newest version of a file" })`Open current`}
          onPress={() => onSelect(current)}
        />
      )}
    </View>
  );
}
