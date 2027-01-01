import { useAtom, useAtomValue } from "@effect/atom-react";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import { projectlessDraftKey } from "../state/new-task-draft-key";
import {
  composerDraftsLoadedAtom,
  updateComposerDraftSettings,
} from "../state/use-composer-drafts";
import { uuidv4 } from "../lib/uuid";
import { FileScopeBar } from "./FileScopeBar";
import { draftFiles, LibraryPicker, useAddFiles, type LibraryTarget } from "./LibraryPicker";
import { localMatches, mergeHits, type FileScope } from "./fileSearch";
import { useFileSearch } from "./useFileSearch";
import { useOpenFromPage } from "./useOpenFromPage";
import { displaySpaceName, pageSpaceName } from "../i18n/spaceName";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { useGT, useMessages } from "gt-react-native";
import type { Directory } from "expo-file-system";
import { AsyncResult } from "effect/reactivity";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Platform,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import * as Dialog from "../components/ui/Dialog";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { removePickerCacheFiles } from "../lib/composerImages";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import type { FileView } from "../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { useAtomCommand } from "../state/use-atom-command";
import { FileTrash, FileVersions, useDeliveredProblem } from "./DeliveredFiles";
import {
  eachFile,
  moveFiles,
  reversed,
  type BatchOptions,
  type FileOutcome,
  type MoveRow,
} from "./fileBatch";
import {
  createDecisionSender,
  deleteDelivered,
  isDelivered,
  type FileHistory,
} from "./fileHistory";
import { fileVersionLabel } from "./fileState";
import { useLandscapeColors } from "./Landscape";
import { pickSaveFolder, saveIntoFolder } from "./saveToFolder";
import {
  collectEntries,
  collectionRows,
  folderEntry,
  matches,
  movableFiles,
  nextSort,
  searchEntries,
  selectionKey,
  sharedProject,
  setSelected,
  sortEntries,
  toggleSelected,
  type CollectionEntry,
  type CollectionRow,
  type FileSort,
  type FileSelection,
  type LibraryEntry,
  type RecentDocument,
  type SavedItem,
} from "./spaceCollection";
import { copyOf, originalEntry, type FileCopy, type SavedCopy } from "./fileCopies";
import { CreateFileLink, FileLinks } from "./SpaceFileLinks";
import {
  fileSelectionAtom,
  FileRow,
  FileRowFrame,
  FileSelectionBar,
  FileTile,
  IconMenu,
  FolderRow,
  PlaceRow,
  SeriesRow,
} from "./SpaceFileRows";
import { loadCollectionFile } from "./spaceFileSource";
import {
  ChooseFolder,
  CompareCopies,
  DeletedTexts,
  FileOutcomes,
  MoveFile,
  NewTextFile,
  ReplaceFiles,
  useFileDetails,
} from "./SpaceFileSheets";
import {
  childPath,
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
  type SpaceFolder,
  type TrashResult,
  type UndoRestoreResult,
  type UploadCollision,
} from "./spaceFiles";
import { Action, Disclosure, SearchBox, styles } from "./TetControls";
import { TetFrame, useTetRead } from "./TetPage";
import { isSpace, isTetConflict, nostrekaTetClient as tet, type TetThreadRef } from "./tetClient";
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

const moveEntry = (files: SpaceFiles, entry: SpaceEntry, to: string) =>
  files.call("move", {
    from: entry.path,
    to,
    baseRevisionId: entry.revisionId,
    expectedKind: entry.kind === "directory" ? "folder" : "file",
  });

interface Notice {
  readonly text: string;
  readonly detail?: string;
  readonly problem?: boolean;
  readonly action?: { readonly label: string; readonly onPress: () => void };
  /** The deleted file that the action brings back, while it is in the trash. */
  readonly itemId?: string;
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
  | { readonly kind: "trash" }
  | { readonly kind: "versions"; readonly entry: LibraryEntry }
  | { readonly kind: "copy"; readonly entry: LibraryEntry }
  | { readonly kind: "move"; readonly entry: SpaceEntry }
  | { readonly kind: "move-selected"; readonly files: readonly SpaceFile[] }
  | { readonly kind: "move-outcome"; readonly outcome: BatchOutcome<MovingFile> & Moving }
  | {
      readonly kind: "save-outcome";
      readonly outcome: BatchOutcome<SavingFile>;
      readonly folder: Directory;
    }
  | { readonly kind: "compare"; readonly conflict: SpaceConflict };

interface MovingFile extends MoveRow {
  readonly key: string;
  readonly name: string;
}
interface SavingFile {
  readonly key: string;
  readonly name: string;
  readonly entry: CollectionEntry;
}
interface Moving {
  /** Brings files back to where they were. */
  readonly undoing: boolean;
}
/** What all attempts at one batch did together. */
interface BatchOutcome<Row> {
  readonly done: readonly Row[];
  readonly left: readonly (Row & FileOutcome)[];
}
const NOTHING_YET = { done: [], left: [] };

type ListRow =
  | { readonly kind: "folder"; readonly key: string; readonly folder: SpaceFolder }
  | { readonly kind: "tiles"; readonly key: string; readonly entries: readonly CollectionEntry[] }
  | CollectionRow;

const TILE_GAP = 8;
const TILE_WIDTH = 104;

const announce = (text: string) =>
  AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });

const NO_FILE = { kind: "file", size: 0, mtimeMs: 0, mime: "", revisionId: "" } as const;

const makeOperationId = () =>
  `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const isUncertainDeleteError = (cause: unknown) => {
  const code = fileErrorStatus(cause);
  return code === undefined || code === null || code === 502 || code === 503 || code === 504;
};

/** Tells a screen reader about the start and each quarter, not about every file. */
function announceSteps(total: number) {
  let told = -1;
  return (done: number, step: string) => {
    const quarter = total < 8 ? 0 : Math.floor((done * 4) / total);
    if (quarter === told || done >= total) return;
    told = quarter;
    announce(step);
  };
}

async function moveBatch(
  spaceId: string,
  rows: readonly (MovingFile & Partial<FileOutcome>)[],
  options: BatchOptions & { readonly rename: boolean },
): Promise<(MovingFile & FileOutcome)[]> {
  let files: SpaceFiles;
  try {
    files = await openSpaceFiles(spaceId, options.signal);
  } catch (error) {
    // No file was touched, and what earlier attempts did must stay known.
    const refused = [401, 403].includes(fileErrorStatus(error) ?? 0);
    return rows.map((row) => ({
      ...row,
      state: row.state === "unsure" ? "unsure" : refused ? "refused" : "waiting",
    }));
  }
  return moveFiles<MovingFile & Partial<FileOutcome>>(rows, {
    ...options,
    move: (from, to, baseRevisionId) =>
      files.call<{ readonly revisionId?: string }>("move", {
        from,
        to,
        baseRevisionId,
        expectedKind: "file",
      }),
    stat: (path) => files.call<SpaceEntry>("stat", { path }),
  });
}

/** Stop also ends the file that is on its way. */
function saveBatch(
  rows: readonly SavingFile[],
  folder: Directory,
  {
    signal,
    stop,
    begin,
    progress,
  }: {
    readonly signal: AbortSignal;
    readonly stop: () => void;
    readonly begin: (index: number) => void;
    readonly progress: (index: number, done: number, total: number) => void;
  },
) {
  return eachFile<SavingFile>(
    rows,
    async (row) => {
      const { entry } = row;
      const index = rows.indexOf(row);
      begin(index);
      progress(index, 0, 0);
      try {
        const { copy } = await loadCollectionFile(entry, entry.revisionId, signal, (done, total) =>
          progress(index, done, total),
        );
        await saveIntoFolder(folder, copy.uri).finally(copy.dispose);
      } catch (error) {
        if (signal.aborted) return { state: "waiting" };
        const status = fileErrorStatus(error);
        // Without a connection every other file would only wait for its own timeout.
        if (status === null || status === 503) stop();
        throw error;
      }
    },
    { signal },
  );
}

/** An older home does not know the method, and that is no failure. */
async function readIfKnown<T>(read: Promise<T>, none: T): Promise<T> {
  try {
    return await read;
  } catch (error) {
    const status = fileErrorStatus(error);
    if (status === 403 || status === 404) return none;
    throw error;
  }
}

const NO_DOCUMENTS = { documents: [] as readonly RecentDocument[], partial: false };

/** What the home knows beside the folder. Each source loads and fails on its own. */
function useKnownFiles(spaceId: string, atTop: boolean, hasProjects: boolean, hasCopies: boolean) {
  const library = useTetRead(
    useCallback(
      async (signal: AbortSignal): Promise<readonly SavedItem[]> =>
        atTop
          ? readIfKnown(tet.call<readonly SavedItem[]>("library", spaceId, {}, signal), [])
          : [],
      [spaceId, atTop],
    ),
    true,
  );
  const documents = useTetRead(
    useCallback(
      async (signal: AbortSignal): Promise<typeof NO_DOCUMENTS> =>
        hasProjects
          ? readIfKnown(
              tet.call<typeof NO_DOCUMENTS>("spaceDocuments", spaceId, {}, signal),
              NO_DOCUMENTS,
            )
          : NO_DOCUMENTS,
      [spaceId, hasProjects],
    ),
    true,
  );
  const copies = useTetRead(
    useCallback(
      async (signal: AbortSignal): Promise<readonly FileCopy[]> =>
        hasCopies
          ? readIfKnown(tet.call<readonly FileCopy[]>("fileCopies", spaceId, {}, signal), [])
          : [],
      [spaceId, hasCopies],
    ),
    true,
  );
  return {
    copies: copies.last ?? [],
    library: library.last ?? [],
    documents: documents.last?.documents ?? [],
    loaded: library.data !== undefined && documents.data !== undefined,
    partial:
      library.error !== undefined ||
      copies.error !== undefined ||
      documents.error !== undefined ||
      documents.last?.partial === true,
    reload: () => {
      library.reload();
      documents.reload();
      copies.reload();
    },
  };
}

export function SpaceFilesScreen({
  route,
}: StaticScreenProps<{
  spaceId: string;
  path?: string;
  picker?: LibraryTarget;
  thread?: TetThreadRef;
  show?: CollectionEntry;
}>) {
  return <SpaceFileList {...route.params} />;
}

export function SpaceFileList({
  spaceId,
  path = "",
  embedded = false,
  picker,
  thread,
  show,
}: {
  picker?: LibraryTarget;
  thread?: TetThreadRef;
  show?: CollectionEntry;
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
  const { projectsOf, findSpace, owningSpaceOf, projectsVersion } = useThreadSpaces();
  const space = catalog?.spaces.find((row) => row.id === spaceId);
  const childProjects = path ? [] : projectsOf(spaceId);
  const spaceName = displaySpaceName(findSpace(spaceId), gt) ?? gt`Files`;
  const read = useCallback(
    async (signal: AbortSignal) =>
      listSpaceFolder(await openSpaceFiles(spaceId, signal), path, signal),
    [spaceId, path],
  );
  const { data, last: listing, error, status, reload } = useTetRead(read, true);
  const known = useKnownFiles(
    spaceId,
    !path,
    !path && space !== undefined && isSpace(space) && childProjects.length > 0,
    catalog?.fileCopiesVersion === 1,
  );
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selectionId] = useState(uuidv4);
  const [picked, setSelection] = useAtom(fileSelectionAtom(selectionId));
  const selection = picked ?? (picker ? new Map<string, CollectionEntry>() : null);
  const { add: addFiles, adding } = useAddFiles();
  const openDraft = useOpenFromPage();
  const draftsReady = useAtomValue(composerDraftsLoadedAtom);
  const root = owningSpaceOf(spaceId);
  const origin = picker
    ? picker.draftKey === undefined
      ? (catalog?.contact ?? undefined)
      : picker.thread
    : thread;
  const [scope, setScope] = useState<FileScope>(() =>
    path
      ? { kind: "folder", id: spaceId, path }
      : spaceId === root
        ? { kind: "space" }
        : { kind: "project", id: spaceId },
  );
  const searchable = catalog?.fileSearchVersion === 1;
  const browsing =
    scope.kind === "folder"
      ? scope.path === path
      : scope.kind === "space"
        ? root === spaceId && !path
        : scope.kind === "project" && scope.id === spaceId && !path;
  const searching = searchable && (!!filter.trim() || !!picker || !browsing);
  const search = useFileSearch(root, scope, filter.trim(), searching);
  const initial = useRef(show);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open the delivered version over Files once, so Back returns to its Space.
  useEffect(() => {
    if (!initial.current) return;
    navigation.dispatch(StackActions.push("SpaceFile", { entry: initial.current, selectionId }));
    initial.current = undefined;
  }, [navigation, selectionId]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [transfer, setTransfer] = useState<{
    name: string;
    done: number;
    total: number;
    /** How far a batch of files is. */
    step?: string | undefined;
  } | null>(null);
  const [stopping, setStopping] = useState(false);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const running = useRef<AbortController | null>(null);
  const moving = useRef(false);
  const closed = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels a transfer when its folder closes
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      // A move that is halfway goes on to its end.
      if (!moving.current) running.current?.abort();
    };
  }, []);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const view: FileView =
    (AsyncResult.isSuccess(preferences) ? preferences.value.fileView : undefined) ?? "list";
  const [sort, setSort] = useState<FileSort | null>(null);
  const window = useWindowDimensions();
  const [measured, setMeasured] = useState<number | null>(null);
  // Larger text gets wider tiles, so that the names under them stay readable.
  const tileWidth = TILE_WIDTH * Math.min(Math.max(window.fontScale, 1), 1.6);
  const roomForTiles = (measured ?? window.width) - 32;
  const columns = Math.max(1, Math.floor((roomForTiles + TILE_GAP) / (tileWidth + TILE_GAP)));
  const tileSize = Math.floor((roomForTiles - TILE_GAP * (columns - 1)) / columns);

  const reloadAll = () => {
    reload();
    known.reload();
  };
  const writable = grant === "online" && !!data && !!space;
  /** Only a home that keeps the files of conversations has versions and a trash for them. */
  const keepsFiles = catalog?.fileDeliveryVersion === 1;
  const correctable = keepsFiles && grant === "online" && !!space;
  const copiesFiles = correctable && writable && catalog?.fileCopiesVersion === 1;
  const deliveredProblem = useDeliveredProblem();
  const [sendOnce] = useState(() => createDecisionSender(tet, uuidv4));
  const blocked = busy || transfer !== null || adding;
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
      progress: (name: string, done: number, total: number, step?: string) => void,
      stop: () => void,
    ) => Promise<void>,
  ) => {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setStopping(false);
    setNotice(null);
    setTransfer({ name, done: 0, total: 0 });
    try {
      await task(
        controller.signal,
        (current, done, total, step) => setTransfer({ name: current, done, total, step }),
        () => controller.abort(),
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

  const copyLabel = (entry: CollectionEntry) => {
    const copy = copyOf(known.copies, entry);
    if (!copy) return undefined;
    if (!copy.source) return copy.changed ? gt`Changed copy` : gt`Independent copy`;
    const version = fileVersionLabel(copy.source.version);
    return copy.changed
      ? gt`Changed copy of ${{ version }}`
      : gt`Independent copy of ${{ version }}`;
  };
  const open = (entry: CollectionEntry, revisionId?: string) => {
    Keyboard.dismiss();
    navigation.dispatch(
      StackActions.push("SpaceFile", { entry, revisionId, selectionId, copy: copyLabel(entry) }),
    );
  };

  /** Changes a file that the home itself keeps, which needs no computer with a folder. */
  const runDelivered = async (operation: () => Promise<Notice>) => {
    setBusy(true);
    setNotice(null);
    let next: Notice;
    try {
      next = await operation();
    } catch (cause) {
      next = { text: deliveredProblem(cause), problem: true };
    }
    setNotice(next);
    setBusy(false);
    known.reload();
  };
  const restoreDelivered = ({ spaceId: home, itemId }: LibraryEntry) =>
    runDelivered(async () => {
      await tet.call("restoreFile", home, { id: itemId });
      return { text: gt`Restored to Files. Messages still don’t show it.` };
    });
  const removeDelivered = (entry: LibraryEntry) => {
    const { name } = entry;
    const count = entry.versions.length;
    void Dialog.confirm({
      title: gt`Delete “${{ name }}”?`,
      message: [
        count > 1
          ? gt`The file goes to the trash with all its versions (${{ count }}). Messages it was sent in will no longer show it.`
          : gt`The file goes to the trash. Messages it was sent in will no longer show it.`,
        gt`Copies in folders and versions saved separately stay.`,
      ].join("\n\n"),
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () =>
        void runDelivered(async () =>
          (await deleteDelivered(tet, entry)) === "newer"
            ? {
                text: gt`“${{ name }}” has a newer version. Nothing was deleted.`,
                problem: true,
              }
            : {
                text: gt`Moved “${{ name }}” to the trash.`,
                action: { label: gt`Undo`, onPress: () => void restoreDelivered(entry) },
                itemId: entry.itemId,
              },
        ),
    });
  };

  const saveCopy = (entry: LibraryEntry, folder: string) =>
    runDelivered(async () => {
      const { path: saved } = await sendOnce<SavedCopy>(spaceId, {
        method: "copyFile",
        id: entry.itemId,
        revisionId: entry.revisionId,
        folder,
      });
      reload();
      return {
        text: gt`Saved a separate copy: ${{ path: saved }}`,
        ...(folder === path
          ? {}
          : { action: { label: gt`Open folder`, onPress: () => openFolder(folder) } }),
      };
    });
  const openOriginal = ({ id, revisionId }: NonNullable<FileCopy["source"]>) =>
    void tet
      .call<FileHistory>("fileHistory", spaceId, { id, revisionId })
      .then((history) => open(originalEntry(spaceId, history), revisionId))
      .catch((cause) => setNotice({ text: deliveredProblem(cause), problem: true }));
  const addAsVersion = (file: SpaceFile, { itemId, source }: FileCopy) => {
    if (!source) return;
    const { name } = source;
    void Dialog.confirm({
      title: gt`Add this copy as a new version?`,
      message: [
        gt`What “${{ copy: file.name }}” holds now becomes the current version of “${{ name }}”. You can undo it.`,
        ...(source.revisionId === source.currentRevisionId
          ? []
          : [
              gt`The original has a newer version than the one this copy was made from. It stays in the history.`,
            ]),
        gt`Messages keep opening the version they were sent with. The copy stays in its folder.`,
      ].join("\n\n"),
      confirmText: gt`Add version`,
      onConfirm: () =>
        void runDelivered(async () => {
          try {
            const { correction } = await sendOnce(spaceId, {
              method: "useFileCopy",
              itemId,
              revisionId: file.revisionId,
              baseRevisionId: source.currentRevisionId,
            });
            if (!correction) return { text: gt`This is already the current content.` };
            return {
              text: gt`Added a new version of “${{ name }}”.`,
              action: {
                label: gt`Undo`,
                onPress: () =>
                  void runDelivered(async () => {
                    await tet.call("undoFileCorrection", spaceId, { id: correction.id });
                    return { text: gt`Undone.` };
                  }),
              },
            };
          } catch (cause) {
            if (!isTetConflict(cause)) throw cause;
            reload();
            return {
              text: gt`The copy or the original changed in the meantime. Nothing was added.`,
              problem: true,
            };
          }
        }),
    });
  };

  const share = (entry: CollectionEntry) =>
    void start(entry.name, async (signal, progress) => {
      const { copy } = await loadCollectionFile(entry, entry.revisionId, signal, (done, total) =>
        progress(entry.name, done, total),
      );
      await copy.share(signal).finally(copy.dispose);
    });

  const deselect = (keys: ReadonlySet<string>) =>
    setSelection((current) => {
      const left = [...(current ?? [])].filter(([key]) => !keys.has(key));
      return left.length ? new Map(left) : null;
    });

  /** The live region of the message speaks on Android only. */
  const finish = (next: Notice) => {
    setNotice(next);
    if (Platform.OS === "ios") announce(next.text);
  };

  const move = async (
    rows: readonly (MovingFile & Partial<FileOutcome>)[],
    {
      undoing,
      rename = false,
      before = NOTHING_YET,
    }: Moving & { rename?: boolean; before?: BatchOutcome<MovingFile> },
  ) => {
    moving.current = true;
    await start(rows[0]!.name, async (signal, progress) => {
      const count = rows.length;
      const tell = announceSteps(count);
      const step = (done: number) => {
        const current = Math.min(done + 1, count);
        const text = undoing
          ? gt`Moving back ${{ current }} of ${{ count }}`
          : gt`Moving ${{ current }} of ${{ count }}`;
        progress(rows[current - 1]!.name, 0, 0, text);
        tell(done, text);
      };
      step(0);
      const outcomes = await moveBatch(spaceId, rows, { signal, rename, progress: step });
      const results = undoing
        ? outcomes.map((row) =>
            row.state === "changed" ? { ...row, state: "newer" as const } : row,
          )
        : outcomes;
      const isDone = ({ state }: FileOutcome) => state === "done";
      const done = [...before.done, ...results.filter(isDone)];
      const left = [...before.left, ...results.filter((row) => !isDone(row))];
      deselect(
        new Set(
          results.flatMap(({ key, state }) =>
            ["done", "gone", "other"].includes(state) ? [key] : [],
          ),
        ),
      );
      const outcome = { done, left, undoing };
      if (left.length && closed.current)
        Dialog.alert(
          gt`Not moved: ${{ count: left.length }}`,
          left.map(({ name }) => name).join("\n"),
        );
      else if (left.length) setSheet({ kind: "move-outcome", outcome });
      else
        finish({
          text: undoing
            ? gt`Moved back: ${{ count: done.length }}`
            : gt`Moved: ${{ count: done.length }}`,
          ...(undoing
            ? {}
            : { action: { label: gt`Undo`, onPress: () => void moveBack(outcome) } }),
        });
    });
    moving.current = false;
    reload();
  };
  const moveBack = ({ done }: BatchOutcome<MovingFile>) =>
    move(
      reversed(done).map((row) => ({
        ...row,
        key: selectionKey(folderEntry(spaceId, { ...NO_FILE, name: row.name, path: row.from })),
      })),
      { undoing: true },
    );
  const moveSelected = (picked: readonly SpaceFile[], folder: string) => {
    const keyOf = (file: SpaceFile) => selectionKey(folderEntry(spaceId, file));
    const there = picked.filter(({ path: from }) => parentPath(from) === folder);
    const rows = picked
      .filter((file) => !there.includes(file))
      .map((file) => ({
        key: keyOf(file),
        name: file.name,
        from: file.path,
        to: childPath(folder, file.name),
        revisionId: file.revisionId,
      }));
    deselect(new Set(there.map(keyOf)));
    if (rows.length) void move(rows, { undoing: false });
  };
  /** Trying again takes the version that the folder has now. */
  const refreshed = <Row extends { readonly name: string } & FileOutcome>(
    row: Row,
    from: string,
    update: (file: SpaceFile) => Partial<Row>,
  ): Row => {
    const file = [...(listing?.entries ?? []), ...(listing?.nested ?? [])].find(
      (entry) => entry.path === from,
    );
    return row.state === "changed" && file?.kind === "file" ? { ...row, ...update(file) } : row;
  };

  /** The person picks a folder of the phone once, and every file goes there. */
  const saveAll = async (
    rows: readonly SavingFile[],
    into?: Directory,
    before: BatchOutcome<SavingFile> = NOTHING_YET,
  ) => {
    const folder = into ?? (await pickSaveFolder().catch(() => undefined));
    if (folder === null) return;
    if (!folder) {
      finish({ text: gt`Could not open the folder picker.`, problem: true });
      return;
    }
    await start(rows[0]!.name, async (signal, progress, stop) => {
      const count = rows.length;
      const tell = announceSteps(count);
      const results = await saveBatch(rows, folder, {
        signal,
        stop,
        begin: (index) => tell(index, gt`Saving ${{ current: index + 1 }} of ${{ count }}`),
        progress: (index, done, total) =>
          progress(
            rows[index]!.name,
            done,
            total,
            gt`Saving ${{ current: index + 1 }} of ${{ count }}`,
          ),
      });
      const done = [...before.done, ...results.filter(({ state }) => state === "done")];
      const left = [...before.left, ...results.filter(({ state }) => state !== "done")];
      if (!left.length) return finish({ text: gt`Saved: ${{ count: done.length }}` });
      setSheet({ kind: "save-outcome", outcome: { done, left }, folder });
      // Trying again needs the versions that are there now.
      reload();
    });
  };
  const saveSelected = (picked: FileSelection) => {
    const [first, ...rest] = picked.values();
    if (first && !rest.length) return share(first);
    return void saveAll([...picked].map(([key, entry]) => ({ key, name: entry.name, entry })));
  };

  const create = async (
    name: string,
    action: (files: SpaceFiles, target: string) => Promise<unknown>,
    folder = path,
  ) => {
    if (!name || /[/\\]/.test(name)) {
      const text = gt`This name can’t be used.`;
      setNotice({ text, problem: true });
      return text;
    }
    const result = await run(async (files) => {
      await action(files, childPath(folder, name));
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
        void create(
          name,
          (files, target) => moveEntry(files, entry, target),
          parentPath(entry.path),
        );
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

  const computerName = listing?.computer?.name || gt`the storage computer`;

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
  const copyItems = (file: SpaceFile): AppBarMenuItem[] => {
    const copy = copyOf(known.copies, folderEntry(spaceId, file));
    const source = copy?.source;
    if (!source) return [];
    return [
      {
        id: "original",
        title: gt`Show the original`,
        icon: "clock",
        disabled: blocked,
        onPress: () => openOriginal(source),
      },
      ...(copy.changed && copiesFiles
        ? [
            {
              id: "use-copy",
              title: gt`Add as a new version of the original…`,
              icon: "arrow.uturn.backward",
              disabled: blocked,
              onPress: () => addAsVersion(file, copy),
            },
          ]
        : []),
    ];
  };
  const menuItems = (entry: SpaceEntry): AppBarMenuItem[] => [
    ...(entry.kind === "file"
      ? [
          {
            id: "share",
            title: gt`Save or share`,
            icon: "square.and.arrow.up",
            disabled: blocked,
            onPress: () => share(folderEntry(spaceId, entry)),
          },
          ...copyItems(entry),
        ]
      : []),
    ...(canCreateLink
      ? [
          {
            id: "create-link",
            title: entry.kind === "directory" ? gt`Receive files by link` : gt`Share by link`,
            subtitle:
              entry.kind === "directory"
                ? gt`Anyone with the link can send files here, without an account.`
                : gt`Anyone with the link can open it, without an account.`,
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

  const itemsOf = (entry: CollectionEntry): AppBarMenuItem[] =>
    entry.source === "folder"
      ? menuItems(entry.file)
      : [
          {
            id: "share",
            title: gt`Save or share`,
            icon: "square.and.arrow.up",
            disabled: blocked,
            onPress: () => share(entry),
          },
          ...(copiesFiles && isDelivered(entry)
            ? [
                {
                  id: "copy",
                  title: gt`Save a copy in folder…`,
                  subtitle: gt`A separate file. Changes to it won’t update the original.`,
                  icon: "folder.badge.plus",
                  disabled: blocked,
                  onPress: () => setSheet({ kind: "copy", entry }),
                },
              ]
            : []),
          ...(keepsFiles && isDelivered(entry)
            ? [
                {
                  id: "versions",
                  title: gt`Versions…`,
                  icon: "clock",
                  disabled: blocked,
                  onPress: () => setSheet({ kind: "versions", entry }),
                },
              ]
            : []),
          ...(correctable && isDelivered(entry)
            ? [
                {
                  id: "delete",
                  title: gt`Delete`,
                  icon: "trash",
                  destructive: true,
                  disabled: blocked,
                  onPress: () => removeDelivered(entry),
                },
              ]
            : []),
        ];

  const folders = path.split("/").filter(Boolean);
  const query = filter.trim();
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const byName = (a: { name: string }, b: { name: string }) => names.compare(a.name, b.name);
  const listed = listing?.entries ?? [];
  const shownFolders = listed
    .filter((entry) => entry.kind === "directory")
    .filter((entry) => matches(entry.name, query))
    .sort((a, b) => (sort?.by === "name" && sort.descending ? byName(b, a) : byName(a, b)));
  const files = listed.filter((entry) => entry.kind === "file");
  const projects = childProjects.map((project) => ({
    id: project.id,
    name: displaySpaceName(project, gt) ?? project.id,
  }));
  const shownProjects = projects.filter(({ name }) => matches(name, query)).sort(byName);
  const collection = path
    ? []
    : collectEntries({
        spaceId,
        projects: new Map(projects.map(({ id, name }) => [id, name])),
        files: [...files, ...(listing?.nested ?? [])],
        complete: listing?.nested !== undefined && !listing.nestedTruncated,
        library: known.library,
        documents: known.documents,
      });
  const local = path ? files.map((file) => folderEntry(spaceId, file)) : collection;
  const found = searching
    ? mergeHits(localMatches(local, query, scope), search.page.items, local)
    : query
      ? searchEntries(collection, query)
      : collection;
  const inFolder = !searching && !!path;
  const listedFiles = inFolder
    ? local.filter((entry) => matches(entry.name, query)).sort(byName)
    : found;
  // A search of the home comes in its own order, the best matches first.
  const usualSort: FileSort | null = searching
    ? null
    : path
      ? { by: "name", descending: false }
      : { by: "date", descending: true };
  const shownFiles = sort ? sortEntries(listedFiles, sort, byName) : listedFiles;
  const fileRow = (entry: CollectionEntry) => ({ kind: "file" as const, key: entry.key, entry });
  const fileRows = (): readonly ListRow[] => {
    if (view === "grid")
      return Array.from({ length: Math.ceil(shownFiles.length / columns) }, (_, line) => {
        const entries = shownFiles.slice(line * columns, (line + 1) * columns);
        return { kind: "tiles", key: `tiles:${entries[0]!.key}`, entries };
      });
    // Photos of one day stand together only in the order of time.
    if (searching || path || query || (sort && sort.by !== "date")) return shownFiles.map(fileRow);
    return collectionRows(shownFiles).flatMap((row): readonly CollectionRow[] =>
      row.kind === "series" && expanded.has(row.key) ? [row, ...row.entries.map(fileRow)] : [row],
    );
  };
  const rows: readonly ListRow[] = [
    ...(inFolder
      ? shownFolders.map((folder) => ({ kind: "folder" as const, key: folder.path, folder }))
      : []),
    ...fileRows(),
  ];
  const partial = known.partial || listing?.nestedTruncated === true;
  const withoutSubfolders =
    !path && data !== undefined && data.nested === undefined && shownFolders.length > 0;
  const complete =
    data !== undefined && (path !== "" || (known.loaded && !partial && !withoutSubfolders));
  const movable = selection && writable ? movableFiles(selection, spaceId) : [];
  const unselected = selection
    ? shownFiles.filter((entry) => !selection.has(selectionKey(entry)))
    : [];
  const pickSeries = (entries: readonly CollectionEntry[]) => {
    if (adding) return;
    setSelection((current) =>
      setSelected(
        current,
        entries,
        !entries.every((entry) => current?.has(selectionKey(entry)) === true),
      ),
    );
  };
  const progress = transfer?.total
    ? `${formatAttachmentSize(transfer.done, m, locale)} / ${formatAttachmentSize(transfer.total, m, locale)}`
    : null;
  const openFolder = (folder: string) =>
    navigation.dispatch(StackActions.push("SpaceFiles", { spaceId, path: folder }));
  const groupLabel = {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600" as const,
    paddingTop: 8,
  };
  const places =
    !searching && !path && (shownProjects.length || shownFolders.length) ? (
      <View>
        {shownProjects.length ? (
          <Text accessibilityRole="header" style={groupLabel}>
            {gt({ context: "projects inside a Space" })`Projects`}
          </Text>
        ) : null}
        {shownProjects.map((project) => (
          <PlaceRow
            key={project.id}
            kind="project"
            name={project.name}
            onPress={() =>
              navigation.dispatch(StackActions.push("SpaceFiles", { spaceId: project.id }))
            }
          />
        ))}
        {shownFolders.length ? (
          <Text accessibilityRole="header" style={groupLabel}>
            {gt`Folders`}
          </Text>
        ) : null}
        {/* Menus end where those of the file rows do. */}
        <View style={{ marginRight: selection ? 0 : -8 }}>
          {shownFolders.map((folder) => (
            <FolderRow
              key={folder.path}
              folder={folder}
              onPress={() => openFolder(folder.path)}
              itemsOf={menuItems}
              selecting={selection !== null}
            />
          ))}
        </View>
      </View>
    ) : null;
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
  const currentSort = sort ?? usualSort;
  const sortItem = (
    by: FileSort["by"],
    title: string,
    [ascending, descending]: readonly [string, string],
  ): AppBarMenuItem => ({
    id: `sort-${by}`,
    title,
    selected: currentSort?.by === by,
    ...(currentSort?.by === by
      ? { subtitle: currentSort.descending ? descending : ascending }
      : {}),
    onPress: () => setSort(nextSort(currentSort, by)),
  });
  const viewItem = (value: FileView, title: string): AppBarMenuItem => ({
    id: `view-${value}`,
    title,
    selected: view === value,
    onPress: () => void savePreferences({ fileView: value }),
  });
  const viewMenu = (
    <IconMenu
      icon="slider.horizontal.3"
      label={gt`View and sort`}
      items={[
        viewItem("list", gt({ context: "how files are shown" })`List`),
        viewItem("compact", gt({ context: "how files are shown" })`Compact list`),
        viewItem("grid", gt({ context: "how files are shown" })`Thumbnails`),
        sortItem("date", gt`Sort by date`, [gt`Oldest first`, gt`Newest first`]),
        sortItem("name", gt`Sort by name`, [gt`A to Z`, gt`Z to A`]),
        sortItem("size", gt`Sort by size`, [gt`Smallest first`, gt`Largest first`]),
      ]}
    />
  );
  const hasTrash = keepsFiles && !path;
  const more =
    data || hasTrash ? (
      <IconMenu
        icon="ellipsis"
        label={gt`More file actions`}
        items={[
          ...(hasTrash
            ? [
                {
                  id: "trash",
                  title: gt`Trash`,
                  icon: "trash",
                  onPress: () => setSheet({ kind: "trash" }),
                },
              ]
            : []),
          ...(data
            ? [
                {
                  id: "links",
                  title: gt`Public links`,
                  icon: "link",
                  disabled: blocked,
                  onPress: () => openLinks(),
                },
              ]
            : []),
          ...(path || !data
            ? []
            : [
                {
                  id: "deleted-texts",
                  title: gt`Deleted texts`,
                  icon: hasTrash ? "doc.text" : "trash",
                  onPress: () => setSheet({ kind: "deleted-texts" }),
                },
              ]),
        ]}
      />
    ) : null;
  const ask = async () => {
    if (!selection?.size || !catalog) return;
    const owners = new Set([...selection.values()].map((entry) => owningSpaceOf(entry.spaceId)));
    if (picker) for (const file of draftFiles(picker)) owners.add(owningSpaceOf(file.space));
    if (owners.size !== 1) {
      setNotice({ problem: true, text: gt`Choose files from one Space and its projects.` });
      return;
    }
    const owner = [...owners][0]!;
    const draftId = projectlessDraftKey(
      "files-" + JSON.stringify([catalog.homeEnvironmentId, owner]),
    );
    setNotice(null);
    if (!picker)
      updateComposerDraftSettings(draftId, {
        spaceId: owner,
        spaceProjectId:
          projectsVersion === 1
            ? sharedProject(
                [...selection.values()],
                owner,
                scope.kind === "project" ? scope.id : spaceId,
              )
            : undefined,
      });
    const failed = await addFiles(
      picker ?? { spaceId: owner, draftKey: draftId, maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES },
      selection,
    );
    if (!failed) return;
    if (failed.size) {
      setSelection(failed);
      setNotice({
        problem: true,
        text: gt`Couldn’t add: ${{ names: [...failed.values()].map((e) => e.name).join(", ") }}`,
      });
      if (!picker && failed.size < selection.size)
        Dialog.alert(gt`Could not attach file`, [...failed.values()].map((e) => e.name).join("\n"));
    }
    if (!navigation.isFocused() || failed.size === selection.size) return;
    if (picker) {
      if (!failed.size) navigation.goBack();
    } else openDraft({ name: "Thread", params: { draft: { projectless: true, draftId } } });
  };
  if (picker && !searchable)
    return picker.draftKey !== undefined && picker.canReuse === false ? (
      <TetFrame title={gt`From Files`}>
        <Text style={{ padding: 16, color: colors.muted }}>{gt`Could not load data.`}</Text>
      </TetFrame>
    ) : (
      <LibraryPicker target={picker} close={() => navigation.goBack()} />
    );
  const content = (
    <>
      <AnimatedLegendList
        renderScrollComponent={NativeScrollView}
        data={rows}
        extraData={{
          colors,
          blocked,
          writable,
          canCreateLink,
          keepsFiles,
          correctable,
          copies: known.copies,
          listing,
          selection,
          expanded,
          view,
          tileSize,
        }}
        onLayout={({ nativeEvent }) => setMeasured(nativeEvent.layout.width)}
        keyExtractor={(row) => row.key}
        getItemType={(row) => row.kind}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingTop: 14, paddingBottom: bottom + 24 }}
        style={{ flex: 1 }}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: 16, gap: 8 }}>
            {space?.archived ? <Text style={{ color: colors.muted }}>{gt`Archived.`}</Text> : null}
            {folders.length ? (
              <View style={{ flexDirection: "row", alignItems: "center", marginRight: -8 }}>
                <View
                  style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}
                >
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
                {viewMenu}
              </View>
            ) : null}
            <View
              style={{ flexDirection: "row", alignItems: "center", marginRight: more ? -8 : 0 }}
            >
              <SearchBox
                label={
                  path
                    ? gt`Filter this folder`
                    : gt({ context: "searches the names and paths of files" })`Search files`
                }
                query={filter}
                onChange={setFilter}
              />
              {picker || searching ? null : add}
              {picker || searching ? null : more}
            </View>
            {searchable ? (
              <FileScopeBar
                root={root}
                spaceId={spaceId}
                path={path}
                thread={origin}
                scope={scope}
                change={setScope}
                search={searching ? search : null}
              />
            ) : null}
            {searching ? null : (
              <>
                {listing?.conflicts.map((conflict) => (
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
                    <View
                      style={[styles.actions, { justifyContent: "flex-start", marginLeft: -8 }]}
                    >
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
                  <View style={styles.buttons}>
                    <Text accessibilityRole="alert" style={{ color: colors.danger, flexShrink: 1 }}>
                      {explain(error)}
                    </Text>
                    <Action label={gt`Try again`} onPress={reloadAll} />
                  </View>
                )}
                {partial && error === undefined ? (
                  <View style={styles.buttons}>
                    <Text style={{ color: colors.muted, flexShrink: 1 }}>
                      {gt`Not all files could be loaded.`}
                    </Text>
                    <Action label={gt`Try again`} onPress={reloadAll} />
                  </View>
                ) : null}
                {withoutSubfolders ? (
                  <Text style={{ color: colors.muted }}>
                    {gt`Files in subfolders are not included here. Open a folder to see them.`}
                  </Text>
                ) : null}
                {query ? (
                  places
                ) : places ? (
                  <Disclosure label={gt`Projects and folders`}>{places}</Disclosure>
                ) : null}
              </>
            )}
            {!path && (rows.length > 0 || (query && !searching)) ? (
              <View style={{ flexDirection: "row", alignItems: "center", marginRight: -8 }}>
                <Text
                  accessibilityRole="header"
                  accessibilityLiveRegion={query ? "polite" : "none"}
                  style={{ flex: 1, color: colors.text, fontSize: 18, fontWeight: "600" }}
                >
                  {query
                    ? gt`Results · ${{ count: found.length }}`
                    : gt({ context: "files, the newest first" })`Recent`}
                </Text>
                {viewMenu}
              </View>
            ) : null}
          </View>
        }
        ListFooterComponent={
          searching && search.more ? <Action label={gt`Load more`} onPress={search.more} /> : null
        }
        ListEmptyComponent={
          (
            searching
              ? !search.busy && !search.incomplete && !search.more
              : complete || (query && listing)
          ) ? (
            <Text style={{ color: colors.muted, textAlign: "center", padding: 24 }}>
              {query || searching
                ? gt`No matches.`
                : path
                  ? gt`This folder is empty.`
                  : writable
                    ? gt`There’s nothing here yet, but you can upload files with the plus button.`
                    : gt`There’s nothing here yet.`}
            </Text>
          ) : undefined
        }
        renderItem={({ item: row }) => {
          if (row.kind === "series")
            return (
              <SeriesRow
                entries={row.entries}
                within={spaceId}
                expanded={expanded.has(row.key)}
                compact={view === "compact"}
                picked={
                  selection
                    ? row.entries.every((entry) => selection.has(selectionKey(entry))) ||
                      (row.entries.some((entry) => selection.has(selectionKey(entry)))
                        ? "mixed"
                        : false)
                    : undefined
                }
                onToggle={() => pickSeries(row.entries)}
                onExpand={() =>
                  setExpanded((current) => {
                    const next = new Set(current);
                    if (!next.delete(row.key)) next.add(row.key);
                    return next;
                  })
                }
              />
            );
          if (row.kind === "folder") {
            const { folder } = row;
            return (
              <FileRowFrame>
                <FolderRow
                  folder={folder}
                  onPress={() => openFolder(folder.path)}
                  itemsOf={menuItems}
                  selecting={selection !== null}
                />
              </FileRowFrame>
            );
          }
          const fileProps = (entry: CollectionEntry) => ({
            entry,
            within: spaceId,
            showPlace: searching || !path,
            picked: selection?.has(selectionKey(entry)),
            copy: copyLabel(entry),
            onOpen: () => open(entry),
            onToggle: () => {
              if (!adding) setSelection((current) => toggleSelected(current, entry));
            },
          });
          if (row.kind === "tiles")
            return (
              <View
                style={{
                  flexDirection: "row",
                  gap: TILE_GAP,
                  paddingHorizontal: 16,
                  paddingTop: TILE_GAP,
                }}
              >
                {row.entries.map((entry) => (
                  <FileTile key={entry.key} {...fileProps(entry)} size={tileSize} />
                ))}
              </View>
            );
          const { entry } = row;
          return (
            <FileRow
              {...fileProps(entry)}
              compact={view === "compact"}
              items={
                picker ||
                (searching && (entry.spaceId !== spaceId || entry.currentRevisionId !== undefined))
                  ? [
                      {
                        id: "open",
                        title: gt({ context: "verb, opens a file" })`Open`,
                        icon: "eye",
                        onPress: () => open(entry),
                      },
                    ]
                  : itemsOf(entry)
              }
            />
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
              paddingBottom: selection ? 6 : Math.max(bottom, 8),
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
              {transfer ? (transfer.step ?? transfer.name) : notice?.text}
            </Text>
            {transfer ? (
              <Text
                numberOfLines={1}
                style={{ color: colors.muted, fontSize: 12, fontVariant: ["tabular-nums"] }}
              >
                {transfer.step
                  ? [transfer.name, progress].filter(Boolean).join(" · ")
                  : (progress ?? gt`Loading…`)}
              </Text>
            ) : notice?.detail ? (
              <Text style={{ color: colors.muted, fontSize: 12 }}>{notice.detail}</Text>
            ) : null}
          </View>
          {transfer ? (
            <Action
              label={
                stopping
                  ? gt`Stopping…`
                  : transfer.step
                    ? gt({ context: "verb, stops work on many files" })`Stop`
                    : gt`Cancel`
              }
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
      {selection ? (
        <FileSelectionBar
          selection={selection}
          onChange={(next) => {
            if (adding) return;
            if (picker && !next) navigation.goBack();
            else setSelection(next);
          }}
          onSelectAll={
            !picker && unselected.length
              ? () => setSelection((current) => setSelected(current, shownFiles, true))
              : undefined
          }
        >
          {searchable ? (
            <Action
              label={
                adding
                  ? gt`Loading files…`
                  : picker
                    ? gt`Add ${{ count: selection.size }}`
                    : gt`Ask about these`
              }
              disabled={blocked || !draftsReady || !selection.size || grant !== "online"}
              onPress={() => void ask()}
            />
          ) : null}
          {picker ? null : (
            <>
              <Action
                label={
                  movable.length && movable.length < selection.size
                    ? gt({
                        context: "verb, moves some of the selected files",
                      })`Move ${{ count: movable.length }}`
                    : gt({ context: "verb, moves a file to another folder" })`Move`
                }
                disabled={!movable.length || blocked}
                onPress={() => setSheet({ kind: "move-selected", files: movable })}
              />
              <Action
                label={gt({ context: "verb, saves files on this phone" })`Save`}
                disabled={!selection.size || blocked}
                onPress={() => saveSelected(selection)}
              />
            </>
          )}
        </FileSelectionBar>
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
      ) : sheet?.kind === "trash" ? (
        <FileTrash
          spaceId={spaceId}
          projectIds={projects.map(({ id }) => id)}
          writable={correctable}
          onChanged={(itemId) => {
            setNotice((current) => (current?.itemId === itemId ? null : current));
            known.reload();
          }}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "versions" ? (
        <FileVersions
          entry={sheet.entry}
          entries={collection}
          writable={correctable}
          onOpen={(entry, revisionId) => {
            setSheet(null);
            open(entry, revisionId);
          }}
          onChanged={known.reload}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "copy" ? (
        <ChooseFolder
          spaceId={spaceId}
          spaceName={spaceName}
          title={gt`Save a copy in folder`}
          subject={sheet.entry.name}
          note={gt`The copy is a separate file. Changes to the copy won’t update the original.`}
          label={gt`Save here`}
          start={path}
          onChoose={(folder) => void saveCopy(sheet.entry, folder)}
          onCreated={reload}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "move" ? (
        <MoveFile
          spaceId={spaceId}
          spaceName={spaceName}
          entries={[sheet.entry]}
          onMove={(folder) => {
            void run(async (files) => {
              await moveEntry(files, sheet.entry, childPath(folder, sheet.entry.name));
              return null;
            });
          }}
          onCreated={reload}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "move-selected" ? (
        <MoveFile
          spaceId={spaceId}
          spaceName={spaceName}
          entries={sheet.files}
          onMove={(folder) => moveSelected(sheet.files, folder)}
          onCreated={reload}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "move-outcome" ? (
        <FileOutcomes
          title={gt`Not moved: ${{ count: sheet.outcome.left.length }}`}
          done={
            sheet.outcome.undoing
              ? gt`Moved back: ${{ count: sheet.outcome.done.length }}`
              : gt`Moved: ${{ count: sheet.outcome.done.length }}`
          }
          left={sheet.outcome.left}
          onAgain={(again) => {
            const { done, left, undoing } = sheet.outcome;
            void move(
              // Undoing never takes another version, which somebody else can have put there.
              undoing
                ? again
                : again.map((row) =>
                    refreshed(row, row.from, ({ revisionId }) => ({ revisionId })),
                  ),
              { undoing, before: { done, left: left.filter((row) => !again.includes(row)) } },
            );
          }}
          onKeepBoth={(taken) => {
            const { done, left, undoing } = sheet.outcome;
            void move(taken, {
              undoing,
              rename: true,
              before: { done, left: left.filter((row) => !taken.includes(row)) },
            });
          }}
          onUndo={
            !sheet.outcome.undoing && sheet.outcome.done.length
              ? () => void moveBack(sheet.outcome)
              : undefined
          }
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "save-outcome" ? (
        <FileOutcomes
          title={gt`Not saved: ${{ count: sheet.outcome.left.length }}`}
          done={gt`Saved: ${{ count: sheet.outcome.done.length }}`}
          left={sheet.outcome.left}
          saving
          onAgain={(again) => {
            const { done, left } = sheet.outcome;
            void saveAll(
              again.map((row) =>
                row.entry.source === "folder" && row.entry.spaceId === spaceId
                  ? refreshed(row, row.entry.file.path, (file) => ({
                      entry: folderEntry(spaceId, file),
                    }))
                  : row,
              ),
              sheet.folder,
              { done, left: left.filter((row) => !again.includes(row)) },
            );
          }}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === "compare" && listing ? (
        <CompareCopies
          spaceId={spaceId}
          conflict={sheet.conflict}
          entries={listing.entries}
          onOpen={(file) => {
            setSheet(null);
            open(folderEntry(spaceId, { mime: "", ...file, kind: "file" }));
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );
  if (embedded) return content;
  return (
    <TetFrame
      title={
        picker
          ? gt`From Files`
          : (folders.at(-1) ?? pageSpaceName(space, catalog?.spaces, gt) ?? spaceName)
      }
    >
      {content}
    </TetFrame>
  );
}
