import { Atom } from "effect/reactivity";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { part, plural, useGT } from "gt-react-native";
import type { ReactNode } from "react";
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
import { useLandscapeColors } from "./Landscape";
import { useOpenPassage } from "./TetHistory";
import type { CollectionEntry, FileSelection } from "./spaceCollection";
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
  icon: "plus" | "ellipsis";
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

/** One file. `place` is off where every row has the same one, and the size takes its room. */
export function FileRow({
  entry,
  within,
  showPlace,
  picked,
  items,
  onOpen,
  onToggle,
}: {
  entry: CollectionEntry;
  within: string;
  showPlace: boolean;
  /** Undefined while no files are being selected. */
  picked: boolean | undefined;
  items: readonly AppBarMenuItem[];
  onOpen: () => void;
  onToggle: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const fileDetails = useFileDetails();
  const placeLabel = usePlaceLabel();
  const openPassage = useOpenPassage(true);
  const match = entry.match;
  const ref = match?.kind === "message" ? match.ref : undefined;
  const reason =
    match?.kind === "previousName"
      ? gt`Earlier name · ${{ name: match.text }}`
      : match?.kind === "message"
        ? gt`Message · ${{ excerpt: match.text }}`
        : match?.kind === "statement"
          ? gt`Description · ${{ excerpt: match.text }}`
          : match?.kind === "content"
            ? match.page
              ? gt`Page ${{ page: match.page }} · ${{ excerpt: match.text }}`
              : match.section
                ? gt`Section ${{ section: match.section }} · ${{ excerpt: match.text }}`
                : match.text
            : match?.kind === "path"
              ? match.text
              : null;
  const previous = !!entry.currentRevisionId && entry.currentRevisionId !== entry.revisionId;
  const versions =
    entry.source === "library" &&
    (previous || entry.versions.length > 1 || (entry.versionCount ?? 0) > 1)
      ? entry.versions
      : [];
  const number = versions.find(({ id }) => id === entry.revisionId)?.version;
  const details = [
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
  const selecting = picked !== undefined;
  return (
    <View>
      <FileRowFrame picked={picked}>
        <Pressable
          accessibilityRole={selecting ? "checkbox" : "button"}
          accessibilityState={selecting ? { checked: picked } : undefined}
          accessibilityLabel={[entry.name, details, reason].filter(Boolean).join(", ")}
          accessibilityActions={
            selecting
              ? undefined
              : [{ name: "select", label: gt({ context: "verb, selects a file" })`Select` }]
          }
          onAccessibilityAction={onToggle}
          onPress={selecting ? onToggle : onOpen}
          onLongPress={onToggle}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            minHeight: 56,
            paddingVertical: 8,
          }}
        >
          <SymbolView
            name={picked ? "checkmark.circle.fill" : selecting ? "circle" : fileIcon(entry)}
            size={22}
            tintColor={picked ? colors.accent : colors.muted}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text numberOfLines={2} style={{ color: colors.text, fontSize: 16 }}>
              {entry.name}
            </Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>{details}</Text>
            {reason ? <Text style={{ color: colors.text, fontSize: 14 }}>{reason}</Text> : null}
          </View>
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

/** A run of images from one place and day, which opens where it stands. */
export function SeriesRow({
  entries: [first, ...rest],
  within,
  expanded,
  onPress,
}: {
  entries: readonly [CollectionEntry, ...CollectionEntry[]];
  within: string;
  expanded: boolean;
  onPress: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const placeLabel = usePlaceLabel();
  const title = gt`Photos · ${{ count: rest.length + 1 }}`;
  const details = `${placeLabel(first, within)} · ${new Date(first.at).toLocaleDateString(locale, { dateStyle: "medium" })}`;
  return (
    <FileRowFrame>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${title}, ${details}`}
        onPress={onPress}
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 56,
          paddingVertical: 8,
          paddingRight: 14,
        }}
      >
        <SymbolView name="square.on.square" size={22} tintColor={colors.accent} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>{title}</Text>
          <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 13 }}>
            {details}
          </Text>
        </View>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={14}
          tintColor={colors.muted}
        />
      </Pressable>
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
  children,
}: {
  selection: FileSelection;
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
        <View style={{ flexDirection: "row", alignItems: "center" }}>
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
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
          <Action label={gt`Clear`} disabled={!count} onPress={() => onChange(new Map())} />
          {children}
        </View>
      </View>
    </Dock>
  );
}
