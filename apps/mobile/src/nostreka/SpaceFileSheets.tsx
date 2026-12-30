import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useState, type ReactNode } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SymbolView } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { Sheet } from "../components/ui/Sheet";
import { useFormattingLocale } from "../i18n/formattingLocale";
import { useLandscapeColors } from "./Landscape";
import {
  conflictOriginals,
  openSpaceFiles,
  parentPath,
  type DeletedTextRow,
  type DeletedTextsResult,
  type SpaceConflict,
  type SpaceEntry,
  type SpaceFile,
  type SpaceListing,
  type UploadCollision,
} from "./spaceFiles";
import { Action, styles } from "./TetControls";
import { Row, useTetRead } from "./TetPage";
import { Field, Toggle } from "./TetReminderEditor";
import { LeaveSheetContext } from "./leaveSheet";

/** Larger text shows no preview beside the other copy. */
const INLINE_TEXT_BYTES = 1024 * 1024;

export function FileSheet({
  title,
  dismissDisabled = false,
  tall = false,
  onClose,
  children,
}: {
  title: string;
  dismissDisabled?: boolean;
  tall?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const colors = useLandscapeColors();
  return (
    <Sheet title={title} onClose={onClose} dismissDisabled={dismissDisabled} tall={tall}>
      <KeyboardAwareScrollView
        contentInsetAdjustmentBehavior="automatic"
        // On iOS a sheet reports each touch twice. With "handled", the second one takes the tap away
        // from the button while the keyboard is open.
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        bottomOffset={16}
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16, gap: 14 }}
      >
        <LeaveSheetContext value={onClose}>{children}</LeaveSheetContext>
      </KeyboardAwareScrollView>
    </Sheet>
  );
}

export function useFileDetails() {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  return (entry: SpaceEntry | SpaceConflict) => {
    const date = new Date(entry.mtimeMs).toLocaleDateString(locale, { dateStyle: "medium" });
    if (!("size" in entry)) return date;
    return [
      formatAttachmentSize(entry.size, m, locale),
      date,
      ...(entry.dataless ? [gt`Cloud only`] : []),
    ].join(" · ");
  };
}

export function ReplaceFiles({
  entries,
  finish,
}: {
  entries: readonly UploadCollision[];
  finish: (selected: ReadonlySet<UploadCollision>) => void;
}) {
  const gt = useGT();
  const details = useFileDetails();
  const [selected, setSelected] = useState<ReadonlySet<UploadCollision>>(new Set());
  const skip = () => finish(new Set());
  return (
    <FileSheet title={gt`Files already exist`} onClose={skip}>
      <View style={styles.buttons}>
        <Action label={gt`Skip all`} onPress={skip} />
        <Action
          label={gt`Replace selected`}
          disabled={!selected.size}
          onPress={() => finish(selected)}
        />
      </View>
      {entries.length > 1 ? (
        <Toggle
          label={gt`Select all`}
          value={selected.size === entries.length}
          disabled={false}
          onChange={(all) => setSelected(new Set(all ? entries : []))}
        />
      ) : null}
      {entries.map((item) => (
        <Toggle
          key={item.picked.uri}
          label={`${item.entry.path}\n${details(item.entry)}`}
          value={selected.has(item)}
          disabled={false}
          onChange={(checked) => {
            const next = new Set(selected);
            if (checked) next.add(item);
            else next.delete(item);
            setSelected(next);
          }}
        />
      ))}
    </FileSheet>
  );
}

/** Stays open until the file is confirmed, so a refused name never costs the text. */
export function NewTextFile({
  create,
  onClose,
}: {
  create: (name: string, text: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    const problem = await create(name.trim(), text);
    setBusy(false);
    setError(problem);
    if (!problem) onClose();
  };
  return (
    <FileSheet title={gt`New text file`} dismissDisabled={busy} onClose={onClose}>
      <Field label={gt`Name`} value={name} editable={!busy} onChangeText={setName} />
      <Field
        label={gt`File contents`}
        multiline
        value={text}
        editable={!busy}
        onChangeText={setText}
        style={{ minHeight: 180, maxHeight: 320, textAlignVertical: "top" }}
      />
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      ) : null}
      <View style={[styles.actions, { justifyContent: "flex-end" }]}>
        <Action
          label={busy ? gt`Saving…` : gt`Create`}
          disabled={busy || !name.trim()}
          onPress={() => void save()}
        />
      </View>
    </FileSheet>
  );
}

function useFolder(spaceId: string, path: string) {
  return useTetRead(
    useCallback(
      async (signal: AbortSignal) =>
        (await openSpaceFiles(spaceId, signal)).call<SpaceListing>("list", { path }, signal),
      [spaceId, path],
    ),
  );
}

export function MoveFile({
  spaceId,
  spaceName,
  entries,
  onMove,
  onClose,
}: {
  spaceId: string;
  spaceName: string;
  entries: readonly SpaceEntry[];
  onMove: (folder: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const parents = new Set(entries.map((entry) => parentPath(entry.path)));
  const [folder, setFolder] = useState(parents.size === 1 ? [...parents][0]! : "");
  const { data, status } = useFolder(spaceId, folder);
  const folders = data?.entries.filter(
    (child) => child.kind === "directory" && !entries.some((entry) => entry.path === child.path),
  );
  return (
    <FileSheet
      title={gt({ context: "verb, moves a file to another folder" })`Move`}
      onClose={onClose}
    >
      <Text style={{ color: colors.muted }}>
        {entries.length === 1 ? entries[0]!.name : gt`Files: ${{ count: entries.length }}`}
      </Text>
      <Text accessibilityRole="header" style={{ color: colors.text, fontWeight: "600" }}>
        {[spaceName, ...folder.split("/").filter(Boolean)].join(" / ")}
      </Text>
      <View style={[styles.actions, { justifyContent: "flex-start", marginLeft: -8 }]}>
        <Action
          label={gt`Move here`}
          disabled={(parents.size === 1 && parents.has(folder)) || !data}
          onPress={() => onMove(folder)}
        />
        {folder ? (
          <Action label={gt`Up one folder`} onPress={() => setFolder(parentPath(folder))} />
        ) : null}
      </View>
      {status}
      {folders?.length === 0 ? (
        <Text style={{ color: colors.muted }}>{gt`No folders here.`}</Text>
      ) : null}
      <View>
        {folders?.map((child) => (
          <Row key={child.path} title={child.name} onPress={() => setFolder(child.path)} />
        ))}
      </View>
    </FileSheet>
  );
}

function CopyPreview({
  spaceId,
  file,
  onOpen,
}: {
  spaceId: string;
  file: SpaceFile | SpaceConflict;
  onOpen: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const details = useFileDetails();
  const { path, dataless, size } = file;
  const readable = !dataless && size <= INLINE_TEXT_BYTES;
  const read = useCallback(
    async (signal: AbortSignal) =>
      readable
        ? (await openSpaceFiles(spaceId, signal)).call<{ text?: string }>("read", { path }, signal)
        : null,
    [spaceId, path, readable],
  );
  const { data } = useTetRead(read);
  return (
    <View style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}>
      <Text style={{ color: colors.text, fontWeight: "600" }}>{file.name}</Text>
      <Text style={{ color: colors.muted, fontSize: 13 }}>{details(file)}</Text>
      {data?.text ? (
        <ScrollView nestedScrollEnabled style={{ maxHeight: 220 }}>
          <Text selectable style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
            {data.text}
          </Text>
        </ScrollView>
      ) : null}
      <View style={[styles.actions, { justifyContent: "flex-start", marginLeft: -8 }]}>
        <Action label={gt({ context: "verb, opens a file" })`Open`} onPress={onOpen} />
      </View>
    </View>
  );
}

export function CompareCopies({
  spaceId,
  conflict,
  entries,
  onOpen,
  onClose,
}: {
  spaceId: string;
  conflict: SpaceConflict;
  entries: ReadonlyArray<SpaceEntry>;
  onOpen: (file: SpaceFile | SpaceConflict) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const files = conflictOriginals(conflict, entries);
  const [path, setPath] = useState(files[0]?.path);
  const original = files.find((file) => file.path === path);
  return (
    <FileSheet title={gt`Compare copies`} onClose={onClose}>
      <CopyPreview
        key={conflict.path}
        spaceId={spaceId}
        file={conflict}
        onOpen={() => onOpen(conflict)}
      />
      {files.length > 1 ? (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Compare with`}
          actions={files.map((file) => ({
            id: file.path,
            title: file.name,
            state: file.path === path ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent }) => setPath(nativeEvent.event)}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}>
            <Text style={{ color: colors.accent, fontWeight: "600" }}>{gt`Compare with`}</Text>
            <SymbolView name="chevron.down" size={12} tintColor={colors.accent} />
          </View>
        </Menu>
      ) : null}
      {original ? (
        <CopyPreview
          key={original.path}
          spaceId={spaceId}
          file={original}
          onOpen={() => onOpen(original)}
        />
      ) : null}
    </FileSheet>
  );
}

export function DeletedTexts({
  spaceId,
  computerName,
  writable,
  onRestore,
  onClose,
}: {
  spaceId: string;
  computerName: string;
  writable: boolean;
  onRestore: (row: DeletedTextRow) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const colors = useLandscapeColors();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<DeletedTextRow | null>(null);
  const readList = useCallback(
    async (signal: AbortSignal) =>
      (await openSpaceFiles(spaceId, signal)).call<DeletedTextsResult>("deletedTexts", {}, signal),
    [spaceId],
  );
  const list = useTetRead(readList, true);
  const readSnap = useCallback(
    async (signal: AbortSignal) =>
      selected
        ? (await openSpaceFiles(spaceId, signal)).call<{ text?: string; binary?: boolean }>(
            "undoRead",
            { path: selected.path, revisionId: selected.revisionId },
            signal,
          )
        : null,
    [spaceId, selected],
  );
  const snap = useTetRead(readSnap, selected !== null);

  const host = list.data?.computer?.name || computerName;
  const query = filter.trim().toLocaleLowerCase();
  const rows = (list.data?.rows ?? []).filter((row) =>
    row.path.toLocaleLowerCase().includes(query),
  );

  if (selected) {
    const name = selected.path.split("/").at(-1) ?? selected.path;
    const when = new Date(selected.deletedAt).toLocaleString(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    return (
      <FileSheet title={name} onClose={onClose}>
        <View style={[styles.actions, { justifyContent: "space-between", marginLeft: -8 }]}>
          <Action label={gt`Back`} onPress={() => setSelected(null)} />
          {writable ? <Action label={gt`Restore`} onPress={() => onRestore(selected)} /> : null}
        </View>
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          {`${selected.path} · ${when} · ${formatAttachmentSize(selected.size, m, locale)}`}
        </Text>
        {snap.status}
        {snap.data?.binary ? (
          <Text style={{ color: colors.muted }}>{gt`No preview available.`}</Text>
        ) : snap.data ? (
          <View style={[styles.card, { marginHorizontal: 0, backgroundColor: colors.quiet }]}>
            <Text selectable style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
              {snap.data.text ?? ""}
            </Text>
          </View>
        ) : null}
      </FileSheet>
    );
  }

  return (
    <FileSheet title={gt`Deleted texts`} onClose={onClose}>
      <Text style={{ color: colors.muted, fontSize: 13 }}>
        {gt`Text history in Nostreka. For other files, look in the Trash on ${{ computer: host }}.`}
      </Text>
      <TextInput
        accessibilityLabel={gt`Filter deleted texts`}
        placeholder={gt`Filter deleted texts`}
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
      {list.status}
      {list.data && rows.length === 0 ? (
        <Text style={{ color: colors.muted }}>
          {query ? gt`No matches.` : gt`No deleted texts.`}
        </Text>
      ) : null}
      <View>
        {rows.map((row) => {
          const name = row.path.split("/").at(-1) ?? row.path;
          const dir = parentPath(row.path);
          const when = new Date(row.deletedAt).toLocaleString(locale, {
            dateStyle: "medium",
            timeStyle: "short",
          });
          const subtitle = [dir, when, formatAttachmentSize(row.size, m, locale)]
            .filter(Boolean)
            .join(" · ");
          return (
            <Row
              key={row.revisionId}
              title={name}
              subtitle={subtitle}
              onPress={() => setSelected(row)}
            />
          );
        })}
      </View>
    </FileSheet>
  );
}
