import { displaySpaceName, pageSpaceName } from "../i18n/spaceName";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, Text, TextInput, View } from "react-native";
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
import { CreateFileLink, FileLinks } from "./SpaceFileLinks";
import {
  CompareCopies,
  DeletedTexts,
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
  listSpaceFolder,
  openSpaceFiles,
  parentPath,
  uploadPickedFiles,
  type ChangedPathGroup,
  type DeletedTextRow,
  type DeletePermanentlyResult,
  type DeletePreviewResult,
  type DeleteSummary,
  type DeletionStatusResult,
  type LinkTarget,
  type PickedFile,
  type SpaceConflict,
  type SpaceEntry,
  type SpaceFile,
  type SpaceFiles,
  type TrashResult,
  type UndoRestoreResult,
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
      <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
        <SymbolView name={icon} size={18} tintColor={colors.text} />
      </View>
    </Menu>
  );
}

interface Notice {
  readonly text: string;
  readonly detail?: string;
  readonly problem?: boolean;
  readonly action?: { readonly label: string; readonly onPress: () => void };
}
type OpenSheet =
  | {
      readonly kind: "replace";
      readonly entries: readonly UploadCollision[];
      readonly finish: (selected: ReadonlySet<UploadCollision>) => void;
    }
  | { readonly kind: "links" }
  | { readonly kind: "create-link"; readonly target: LinkTarget }
  | { readonly kind: "new-text" }
  | { readonly kind: "deleted-texts" }
  | { readonly kind: "move"; readonly entry: SpaceEntry }
  | { readonly kind: "compare"; readonly conflict: SpaceConflict }
  | { readonly kind: "text"; readonly name: string; readonly text: string };

const makeOperationId = () =>
  `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const isUncertainDeleteError = (cause: unknown) => {
  const code = fileErrorStatus(cause);
  return code === undefined || code === null || code === 502 || code === 503 || code === 504;
};

export function SpaceFilesScreen({ route }: StaticScreenProps<{ spaceId: string; path?: string }>) {
  return <SpaceFileList spaceId={route.params.spaceId} path={route.params.path} />;
}

export function SpaceFileList({
  spaceId,
  path = "",
  embedded = false,
}: {
  spaceId: string;
  path?: string | undefined;
  /** Stands inside the Space's own page, which has the frame. */
  embedded?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const { bottom } = useSafeAreaInsets();
  const details = useFileDetails();
  const { catalog, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const { projectsOf, findSpace } = useThreadSpaces();
  const space = catalog?.spaces.find((row) => row.id === spaceId);
  const childProjects = path ? [] : projectsOf(spaceId);
  const spaceName = displaySpaceName(findSpace(spaceId), gt) ?? gt`Files`;
  const read = useCallback(
    async (signal: AbortSignal) =>
      listSpaceFolder(await openSpaceFiles(spaceId, signal), path, signal),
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

  const computerName = data?.computer?.name || gt`the storage computer`;

  const formatSummaryText = (entry: SpaceEntry | SpaceConflict, summary: DeleteSummary) => {
    const directory = "kind" in entry && entry.kind === "directory";
    const size = formatAttachmentSize(summary.bytes, m, locale);
    const what = directory
      ? gt`Everything inside will be gone. Files: ${{ files: summary.files }} · Folders: ${{ folders: summary.folders }} · ${{ size }}`
      : gt`This file will be gone (${{ size }}).`;
    const history =
      summary.textsKept > 0 && summary.textsKept >= summary.files && summary.files > 0
        ? gt`The text stays in Nostreka’s history.`
        : summary.textsKept > 0
          ? gt`Texts kept in Nostreka’s history: ${{ count: summary.textsKept }}. The rest can’t be recovered.`
          : gt`Nostreka won’t keep a copy.`;
    return `${what}\n\n${history}`;
  };

  const formatReasonText = (
    entry: SpaceEntry | SpaceConflict,
    reason: string,
    detail: string | undefined,
    host: string,
  ) => {
    const directory = "kind" in entry && entry.kind === "directory";
    if (reason === "no-trash") {
      return directory
        ? gt`The drive with this folder on ${{ computer: host }} has no Trash.`
        : gt`The drive with this file on ${{ computer: host }} has no Trash.`;
    }
    if (reason === "no-access") {
      return gt`Nostreka can’t access the Trash on ${{ computer: host }}.`;
    }
    return detail
      ? gt`Couldn’t move this to the Trash on ${{ computer: host }}. ${{ detail }}`
      : gt`Couldn’t move this to the Trash on ${{ computer: host }}.`;
  };

  const restoreCollision = (
    origPath: string,
    revisionId: string,
    suggestedName: string,
    fromTrash: boolean,
  ) => {
    const origName = origPath.split("/").at(-1) ?? origPath;
    const dir = parentPath(origPath);
    void Dialog.prompt({
      title: gt`“${{ name: origName }}” already exists`,
      message: gt`It will stay as it is. Enter a name for the restored file.`,
      initialValue: suggestedName,
      confirmText: gt`Restore`,
      onConfirm: (value) => {
        const nextName = value.trim();
        if (!nextName || /[/\\]/.test(nextName)) return;
        const toPath = childPath(dir, nextName);
        void restoreFromUndo(origPath, revisionId, toPath, fromTrash);
      },
    });
  };

  const restoreFromUndo = (
    origPath: string,
    revisionId: string,
    toPath: string,
    fromTrash: boolean,
  ) =>
    run(async (files) => {
      const res = await files.call<UndoRestoreResult>("undoRestore", {
        path: origPath,
        revisionId,
        toPath,
      });
      if (res.outcome === "exists") {
        restoreCollision(origPath, revisionId, res.suggestedName, fromTrash);
        return null;
      }
      const restoredPath = res.path || toPath;
      const name = restoredPath.split("/").at(-1) ?? restoredPath;
      return {
        text: fromTrash
          ? gt`Restored “${{ name }}” from text history. The copy in the Trash is still there.`
          : gt`Restored “${{ path: restoredPath }}”.`,
      };
    });

  const trashedNotice = (
    entry: SpaceEntry | SpaceConflict,
    result: Extract<TrashResult, { readonly outcome: "trashed" }>,
  ): Notice => ({
    text: gt`Moved “${{ name: entry.name }}” to the Trash on ${{ computer: result.computer.name }}: ${{ location: result.location }}`,
    ...(result.undoRevisionId
      ? {
          detail: gt`Undo restores the text from Nostreka’s history, not from the Trash.`,
          action: {
            label: gt`Undo`,
            onPress: () =>
              void restoreFromUndo(entry.path, result.undoRevisionId!, entry.path, true),
          },
        }
      : {}),
  });

  const permanentDeletedNotice = (
    entry: SpaceEntry | SpaceConflict,
    result: Extract<DeletePermanentlyResult, { readonly outcome: "deleted" }>,
  ): Notice => ({
    text: gt`Permanently deleted “${{ name: entry.name }}”.`,
    ...(result.undoRevisionId
      ? {
          action: {
            label: gt`Undo`,
            onPress: () =>
              void restoreFromUndo(entry.path, result.undoRevisionId!, entry.path, false),
          },
        }
      : {}),
  });

  const checkDeletionStatus = (
    entry: SpaceEntry | SpaceConflict,
    operationId: string,
    mode: "trash" | "permanent",
  ) =>
    void (async () => {
      setBusy(true);
      setNotice({ text: gt`Checking whether “${{ name: entry.name }}” was deleted…` });
      let st: DeletionStatusResult;
      try {
        const files = await openSpaceFiles(spaceId);
        st = await files.call<DeletionStatusResult>("deletionStatus", {
          operationId,
          path: entry.path,
        });
      } catch {
        setBusy(false);
        setNotice({
          text: gt`It’s unclear whether “${{ name: entry.name }}” was deleted. ${{ computer: computerName }} is offline.`,
          problem: true,
          action: {
            label: gt`Check`,
            onPress: () => checkDeletionStatus(entry, operationId, mode),
          },
        });
        return;
      }
      setBusy(false);
      reload();
      if (st.state === "done" && st.result) {
        if (st.result.outcome === "trashed") return setNotice(trashedNotice(entry, st.result));
        if (st.result.outcome === "deleted")
          return setNotice(permanentDeletedNotice(entry, st.result));
        if (st.result.outcome === "partial") {
          return setNotice({
            text: gt`Only part of “${{ name: entry.name }}” was deleted. Files left: ${{ count: st.result.remaining }}.`,
            problem: true,
          });
        }
        if (st.result.outcome === "not-trashed") {
          setNotice(null);
          return openPermanentDelete(entry, st.result);
        }
      }
      if (st.state === "not-done" || st.exists) {
        return setNotice({
          text: gt`“${{ name: entry.name }}” is still here. Nothing was deleted.`,
          action: {
            label: gt`Try again`,
            onPress: () => (mode === "trash" ? remove(entry) : openPermanentDelete(entry)),
          },
        });
      }
      setNotice({
        text: gt`“${{ name: entry.name }}” is no longer here, but it’s unclear whether it’s in the Trash.`,
      });
    })();

  const formatChangedLines = (label: string, group: ChangedPathGroup) => {
    if (!group.count) return null;
    const more = group.count - group.paths.length;
    const list = group.paths.join("\n");
    return more > 0
      ? `${label}:\n${list}\n${gt`and ${{ count: more }} more`}`
      : `${label}:\n${list}`;
  };

  const executePermanentDelete = (entry: SpaceEntry | SpaceConflict, confirmToken: string) => {
    const operationId = makeOperationId();
    void (async () => {
      setBusy(true);
      setNotice(null);
      let res: DeletePermanentlyResult;
      try {
        const files = await openSpaceFiles(spaceId);
        res = await files.call<DeletePermanentlyResult>("deletePermanently", {
          path: entry.path,
          confirmToken,
          operationId,
        });
      } catch (cause) {
        setBusy(false);
        if (isUncertainDeleteError(cause)) {
          checkDeletionStatus(entry, operationId, "permanent");
          return;
        }
        setNotice({ text: explain(cause), problem: true });
        return;
      }
      setBusy(false);
      if (res.outcome === "changed") {
        const directory = "kind" in entry && entry.kind === "directory";
        const groups = [
          formatChangedLines(gt`New`, res.added),
          formatChangedLines(gt`Modified`, res.modified),
          formatChangedLines(gt`Removed`, res.removed),
        ].filter(Boolean);
        void Dialog.confirm({
          title: directory
            ? gt`The contents of “${{ name: entry.name }}” changed`
            : gt`“${{ name: entry.name }}” changed`,
          message: [gt`Nothing was deleted. Since you confirmed:`, ...groups].join("\n\n"),
          confirmText: gt`Delete permanently anyway`,
          destructive: true,
          onConfirm: () => executePermanentDelete(entry, res.confirmToken),
        });
        return;
      }
      reload();
      if (res.outcome === "partial") {
        setNotice({
          text: gt`Only part of “${{ name: entry.name }}” was deleted. Files left: ${{ count: res.remaining }}.`,
          problem: true,
        });
        return;
      }
      setNotice(permanentDeletedNotice(entry, res));
    })();
  };

  const openPermanentDelete = (
    entry: SpaceEntry | SpaceConflict,
    initial?: Extract<TrashResult, { readonly outcome: "not-trashed" }>,
  ) => {
    const showConfirm = (summary: DeleteSummary, confirmToken: string, reasonBlock?: string) => {
      const body = reasonBlock
        ? `${reasonBlock}\n${gt`Nothing was deleted.`}\n\n${formatSummaryText(entry, summary)}`
        : formatSummaryText(entry, summary);
      void Dialog.confirm({
        title: gt`Delete “${{ name: entry.name }}” permanently?`,
        message: body,
        confirmText: gt`Delete permanently`,
        destructive: true,
        onConfirm: () => executePermanentDelete(entry, confirmToken),
      });
    };
    if (initial) {
      const reasonBlock = formatReasonText(
        entry,
        initial.reason,
        initial.detail,
        initial.computer.name || computerName,
      );
      showConfirm(initial.summary, initial.confirmToken, reasonBlock);
      return;
    }
    const directory = "kind" in entry && entry.kind === "directory";
    setBusy(true);
    setNotice({ text: gt`Checking contents…` });
    void openSpaceFiles(spaceId)
      .then((files) =>
        files.call<DeletePreviewResult>("deletePreview", {
          path: entry.path,
          expectedKind: directory ? "folder" : "file",
        }),
      )
      .then(
        (preview) => {
          setBusy(false);
          setNotice(null);
          showConfirm(preview.summary, preview.confirmToken);
        },
        (cause) => {
          setBusy(false);
          setNotice({ text: explain(cause), problem: true });
        },
      );
  };

  const remove = (entry: SpaceEntry | SpaceConflict) => {
    if (!data?.trash) {
      setNotice({
        text: gt`Update Nostreka on ${{ computer: computerName }} to delete files to the Trash.`,
        problem: true,
      });
      return;
    }
    const directory = "kind" in entry && entry.kind === "directory";
    const expectedKind = directory ? "folder" : "file";
    const operationId = makeOperationId();
    void (async () => {
      setBusy(true);
      setNotice(null);
      try {
        const files = await openSpaceFiles(spaceId);
        const res = await files.call<TrashResult>("trash", {
          path: entry.path,
          baseRevisionId: entry.revisionId,
          expectedKind,
          operationId,
        });
        setBusy(false);
        if (res.outcome === "not-trashed") {
          openPermanentDelete(entry, res);
          return;
        }
        reload();
        setNotice(trashedNotice(entry, res));
      } catch (cause) {
        setBusy(false);
        if (fileErrorStatus(cause) === 409) {
          reload();
          setNotice({
            text: gt`“${{ name: entry.name }}” changed in the meantime. Nothing was deleted.`,
            problem: true,
          });
          return;
        }
        if (isUncertainDeleteError(cause)) {
          checkDeletionStatus(entry, operationId, "trash");
          return;
        }
        setNotice({ text: explain(cause), problem: true });
      }
    })();
  };

  const openLinks = (target?: LinkTarget) => {
    if (!data?.linkActions) {
      setNotice({ text: gt`Update Nostreka on ${{ computer: computerName }} to share by link.` });
      return;
    }
    setSheet(target ? { kind: "create-link", target } : { kind: "links" });
  };
  const canCreateLink = writable && !space.archived;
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
    ...(canCreateLink
      ? [
          {
            id: "create-link",
            title: entry.kind === "directory" ? gt`Receive files by link` : gt`Share by link`,
            icon: "link",
            disabled: blocked,
            onPress: () =>
              openLinks({
                path: entry.path,
                name: entry.name,
                receive: entry.kind === "directory",
              }),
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
          {
            id: "delete-permanently",
            title: gt`Delete permanently…`,
            icon: "trash.slash",
            destructive: true,
            disabled: blocked,
            onPress: () => openPermanentDelete(entry),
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
  const add =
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
          ...(canCreateLink
            ? [
                {
                  id: "receive",
                  title: gt`Receive files by link`,
                  icon: "link",
                  onPress: () =>
                    openLinks({ path, name: folders.at(-1) ?? spaceName, receive: true }),
                },
              ]
            : []),
        ]}
      />
    ) : null;
  const content = (
    <>
      <AnimatedLegendList
        renderScrollComponent={NativeScrollView}
        data={entries}
        extraData={{ colors, blocked, writable, canCreateLink, data }}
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
            {embedded ? (
              childProjects.map((project) => (
                <Pressable
                  key={project.id}
                  accessibilityRole="button"
                  onPress={() => navigation.navigate("SpaceFiles", { spaceId: project.id })}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    minHeight: 48,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.line,
                  }}
                >
                  <SymbolView name="folder" size={20} tintColor={colors.accent} />
                  <Text style={{ flex: 1, color: colors.text, fontSize: 16 }}>
                    {displaySpaceName(project, gt) ?? project.id}
                  </Text>
                  <SymbolView name="chevron.right" size={12} tintColor={colors.muted} />
                </Pressable>
              ))
            ) : childProjects.length ? (
              <View style={{ alignItems: "flex-start", marginStart: -8 }}>
                <Action
                  label={gt({ context: "projects inside a Space" })`Projects`}
                  onPress={() => navigation.navigate("Space", { spaceId }, { pop: true })}
                />
              </View>
            ) : null}
            {data ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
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
                    Platform.OS === "ios" && { lineHeight: 20 },
                    { flex: 1 },
                    {
                      backgroundColor: colors.quiet,
                      borderColor: colors.rim,
                      borderWidth: 1,
                      color: colors.text,
                    },
                  ]}
                />
                <Action label={gt`Links`} disabled={blocked} onPress={() => openLinks()} />
                {embedded ? add : null}
              </View>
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
        ListFooterComponent={
          data && !path ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setSheet({ kind: "deleted-texts" })}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingHorizontal: 16,
                minHeight: 52,
                marginTop: 8,
              }}
            >
              <SymbolView name="doc" size={18} tintColor={colors.muted} />
              <Text style={{ color: colors.accent, fontSize: 15 }}>{gt`Deleted texts`}</Text>
            </Pressable>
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
            ) : notice?.detail ? (
              <Text style={{ color: colors.muted, fontSize: 12 }}>{notice.detail}</Text>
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
              {notice?.action ? (
                <Action
                  label={notice.action.label}
                  disabled={busy}
                  onPress={notice.action.onPress}
                />
              ) : null}
              <Action
                label={gt({ context: "verb, closes a message" })`Close`}
                onPress={() => setNotice(null)}
              />
            </>
          )}
        </View>
      ) : null}
      {sheet?.kind === "links" && data?.linkActions ? (
        <FileLinks
          actions={data.linkActions}
          spaceName={spaceName}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "create-link" && data?.linkActions && canCreateLink ? (
        <CreateFileLink
          actions={data.linkActions}
          target={sheet.target}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "replace" ? (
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
      ) : sheet?.kind === "deleted-texts" ? (
        <DeletedTexts
          spaceId={spaceId}
          computerName={computerName}
          writable={writable}
          onRestore={(row: DeletedTextRow) => {
            setSheet(null);
            void restoreFromUndo(row.path, row.revisionId, row.path, false);
          }}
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
    </>
  );
  if (embedded) return content;
  return (
    <TetFrame
      title={folders.at(-1) ?? pageSpaceName(space, catalog?.spaces, gt) ?? spaceName}
      action={add}
    >
      {content}
    </TetFrame>
  );
}
