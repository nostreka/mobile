import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import * as Dialog from "../components/ui/Dialog";
import { ListChoiceRow } from "../components/ui/ListChoiceRow";
import { ListSection } from "../components/ui/ListSection";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { displaySpaceName } from "../i18n/spaceName";
import { uuidv4 } from "../lib/uuid";
import {
  createDecisionSender,
  mergeDecision,
  mergeTargets,
  sameDecision,
  undoableCorrection,
  entryOf,
  versionDecisions,
  type DeletedFile,
  type FileDecision,
  type FileHistory,
  type FileVersion,
} from "./fileHistory";
import { fileVersionLabel } from "./fileState";
import { useLandscapeColors } from "./Landscape";
import { matches, type CollectionEntry, type LibraryEntry } from "./spaceCollection";
import { IconMenu } from "./SpaceFileRows";
import { FileSheet } from "./SpaceFileSheets";
import { fileErrorStatus } from "./spaceFiles";
import { Action, SearchBox, styles } from "./TetControls";
import { isTetConflict, nostrekaTetClient as tet } from "./tetClient";
import { Row, useTetRead } from "./TetPage";
import { useThreadSpaces } from "./useReading";

interface SheetNotice {
  readonly text: string;
  readonly problem?: boolean;
  /** The decision that `action` sends again. */
  readonly decision?: FileDecision;
  readonly action?: { readonly label: string; readonly onPress: () => void };
}

function NoticeLine({ notice, busy }: { notice: SheetNotice | null; busy: boolean }) {
  const colors = useLandscapeColors();
  if (!notice) return null;
  return (
    <View style={[styles.actions, { gap: 8, minHeight: 44 }]}>
      <Text
        accessibilityRole={notice.problem ? "alert" : undefined}
        accessibilityLiveRegion="polite"
        style={{ flex: 1, color: notice.problem ? colors.danger : colors.text }}
      >
        {notice.text}
      </Text>
      {notice.action ? (
        <Action label={notice.action.label} disabled={busy} onPress={notice.action.onPress} />
      ) : null}
    </View>
  );
}

/** What a failed change of a delivered file means for the person. */
export function useDeliveredProblem() {
  const gt = useGT();
  return (error: unknown) =>
    fileErrorStatus(error) === 404
      ? gt`This file or folder is no longer here.`
      : gt`Could not confirm the action. Try again.`;
}

/** The versions of one delivered file, with every correction that can be made to them. */
export function FileVersions({
  entry,
  entries,
  writable,
  onOpen,
  onChanged,
  onClose,
}: {
  entry: LibraryEntry;
  /** Every file on the page, to find the one that this is a version of. */
  entries: readonly CollectionEntry[];
  writable: boolean;
  onOpen: (entry: LibraryEntry, revisionId: string) => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const problemText = useDeliveredProblem();
  const { spaceId } = entry;
  // A merge continues under the file that took the versions.
  const [itemId, setItemId] = useState(entry.itemId);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<SheetNotice | null>(null);
  const [merging, setMerging] = useState(false);
  const [send] = useState(() => createDecisionSender(tet, uuidv4));
  const running = useRef(false);
  const read = useCallback(
    (signal: AbortSignal) => tet.call<FileHistory>("fileHistory", spaceId, { id: itemId }, signal),
    [spaceId, itemId],
  );
  const { data: history, status, reload } = useTetRead(read, true);
  const name = history?.versions.find(({ current }) => current)?.name ?? entry.name;
  const targets = history ? mergeTargets(entries, { spaceId, itemId: history.itemId }) : [];

  const change = async (
    action: () => Promise<SheetNotice>,
    retry: () => void,
    decision?: FileDecision,
  ) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setNotice(null);
    let next: SheetNotice;
    let known = true;
    try {
      next = await action();
    } catch (error) {
      if (isTetConflict(error)) {
        next = {
          text: gt`This file changed in the meantime. Nothing was changed.`,
          problem: true,
        };
      } else {
        // Keeps the history on screen, so that a retry is the same decision.
        known = false;
        next = {
          text: problemText(error),
          problem: true,
          ...(decision && { decision }),
          action: { label: gt`Try again`, onPress: retry },
        };
      }
    }
    running.current = false;
    setBusy(false);
    setNotice(next);
    if (!known) return;
    setMerging(false);
    reload();
    onChanged();
  };
  const undo = (id: string) =>
    void change(
      async () => {
        await tet.call("undoFileCorrection", spaceId, { id });
        return { text: gt`Undone.` };
      },
      () => undo(id),
    );
  const decide = (decision: FileDecision, done: string) =>
    void change(
      async () => {
        const { correction, files } = await send(spaceId, decision);
        if (!correction) return { text: gt`This is already the current content.` };
        if (decision.method === "mergeFiles") setItemId(files[0]?.itemId ?? decision.intoId);
        return {
          text: done,
          action: { label: gt`Undo`, onPress: () => undo(correction.id) },
        };
      },
      () => decide(decision, done),
      decision,
    );

  const dateOf = (at: string) =>
    new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const itemsOf = (version: FileVersion): AppBarMenuItem[] => {
    if (!history || !writable) return [];
    const number = fileVersionLabel(version.version);
    return versionDecisions(history, version).map((decision) => {
      const item = { id: decision.method, disabled: busy };
      switch (decision.method) {
        case "chooseFileVersion":
          return {
            ...item,
            title: gt`Make current`,
            icon: "checkmark.circle",
            onPress: () => decide(decision, gt`${{ version: number }} is now current.`),
          };
        case "restoreFileVersion":
          return {
            ...item,
            title: gt`Restore as a new version`,
            icon: "arrow.uturn.backward",
            onPress: () => decide(decision, gt`Restored ${{ version: number }} as a new version.`),
          };
        default:
          return {
            ...item,
            title: gt`This is a separate file`,
            icon: "doc",
            onPress: () => decide(decision, gt`${{ version: number }} is now a separate file.`),
          };
      }
    });
  };

  if (merging && history)
    return (
      <MergeFile
        name={name}
        history={history}
        targets={targets}
        busy={busy}
        notice={notice}
        onMerge={(decision, target) =>
          decide(decision, gt`Now one file with “${{ name: target.name }}”.`)
        }
        onBack={() => {
          setNotice(null);
          setMerging(false);
        }}
        onClose={onClose}
      />
    );
  const undoable = history && writable ? undoableCorrection(history) : undefined;
  return (
    <FileSheet title={gt`Versions`} onClose={onClose}>
      <View style={{ gap: 4 }}>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>{name}</Text>
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          {gt`Messages keep opening the version they were sent with.`}
        </Text>
      </View>
      <NoticeLine notice={notice} busy={busy} />
      {status}
      <View>
        {history?.versions.map((version) => {
          const items = itemsOf(version);
          const label = [
            fileVersionLabel(version.version),
            version.name,
            dateOf(version.createdAt),
          ].join(" · ");
          const details = [
            ...(version.current ? [gt({ context: "the newest version of a file" })`Current`] : []),
            formatAttachmentSize(version.size, m, locale),
          ].join(" · ");
          return (
            <View
              key={version.revisionId}
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginRight: -8,
                borderBottomWidth: 1,
                borderBottomColor: colors.line,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${label}, ${details}`}
                onPress={() => onOpen(entryOf(entry, history), version.revisionId)}
                style={{
                  flex: 1,
                  gap: 2,
                  minHeight: 56,
                  paddingVertical: 8,
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: colors.text, fontSize: 16 }}>{label}</Text>
                <Text
                  style={{ color: version.current ? colors.accent : colors.muted, fontSize: 13 }}
                >
                  {details}
                </Text>
              </Pressable>
              {items.length ? (
                <IconMenu
                  icon="ellipsis"
                  label={gt`Actions for ${{ name: fileVersionLabel(version.version) }}`}
                  items={items}
                />
              ) : null}
            </View>
          );
        })}
      </View>
      <View style={[styles.buttons, { marginLeft: -8 }]}>
        {writable && targets.length ? (
          <Action
            label={gt`This is a version of…`}
            disabled={busy}
            onPress={() => {
              setNotice(null);
              setMerging(true);
            }}
          />
        ) : null}
        {undoable && !notice?.action ? (
          <Action
            label={gt`Undo the last correction`}
            disabled={busy}
            onPress={() => undo(undoable)}
          />
        ) : null}
      </View>
    </FileSheet>
  );
}

/** Chooses the file that this one is a version of, then which of the two is current. */
function MergeFile({
  name,
  history,
  targets,
  busy,
  notice,
  onMerge,
  onBack,
  onClose,
}: {
  name: string;
  history: FileHistory;
  targets: readonly LibraryEntry[];
  busy: boolean;
  notice: SheetNotice | null;
  onMerge: (decision: FileDecision, target: LibraryEntry) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<LibraryEntry | null>(null);
  const [own, setOwn] = useState(false);
  const dateOf = (at: number) => new Date(at).toLocaleDateString(locale, { dateStyle: "medium" });
  const shown = targets.filter((entry) => matches(entry.name, query.trim()));
  const mine = history.versions.find(({ current }) => current);
  const decision = target && mergeDecision(history, target, own);
  // Trying again repeats the choice that failed, so it must not stand under another one.
  const shownNotice =
    notice?.decision && !(decision && sameDecision(notice.decision, decision)) ? null : notice;
  return (
    <FileSheet title={gt`This is a version of…`} onClose={onClose}>
      <View style={[styles.actions, { justifyContent: "flex-start", marginLeft: -8 }]}>
        <Action
          label={gt`Back`}
          disabled={busy}
          onPress={() => (target ? setTarget(null) : onBack())}
        />
      </View>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>{name}</Text>
      {target && decision ? (
        <>
          <Text accessibilityRole="header" style={{ color: colors.text }}>
            {gt`Which one is current?`}
          </Text>
          <ListSection>
            <ListChoiceRow
              label={target.name}
              description={dateOf(target.at)}
              selected={!own}
              disabled={busy}
              onPress={() => setOwn(false)}
            />
            <ListChoiceRow
              label={name}
              description={mine && dateOf(Date.parse(mine.createdAt))}
              selected={own}
              separated
              disabled={busy}
              onPress={() => setOwn(true)}
            />
          </ListSection>
          <NoticeLine notice={shownNotice} busy={busy} />
          <View style={[styles.actions, { justifyContent: "flex-end" }]}>
            <Action
              label={gt`Combine files`}
              disabled={busy}
              onPress={() => onMerge(decision, target)}
            />
          </View>
        </>
      ) : (
        <>
          <SearchBox label={gt`Search files`} query={query} onChange={setQuery} />
          <View>
            {shown.map((entry) => (
              <Row
                key={entry.key}
                title={entry.name}
                subtitle={dateOf(entry.at)}
                onPress={() => {
                  setOwn(false);
                  setTarget(entry);
                }}
              />
            ))}
          </View>
          {shown.length ? null : <Text style={{ color: colors.muted }}>{gt`No matches.`}</Text>}
        </>
      )}
    </FileSheet>
  );
}

/** The deleted files of a Space and its projects. */
export function FileTrash({
  spaceId,
  projectIds,
  writable,
  onChanged,
  onClose,
}: {
  spaceId: string;
  projectIds: readonly string[];
  writable: boolean;
  /** Names the file that was restored or deleted for good. */
  onChanged: (itemId: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const problemText = useDeliveredProblem();
  const { findSpace } = useThreadSpaces();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<SheetNotice | null>(null);
  const read = useCallback(
    (signal: AbortSignal) => tet.call<readonly DeletedFile[]>("deletedFiles", spaceId, {}, signal),
    [spaceId],
  );
  const { data, status, reload } = useTetRead(read, true);
  const files = data?.filter(
    (file) => file.spaceId === spaceId || projectIds.includes(file.spaceId),
  );

  const run = async (file: DeletedFile, method: "restoreFile" | "purgeFile", done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await tet.call(method, file.spaceId, { id: file.id });
      setNotice({ text: done });
    } catch (error) {
      setNotice({ text: problemText(error), problem: true });
    }
    setBusy(false);
    reload();
    onChanged(file.id);
  };
  const purge = (file: DeletedFile) =>
    void Dialog.confirm({
      title: gt`Delete “${{ name: file.name }}” permanently?`,
      message: gt`All versions will be gone. This can’t be undone. Backups made earlier can still have them.`,
      confirmText: gt`Delete permanently`,
      destructive: true,
      onConfirm: () =>
        void run(file, "purgeFile", gt`Permanently deleted “${{ name: file.name }}”.`),
    });

  return (
    <FileSheet title={gt`Trash`} onClose={onClose}>
      <Text style={{ color: colors.muted, fontSize: 13 }}>
        {gt`Files from conversations. They stay here until you delete them for good.`}
      </Text>
      <NoticeLine notice={notice} busy={busy} />
      {status}
      {files?.length === 0 ? (
        <Text style={{ color: colors.muted }}>{gt`The trash is empty.`}</Text>
      ) : null}
      <View>
        {files?.map((file) => (
          <View
            key={file.id}
            style={{ paddingTop: 10, borderBottomWidth: 1, borderBottomColor: colors.line }}
          >
            <Text style={{ color: colors.text, fontSize: 16 }}>{file.name}</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              {[
                ...(file.spaceId === spaceId
                  ? []
                  : [displaySpaceName(findSpace(file.spaceId), gt) ?? file.spaceId]),
                new Date(file.deletedAt).toLocaleString(locale, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              ].join(" · ")}
            </Text>
            {writable ? (
              <View style={[styles.buttons, { marginLeft: -8 }]}>
                <Action
                  label={gt`Restore`}
                  accessibilityLabel={gt`Restore ${{ name: file.name }}`}
                  disabled={busy}
                  onPress={() =>
                    void run(
                      file,
                      "restoreFile",
                      gt`Restored to Files. Messages still don’t show it.`,
                    )
                  }
                />
                <Action
                  label={gt`Delete permanently…`}
                  accessibilityLabel={gt`Delete ${{ name: file.name }} permanently`}
                  destructive
                  disabled={busy}
                  onPress={() => purge(file)}
                />
              </View>
            ) : null}
          </View>
        ))}
      </View>
    </FileSheet>
  );
}
