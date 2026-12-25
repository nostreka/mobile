import { displaySpaceName, pageSpaceName } from "../i18n/spaceName";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { FilePreviewModal } from "../components/ui/FilePreviewModal";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { writeStreamedAttachmentFile, type AttachmentPreviewFile } from "../lib/attachmentDownload";
import { removePickerCacheFiles } from "../lib/composerImages";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { useLandscapeColors } from "./Landscape";
import {
  CompareCopies,
  FileSheet,
  INLINE_TEXT_BYTES,
  MoveFile,
  NewTextFile,
  ReplaceFiles,
  useFileDetails,
} from "./SpaceFileSheets";
import {
  childPath,
  downloadSpaceFile,
  fileErrorStatus,
  openSpaceFiles,
  uploadPickedFiles,
  type PickedFile,
  type SpaceConflict,
  type SpaceEntry,
  type SpaceFile,
  type SpaceFiles,
  type SpaceListing,
  type UploadCollision,
  type TransferProgress,
} from "./spaceFiles";
import { Action, styles } from "./TetControls";
import { TetMarkdown } from "./TetMessage";
import { TetFrame, useTetRead } from "./TetPage";
import { nostrekaTetClient as tet } from "./tetClient";
import { useThreadSpaces } from "./useReading";

async function pickPhotos(): Promise<PickedFile[]> {
  const picker = await import("expo-image-picker");
  const endHandoff = beginForegroundHandoff();
  try {
    const { assets } = await picker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      allowsMultipleSelection: true,
      quality: 1,
      shouldDownloadFromNetwork: true,
    });
    return (assets ?? []).map(({ uri, fileName }) => ({
      uri,
      name: fileName?.trim() || uri.slice(uri.lastIndexOf("/") + 1),
    }));
  } finally {
    endHandoff();
  }
}

async function pickDocuments(): Promise<PickedFile[]> {
  const { getDocumentAsync } = await import("expo-document-picker");
  const endHandoff = beginForegroundHandoff();
  try {
    const { assets } = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    return (assets ?? []).map(({ uri, name }) => ({ uri, name: name.trim() || "file" }));
  } finally {
    endHandoff();
  }
}

const mimeOf = (file: SpaceFile | SpaceConflict) => ("mime" in file ? file.mime : "");

async function downloadToCache(
  spaceId: string,
  file: SpaceFile | SpaceConflict,
  signal: AbortSignal,
  progress: TransferProgress,
) {
  const files = await openSpaceFiles(spaceId, signal);
  return writeStreamedAttachmentFile({
    attachment: { name: file.name, mimeType: mimeOf(file) },
    write: (append) => downloadSpaceFile(files, file.path, append, signal, progress),
  });
}

const moveEntry = (files: SpaceFiles, entry: SpaceEntry, to: string) =>
  files.call("move", {
    from: entry.path,
    to,
    baseRevisionId: entry.revisionId,
    expectedKind: entry.kind === "directory" ? "folder" : "file",
  });

function IconMenu({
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
      <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
        <SymbolView name={icon} size={18} tintColor={colors.text} />
      </View>
    </Menu>
  );
}

interface Notice {
  readonly text: string;
  readonly problem?: boolean;
  readonly undo?: () => void;
}
type OpenSheet =
  | {
      readonly kind: "replace";
      readonly entries: readonly UploadCollision[];
      readonly finish: (selected: ReadonlySet<UploadCollision>) => void;
    }
  | { readonly kind: "new-text" }
  | { readonly kind: "move"; readonly entry: SpaceEntry }
  | { readonly kind: "compare"; readonly conflict: SpaceConflict }
  | { readonly kind: "text"; readonly name: string; readonly text: string };

export function SpaceFilesScreen({ route }: StaticScreenProps<{ spaceId: string; path?: string }>) {
  const { spaceId, path = "" } = route.params;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const details = useFileDetails();
  const { catalog, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const { projectsOf } = useThreadSpaces();
  const space = catalog?.spaces.find((row) => row.id === spaceId);
  const childProjects = path ? [] : projectsOf(spaceId);
  const spaceName = displaySpaceName(space, gt) ?? gt`Files`;
  const read = useCallback(
    async (signal: AbortSignal) =>
      (await openSpaceFiles(spaceId, signal)).call<SpaceListing>("list", { path }, signal),
    [spaceId, path],
  );
  const { data, error, status, reload } = useTetRead(read, true);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [transfer, setTransfer] = useState<{ name: string; done: number; total: number } | null>(
    null,
  );
  const [stopping, setStopping] = useState(false);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [preview, setPreview] = useState<{
    file: AttachmentPreviewFile;
    name: string;
    mimeType: string;
  } | null>(null);
  const running = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels a transfer when its folder closes
  useEffect(() => () => running.current?.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the cached file after the native preview closes
  useEffect(() => () => preview?.file.dispose(), [preview]);

  const writable = grant === "online" && !!data && !!space;
  const blocked = busy || transfer !== null;
  const explain = (cause: unknown) => {
    const code = fileErrorStatus(cause);
    if (code === 401) return gt`Access to the computer with these files has ended.`;
    if (code === null || code === 503) return gt`The computer with these files is offline.`;
    if (code === 404) return gt`This file or folder is no longer here.`;
    if (code === 409)
      return gt`Something changed here, or the name is taken. Check the folder and try again.`;
    if (code === 400) return gt`This name can’t be used.`;
    return gt`Could not confirm the action. Try again.`;
  };

  const run = async (operation: (files: SpaceFiles) => Promise<Notice | null>) => {
    setBusy(true);
    setNotice(null);
    let next: Notice | null;
    try {
      next = await operation(await openSpaceFiles(spaceId));
    } catch (cause) {
      next = { text: explain(cause), problem: true };
    }
    setNotice(next);
    setBusy(false);
    reload();
    return next;
  };

  const start = async (
    name: string,
    task: (
      signal: AbortSignal,
      progress: (name: string, done: number, total: number) => void,
    ) => Promise<void>,
  ) => {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setStopping(false);
    setNotice(null);
    setTransfer({ name, done: 0, total: 0 });
    try {
      await task(controller.signal, (current, done, total) =>
        setTransfer({ name: current, done, total }),
      );
    } catch (cause) {
      if (!controller.signal.aborted) setNotice({ text: explain(cause), problem: true });
    }
    running.current = null;
    setTransfer(null);
  };

  const upload = async (pick: () => Promise<PickedFile[]>) => {
    const picked = await pick().catch(() => null);
    if (!picked) {
      setNotice({ text: gt`Could not open the file picker.`, problem: true });
      return;
    }
    const [first] = picked;
    if (!first) return;
    await start(first.name, async (signal, progress) => {
      const { uploaded, skipped, changed, failed, unconfirmed, remaining } =
        await uploadPickedFiles(
          await openSpaceFiles(spaceId, signal),
          path,
          picked,
          signal,
          progress,
          (entries) =>
            new Promise((resolve) => {
              const cancel = () => finish(new Set());
              const finish = (selected: ReadonlySet<UploadCollision>) => {
                signal.removeEventListener("abort", cancel);
                setSheet(null);
                resolve(selected);
              };
              signal.addEventListener("abort", cancel, { once: true });
              setSheet({ kind: "replace", entries, finish });
            }),
        );
      setNotice({
        problem: failed.length + unconfirmed.length + changed.length > 0,
        text: [
          gt`Uploaded: ${{ count: uploaded }}`,
          ...(skipped ? [gt`Skipped, already here: ${{ count: skipped }}`] : []),
          ...(changed.length ? [gt`Changed again: ${{ names: changed.join(", ") }}`] : []),
          ...(remaining ? [gt`Cancelled, not uploaded: ${{ count: remaining }}`] : []),
          ...(failed.length ? [gt`Failed: ${{ names: failed.join(", ") }}`] : []),
          ...(unconfirmed.length
            ? [gt`Not confirmed, check the folder: ${{ names: unconfirmed.join(", ") }}`]
            : []),
        ].join(" · "),
      });
    }).finally(() => removePickerCacheFiles(picked.map(({ uri }) => uri)));
    reload();
  };

  const open = (file: SpaceFile | SpaceConflict) => {
    void start(file.name, async (signal, progress) => {
      if (/\.(md|markdown)$/i.test(file.name) && file.size <= INLINE_TEXT_BYTES) {
        const files = await openSpaceFiles(spaceId, signal);
        const document = await files.call<{ text?: string }>(
          "read",
          { path: file.path, allowHydrate: true },
          signal,
        );
        if (document.text !== undefined) {
          setSheet({ kind: "text", name: file.name, text: document.text });
          return;
        }
      }
      const cached = await downloadToCache(spaceId, file, signal, (done, total) =>
        progress(file.name, done, total),
      );
      if (signal.aborted) cached.dispose();
      else setPreview({ file: cached, name: file.name, mimeType: mimeOf(file) });
    });
  };

  const share = (file: SpaceFile) =>
    void start(file.name, async (signal, progress) => {
      const cached = await downloadToCache(spaceId, file, signal, (done, total) =>
        progress(file.name, done, total),
      );
      await cached.share(signal).finally(cached.dispose);
    });

  const create = async (
    name: string,
    action: (files: SpaceFiles, target: string) => Promise<unknown>,
  ) => {
    if (!name || /[/\\]/.test(name)) {
      const text = gt`This name can’t be used.`;
      setNotice({ text, problem: true });
      return text;
    }
    const result = await run(async (files) => {
      await action(files, childPath(path, name));
      return null;
    });
    return result?.text ?? null;
  };

  const rename = (entry: SpaceEntry) =>
    void Dialog.prompt({
      title: gt({ context: "verb, file action" })`Rename`,
      initialValue: entry.name,
      confirmText: gt({ context: "verb, file action" })`Rename`,
      onConfirm: (value) => {
        const name = value.trim();
        if (name === entry.name) return;
        void create(name, (files, target) => moveEntry(files, entry, target));
      },
    });

  const newFolder = () =>
    void Dialog.prompt({
      title: gt`New folder`,
      initialValue: "",
      confirmText: gt`Create`,
      onConfirm: (value) =>
        void create(value.trim(), (files, target) => files.call("mkdir", { path: target })),
    });

  const remove = (entry: SpaceEntry | SpaceConflict) => {
    const directory = "kind" in entry && entry.kind === "directory";
    const restorable = "canUndoDelete" in entry && entry.canUndoDelete === true;
    void Dialog.confirm({
      title: gt`Delete “${{ name: entry.name }}”?`,
      message: directory
        ? gt`Everything in the folder will be deleted. Recovery depends on your cloud provider’s recycle bin or a folder backup.`
        : restorable
          ? gt`You can undo this right after deleting.`
          : gt`Recovery depends on your cloud provider’s recycle bin or a folder backup.`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () =>
        void run(async (files) => {
          const { undoRevisionId } = await files.call<{ undoRevisionId?: string }>("remove", {
            path: entry.path,
            baseRevisionId: entry.revisionId,
            expectedKind: directory ? "folder" : "file",
            recursive: directory,
          });
          const restore = () =>
            void run(async (again) => {
              await again.call("undoRestore", {
                path: entry.path,
                revisionId: undoRevisionId,
                baseRevisionId: null,
              });
              return null;
            });
          return {
            text: gt`Deleted ${{ name: entry.name }}`,
            ...(undoRevisionId ? { undo: restore } : {}),
          };
        }),
    });
  };

  const menuItems = (entry: SpaceEntry): AppBarMenuItem[] => [
    ...(entry.kind === "file"
      ? [
          {
            id: "share",
            title: gt`Save or share`,
            icon: "square.and.arrow.up",
            disabled: blocked,
            onPress: () => share(entry),
          },
        ]
      : []),
    ...(writable
      ? [
          {
            id: "rename",
            title: gt({ context: "verb, file action" })`Rename`,
            icon: "square.and.pencil",
            disabled: blocked,
            onPress: () => rename(entry),
          },
          {
            id: "move",
            title: gt({ context: "verb, moves a file to another folder" })`Move`,
            icon: "folder",
            disabled: blocked,
            onPress: () => setSheet({ kind: "move", entry }),
          },
          {
            id: "delete",
            title: gt`Delete`,
            icon: "trash",
            destructive: true,
            disabled: blocked,
            onPress: () => remove(entry),
          },
        ]
      : []),
  ];

  const folders = path.split("/").filter(Boolean);
  const query = filter.trim().toLocaleLowerCase();
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const entries = (data?.entries ?? [])
    .filter((entry) => entry.name.toLocaleLowerCase().includes(query))
    .sort(
      (a, b) =>
        Number(b.kind === "directory") - Number(a.kind === "directory") ||
        names.compare(a.name, b.name),
    );
  const kind = preview ? filePreviewKind(preview, { richDocuments: false }) : null;
  const progress = transfer?.total
    ? `${formatAttachmentSize(transfer.done, m, locale)} / ${formatAttachmentSize(transfer.total, m, locale)}`
    : null;
  return (
    <TetFrame
      title={folders.at(-1) ?? pageSpaceName(space, catalog?.spaces, gt) ?? spaceName}
      action={
        writable && !blocked ? (
          <IconMenu
            icon="plus"
            label={gt`Add files`}
            items={[
              {
                id: "photos",
                title: gt`Upload photos`,
                icon: "photo",
                onPress: () => void upload(pickPhotos),
              },
              {
                id: "files",
                title: gt`Upload files`,
                icon: "doc",
                onPress: () => void upload(pickDocuments),
              },
              {
                id: "folder",
                title: gt`New folder`,
                icon: "folder.badge.plus",
                onPress: newFolder,
              },
              {
                id: "text",
                title: gt`New text file`,
                icon: "square.and.pencil",
                onPress: () => setSheet({ kind: "new-text" }),
              },
            ]}
          />
        ) : null
      }
    >
      <AnimatedLegendList
        renderScrollComponent={NativeScrollView}
        data={entries}
        extraData={{ colors, blocked, writable }}
        keyExtractor={(entry) => entry.path}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingTop: 14, paddingBottom: bottom + 24 }}
        style={{ flex: 1 }}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: 16, gap: 8 }}>
            {space?.archived ? <Text style={{ color: colors.muted }}>{gt`Archived.`}</Text> : null}
            {folders.length ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
                {[spaceName, ...folders].map((name, index) => {
                  const levels = folders.length - index;
                  const key = folders.slice(0, index).join("/");
                  return (
                    <View key={key} style={{ flexDirection: "row", alignItems: "center" }}>
                      {index ? <Text style={{ color: colors.muted }}>/</Text> : null}
                      {levels ? (
                        <Action
                          label={name}
                          onPress={() => navigation.dispatch(StackActions.pop(levels))}
                        />
                      ) : (
                        <Text style={{ color: colors.muted, padding: 8 }}>{name}</Text>
                      )}
                    </View>
                  );
                })}
              </View>
            ) : null}
            {childProjects.length ? (
              <View style={{ alignItems: "flex-start", marginStart: -8 }}>
                <Action
                  label={gt({ context: "projects inside a Space" })`Projects`}
                  onPress={() => navigation.navigate("Space", { spaceId }, { pop: true })}
                />
              </View>
            ) : null}
            {data ? (
              <TextInput
                accessibilityLabel={gt`Filter files`}
                placeholder={gt`Filter files`}
                placeholderTextColor={colors.muted}
                value={filter}
                onChangeText={setFilter}
                autoCorrect={false}
                clearButtonMode="while-editing"
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.quiet,
                    borderColor: colors.rim,
                    borderWidth: 1,
                    color: colors.text,
                  },
                ]}
              />
            ) : null}
            {data?.conflicts.map((conflict) => (
              <View
                key={conflict.path}
                style={[
                  styles.card,
                  {
                    marginHorizontal: 0,
                    backgroundColor: colors.quiet,
                    borderWidth: 1,
                    borderColor: colors.question,
                  },
                ]}
              >
                <Text
                  style={{ color: colors.question, fontWeight: "600" }}
                >{gt`Sync conflict`}</Text>
                <Text style={{ color: colors.text }}>{conflict.name}</Text>
                <Text style={{ color: colors.muted, fontSize: 13 }}>{details(conflict)}</Text>
                <View style={[styles.actions, { justifyContent: "flex-start", marginLeft: -8 }]}>
                  <Action
                    label={gt`Compare`}
                    onPress={() => setSheet({ kind: "compare", conflict })}
                  />
                  {writable ? (
                    <Action
                      label={gt`Delete`}
                      disabled={blocked}
                      onPress={() => remove(conflict)}
                    />
                  ) : null}
                </View>
              </View>
            ))}
            {error === undefined ? (
              status
            ) : (
              <View>
                <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                  {explain(error)}
                </Text>
                <Action label={gt`Try again`} onPress={reload} />
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          data ? (
            <Text style={{ color: colors.muted, textAlign: "center", padding: 24 }}>
              {query ? gt`No matches.` : gt`This folder is empty.`}
            </Text>
          ) : undefined
        }
        renderItem={({ item: entry }) => {
          const items = menuItems(entry);
          const directory = entry.kind === "directory";
          return (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginLeft: 16,
                paddingRight: 8,
                borderBottomWidth: 1,
                borderBottomColor: colors.line,
              }}
            >
              <Pressable
                accessibilityRole="button"
                disabled={!directory && blocked}
                onPress={() =>
                  directory
                    ? navigation.dispatch(
                        StackActions.push("SpaceFiles", { spaceId, path: entry.path }),
                      )
                    : open(entry)
                }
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
                  name={directory ? "folder" : "doc"}
                  size={20}
                  tintColor={directory ? colors.accent : colors.muted}
                />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text numberOfLines={2} style={{ color: colors.text, fontSize: 16 }}>
                    {entry.name}
                  </Text>
                  <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>
                    {details(entry)}
                  </Text>
                </View>
              </Pressable>
              {items.length ? (
                <IconMenu
                  icon="ellipsis"
                  label={gt`Actions for ${{ name: entry.name }}`}
                  items={items}
                />
              ) : null}
            </View>
          );
        }}
      />
      {transfer || notice ? (
        <View
          style={[
            styles.actions,
            {
              gap: 8,
              paddingHorizontal: 16,
              paddingTop: 6,
              paddingBottom: Math.max(bottom, 8),
              backgroundColor: colors.quiet,
              borderTopWidth: 1,
              borderTopColor: colors.rim,
            },
          ]}
        >
          <View style={{ flex: 1 }}>
            <Text
              accessibilityRole={notice?.problem ? "alert" : undefined}
              accessibilityLiveRegion={transfer ? "none" : "polite"}
              numberOfLines={transfer ? 1 : 4}
              style={{ color: notice?.problem ? colors.danger : colors.text }}
            >
              {transfer?.name ?? notice?.text}
            </Text>
            {transfer ? (
              <Text style={{ color: colors.muted, fontSize: 12, fontVariant: ["tabular-nums"] }}>
                {progress ?? gt`Loading…`}
              </Text>
            ) : null}
          </View>
          {transfer ? (
            <Action
              label={stopping ? gt`Stopping…` : gt`Cancel`}
              disabled={stopping}
              onPress={() => {
                setStopping(true);
                running.current?.abort();
              }}
            />
          ) : (
            <>
              {notice?.undo ? (
                <Action label={gt`Undo`} disabled={busy} onPress={notice.undo} />
              ) : null}
              <Action
                label={gt({ context: "verb, closes a message" })`Close`}
                onPress={() => setNotice(null)}
              />
            </>
          )}
        </View>
      ) : null}
      {sheet?.kind === "replace" ? (
        <ReplaceFiles entries={sheet.entries} finish={sheet.finish} />
      ) : sheet?.kind === "new-text" ? (
        <NewTextFile
          create={(name, text) =>
            create(name.includes(".") ? name : `${name}.txt`, (files, target) =>
              files.call("write", { path: target, text, baseRevisionId: null }),
            )
          }
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "move" ? (
        <MoveFile
          spaceId={spaceId}
          spaceName={spaceName}
          entry={sheet.entry}
          onMove={(folder) => {
            setSheet(null);
            void run(async (files) => {
              await moveEntry(files, sheet.entry, childPath(folder, sheet.entry.name));
              return null;
            });
          }}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "compare" && data ? (
        <CompareCopies
          spaceId={spaceId}
          conflict={sheet.conflict}
          entries={data.entries}
          onOpen={(file) => {
            setSheet(null);
            open(file);
          }}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "text" ? (
        <FileSheet title={sheet.name} onClose={() => setSheet(null)}>
          {sheet.text ? (
            <TetMarkdown text={sheet.text} {...(path ? {} : { spaceId })} />
          ) : (
            <Text style={{ color: colors.muted }}>{gt`Empty file`}</Text>
          )}
        </FileSheet>
      ) : null}
      <FilePreviewModal
        source={
          preview
            ? {
                name: preview.name,
                mimeType: preview.mimeType,
                kind: kind === "image" || kind === "pdf" ? kind : "document",
                uri: preview.file.uri,
              }
            : null
        }
        onRequestClose={() => setPreview(null)}
      />
    </TetFrame>
  );
}
