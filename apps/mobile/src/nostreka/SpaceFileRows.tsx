import { Atom } from "effect/reactivity";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { Image } from "expo-image";
import { part, plural, useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { displaySpaceName } from "../i18n/spaceName";
import { useHardwareBack } from "../lib/backHandler";
import { Dock } from "./Dock";
import { fileVersionLabel } from "./fileState";
import { useFileThumbnail } from "./fileThumbnails";
import { useLandscapeColors } from "./Landscape";
import { useOpenPassage } from "./TetHistory";
import type { CollectionEntry, FileMatch, FileSelection } from "./spaceCollection";
import type { SpaceFolder } from "./spaceFiles";
import { useFileDetails } from "./SpaceFileSheets";
import { Action, DockIcon, targetSize } from "./TetControls";
import { useThreadSpaces } from "./useReading";

export const fileSelectionAtom = Atom.family((id: string) =>
  Atom.make<FileSelection | null>(null).pipe(Atom.withLabel(`file-selection:${id}`)),
);

export function IconMenu({
  label,
  icon,
  items,
}: {
  label: string;
  icon: "plus" | "ellipsis" | "slider.horizontal.3";
  items: ReadonlyArray<AppBarMenuItem>;
}) {
  const colors = useLandscapeColors();
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      actions={menuActionsFromAppBarItems(items)}
      onPressAction={({ nativeEvent }) => findAppBarMenuItem(items, nativeEvent.event)?.onPress()}
    >
      <View
        style={{
          width: targetSize,
          height: targetSize,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <SymbolView name={icon} size={18} tintColor={colors.text} />
      </View>
    </Menu>
  );
}

/** Where a file is: its folder, its project, or a conversation. */
export function usePlaceLabel() {
  const gt = useGT();
  const { findSpace } = useThreadSpaces();
  /** The folders of `within` need no name of their Space. */
  return (entry: CollectionEntry, within?: string) => {
    if (entry.source === "library" && entry.fromConversation && within === entry.spaceId)
      return gt`From a conversation`;
    if (entry.folder && entry.spaceId === within) return entry.folder;
    const name = displaySpaceName(findSpace(entry.spaceId), gt) ?? entry.spaceName ?? gt`Files`;
    return entry.folder ? `${name} / ${entry.folder}` : name;
  };
}

function fileIcon(entry: CollectionEntry): AppSymbolName {
  const mimeType = entry.source === "folder" ? entry.file.mime : "";
  switch (filePreviewKind({ name: entry.name, mimeType })) {
    case "image":
      return "photo";
    case "video":
      return "play";
    case "audio":
      return "waveform";
    case "archive":
      return "archivebox";
    case "html":
      return "globe";
    default:
      return "doc.text";
  }
}

/** A row under which the next one starts, with room for what stands at its end. */
export function FileRowFrame({
  picked = false,
  children,
}: {
  picked?: boolean | undefined;
  children: ReactNode;
}) {
  const colors = useLandscapeColors();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 16,
        paddingRight: 8,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        backgroundColor: picked ? colors.surface : undefined,
      }}
    >
      {children}
    </View>
  );
}

interface FileItemProps {
  entry: CollectionEntry;
  within: string;
  /** Off where every file has the same place, and the size takes its room. */
  showPlace: boolean;
  /** Undefined while no files are being selected. */
  picked: boolean | undefined;
  onOpen: () => void;
  onToggle: () => void;
  /** Says that it is a copy living on its own. */
  copy?: string | undefined;
}

/** Why a search found a file: where the words stand and what is written there. */
export function useMatchReason(match: FileMatch | undefined, name: string) {
  const gt = useGT();
  // The home counts a photo as page 1.
  const page = filePreviewKind({ name }) === "image" ? undefined : match?.page;
  return match?.kind === "previousName"
    ? gt`Earlier name · ${{ name: match.text }}`
    : match?.kind === "message"
      ? gt`Message · ${{ excerpt: match.text }}`
      : match?.kind === "statement"
        ? gt`Description · ${{ excerpt: match.text }}`
        : match?.kind === "content"
          ? page
            ? gt`Page ${{ page }} · ${{ excerpt: match.text }}`
            : match.section
              ? gt`Section ${{ section: match.section }} · ${{ excerpt: match.text }}`
              : match.text
          : match?.kind === "path"
            ? match.text
            : null;
}

/** Says that the words of a match were read from a picture, and so can be wrong. */
function useOcrLabel(match: FileMatch | undefined) {
  const gt = useGT();
  if (!match?.ocr) return null;
  return match.ocr === "uncertain"
    ? gt`Recognized from an image (OCR), uncertain. Check the original.`
    : gt`Recognized from an image (OCR)`;
}

/** What a file says beside its name. */
function useFileText({ entry, within, showPlace, copy }: FileItemProps) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const fileDetails = useFileDetails();
  const placeLabel = usePlaceLabel();
  const reason = useMatchReason(entry.match, entry.name);
  const ocr = useOcrLabel(entry.match);
  const previous = !!entry.currentRevisionId && entry.currentRevisionId !== entry.revisionId;
  const versions =
    entry.source === "library" &&
    (previous || entry.versions.length > 1 || (entry.versionCount ?? 0) > 1)
      ? entry.versions
      : [];
  const number = versions.find(({ id }) => id === entry.revisionId)?.version;
  const details = [
    ...(copy ? [copy] : []),
    ...(showPlace || entry.source !== "folder"
      ? [
          placeLabel(entry, within),
          new Date(entry.at).toLocaleDateString(locale, { dateStyle: "medium" }),
        ]
      : [fileDetails(entry.file)]),
    ...(previous && number === undefined ? [gt`Earlier version`] : []),
    ...(number !== undefined
      ? [fileVersionLabel(number)]
      : versions.length > 1
        ? [gt`Versions: ${{ count: versions.length }}`]
        : []),
  ].join(" · ");
  return {
    details,
    reason,
    ocr,
    label: [entry.name, details, reason, ocr].filter(Boolean).join(", "),
  };
}

/** Offers what a touch and hold does to people who cannot do it. */
function useFilePress({ picked, onOpen, onToggle }: FileItemProps, holdOpens = false) {
  const gt = useGT();
  const selecting = picked !== undefined;
  const actions = [
    ...(selecting
      ? []
      : [{ name: "select", label: gt({ context: "verb, selects a file" })`Select` }]),
    ...(selecting && holdOpens
      ? [{ name: "open", label: gt({ context: "verb, opens a file" })`Open` }]
      : []),
  ];
  return {
    accessibilityRole: selecting ? ("checkbox" as const) : ("button" as const),
    accessibilityState: selecting ? { checked: picked } : undefined,
    accessibilityActions: actions,
    onAccessibilityAction: ({ nativeEvent }: { nativeEvent: { actionName: string } }) =>
      nativeEvent.actionName === "open" ? onOpen() : onToggle(),
    onPress: selecting ? onToggle : onOpen,
    onLongPress: selecting && holdOpens ? onOpen : onToggle,
  };
}

function ShortDate({ at }: { at: number }) {
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  return (
    <Text style={{ color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] }}>
      {new Date(at).toLocaleDateString(locale, { dateStyle: "short" })}
    </Text>
  );
}

/** One file. A compact row has one line, with the date at its end. */
export function FileRow({
  items,
  compact = false,
  ...props
}: FileItemProps & { items: readonly AppBarMenuItem[]; compact?: boolean }) {
  const { entry, picked, onOpen, onToggle } = props;
  const gt = useGT();
  const colors = useLandscapeColors();
  const openPassage = useOpenPassage(true);
  const { details, reason, ocr, label } = useFileText(props);
  const press = useFilePress(props);
  const ref = entry.match?.kind === "message" && !compact ? entry.match.ref : undefined;
  const selecting = picked !== undefined;
  return (
    <View>
      <FileRowFrame picked={picked}>
        <Pressable
          {...press}
          accessibilityLabel={label}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            minHeight: compact ? targetSize : 56,
            paddingVertical: compact ? 4 : 8,
          }}
        >
          <SymbolView
            name={picked ? "checkmark.circle.fill" : selecting ? "circle" : fileIcon(entry)}
            size={22}
            tintColor={picked ? colors.accent : colors.muted}
          />
          {compact ? (
            <>
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={{ flex: 1, color: colors.text, fontSize: 15 }}
              >
                {entry.name}
              </Text>
              <ShortDate at={entry.at} />
            </>
          ) : (
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: colors.text, fontSize: 16 }}>{entry.name}</Text>
              <Text style={{ color: colors.muted, fontSize: 13 }}>{details}</Text>
              {reason ? <Text style={{ color: colors.text, fontSize: 14 }}>{reason}</Text> : null}
              {ocr ? <Text style={{ color: colors.muted, fontSize: 13 }}>{ocr}</Text> : null}
            </View>
          )}
        </Pressable>
        {items.length ? (
          <IconMenu
            icon="ellipsis"
            label={gt`Actions for ${{ name: entry.name }}`}
            items={
              selecting
                ? [
                    {
                      id: "open",
                      title: gt({ context: "verb, opens a file" })`Open`,
                      icon: "eye",
                      onPress: onOpen,
                    },
                  ]
                : [
                    {
                      id: "select",
                      title: gt({ context: "verb, selects a file" })`Select`,
                      icon: "checkmark.circle",
                      onPress: onToggle,
                    },
                    ...items,
                  ]
            }
          />
        ) : null}
      </FileRowFrame>
      {ref ? (
        <View style={{ alignItems: "flex-start", paddingLeft: 42 }}>
          <Action
            label={gt`Go to message`}
            onPress={() => openPassage(ref, false, entry.spaceId)}
          />
        </View>
      ) : null}
    </View>
  );
}

/** A file as its picture, with the name under it. While selecting, a touch and hold opens it. */
export function FileTile({ size, ...props }: FileItemProps & { size: number }) {
  const { entry, picked } = props;
  const colors = useLandscapeColors();
  const { label } = useFileText(props);
  const press = useFilePress(props, true);
  const picture = useFileThumbnail(entry);
  const [broken, setBroken] = useState<string | null>(null);
  const shown = picture !== null && picture !== broken ? picture : null;
  return (
    <Pressable {...press} accessibilityLabel={label} style={{ width: size, gap: 4 }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: 12,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.surface,
        }}
      >
        {shown === null ? (
          <SymbolView name={fileIcon(entry)} size={30} tintColor={colors.muted} />
        ) : (
          <Image
            source={shown}
            contentFit="cover"
            cachePolicy="memory"
            onError={() => setBroken(shown)}
            style={{ width: size, height: size }}
          />
        )}
        {picked ? (
          <View
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: 12,
              borderWidth: 3,
              borderColor: colors.accent,
            }}
          />
        ) : null}
        {picked === undefined ? null : (
          <View
            style={{
              position: "absolute",
              top: 6,
              right: 6,
              borderRadius: 13,
              padding: 1,
              backgroundColor: colors.paper,
            }}
          >
            <SymbolView
              name={picked ? "checkmark.circle.fill" : "circle"}
              size={22}
              tintColor={picked ? colors.accent : colors.muted}
            />
          </View>
        )}
      </View>
      <Text
        numberOfLines={2}
        ellipsizeMode="middle"
        style={{ color: colors.text, fontSize: 13, textAlign: "center" }}
      >
        {entry.name}
      </Text>
    </Pressable>
  );
}

/**
 * A run of images from one place and day, which opens where it stands. While selecting, the row
 * picks all of them and its arrow opens it.
 */
export function SeriesRow({
  entries: [first, ...rest],
  within,
  expanded,
  picked,
  compact,
  onExpand,
  onToggle,
}: {
  entries: readonly [CollectionEntry, ...CollectionEntry[]];
  within: string;
  expanded: boolean;
  /** Undefined while no files are being selected. */
  picked: boolean | "mixed" | undefined;
  compact: boolean;
  onExpand: () => void;
  onToggle: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const placeLabel = usePlaceLabel();
  const title = gt`Photos · ${{ count: rest.length + 1 }}`;
  const details = `${placeLabel(first, within)} · ${new Date(first.at).toLocaleDateString(locale, { dateStyle: "medium" })}`;
  const selecting = picked !== undefined;
  const arrow = (
    <SymbolView
      name={expanded ? "chevron.up" : "chevron.down"}
      size={14}
      tintColor={colors.muted}
    />
  );
  return (
    <FileRowFrame picked={picked === true}>
      <Pressable
        accessibilityRole={selecting ? "checkbox" : "button"}
        accessibilityState={selecting ? { checked: picked } : { expanded }}
        accessibilityLabel={`${title}, ${details}`}
        accessibilityActions={
          selecting
            ? []
            : [{ name: "select", label: gt({ context: "verb, selects a file" })`Select` }]
        }
        onAccessibilityAction={onToggle}
        onPress={selecting ? onToggle : onExpand}
        onLongPress={onToggle}
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: compact ? targetSize : 56,
          paddingVertical: compact ? 4 : 8,
          paddingRight: selecting ? 0 : 14,
        }}
      >
        <SymbolView
          name={
            !selecting
              ? "square.on.square"
              : picked === true
                ? "checkmark.circle.fill"
                : picked === "mixed"
                  ? "minus"
                  : "circle"
          }
          size={22}
          tintColor={selecting && !picked ? colors.muted : colors.accent}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.text, fontSize: compact ? 15 : 16, fontWeight: "600" }}>
            {title}
          </Text>
          {compact ? null : (
            <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13 }}>
              {details}
            </Text>
          )}
        </View>
        {compact ? <ShortDate at={first.at} /> : null}
        {selecting ? null : arrow}
      </Pressable>
      {selecting ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={gt`Show photos`}
          onPress={onExpand}
          style={{
            width: targetSize,
            height: targetSize,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {arrow}
        </Pressable>
      ) : null}
    </FileRowFrame>
  );
}

/** Leads to a folder or to the Files of a project. */
export function PlaceRow({
  name,
  kind,
  onPress,
}: {
  name: string;
  kind: "folder" | "project";
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      onPress={onPress}
      style={{
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 48,
        paddingVertical: 8,
      }}
    >
      <SymbolView
        name={kind === "folder" ? "folder" : "cube"}
        size={22}
        tintColor={colors.accent}
      />
      <Text style={{ flex: 1, color: colors.text, fontSize: 16 }}>{name}</Text>
      <SymbolView name="chevron.right" size={12} tintColor={colors.muted} />
    </Pressable>
  );
}

/** A folder of this Space with what can be done with it. */
export function FolderRow({
  folder,
  onPress,
  itemsOf,
  selecting,
}: {
  folder: SpaceFolder;
  onPress: () => void;
  itemsOf: (folder: SpaceFolder) => ReadonlyArray<AppBarMenuItem>;
  selecting: boolean;
}) {
  const gt = useGT();
  const items = selecting ? [] : itemsOf(folder);
  return (
    <View
      style={{
        flexGrow: 1,
        flexShrink: 1,
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
      }}
    >
      <PlaceRow kind="folder" name={folder.name} onPress={onPress} />
      {items.length ? (
        <IconMenu icon="ellipsis" label={gt`Actions for ${{ name: folder.name }}`} items={items} />
      ) : null}
    </View>
  );
}

/** Stands under the list while files are selected. `children` are what can be done with them. */
export function FileSelectionBar({
  selection,
  onChange,
  onSelectAll,
  children,
}: {
  selection: FileSelection;
  /** Missing once everything listed is selected. */
  onSelectAll?: (() => void) | undefined;
  /** Null leaves the selection. */
  onChange: (selection: FileSelection | null) => void;
  children?: ReactNode;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  useHardwareBack(true, () => {
    onChange(null);
    return true;
  });
  const count = selection.size;
  return (
    <Dock>
      {/* With large text the actions take a row of their own. */}
      <View
        style={{
          flex: 1,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        {/* Beside the count, so that the actions keep to one line in longer languages too. */}
        <View style={{ flexDirection: "row", alignItems: "center", flexGrow: onSelectAll ? 1 : 0 }}>
          <DockIcon icon="xmark" label={gt`Cancel selection`} onPress={() => onChange(null)} />
          <Text
            accessibilityLiveRegion="polite"
            style={{ flexShrink: 1, color: colors.text, fontWeight: "600" }}
          >
            {gt`${plural(
              { count },
              {
                one: part`${{ count }} selected`,
                other: part`${{ count }} selected`,
              },
            )}`}
          </Text>
          {onSelectAll ? (
            <View style={{ flexGrow: 1, flexShrink: 1, alignItems: "flex-end" }}>
              <Action
                label={gt({ context: "verb, selects every listed file" })`Select all`}
                onPress={onSelectAll}
              />
            </View>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
          <Action label={gt`Clear`} disabled={!count} onPress={() => onChange(new Map())} />
          {children}
        </View>
      </View>
    </Dock>
  );
}
