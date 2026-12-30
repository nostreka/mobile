import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { chipFiles, fileChip, fileKey, selectionFits, type SelectedFile } from "./selectedFiles";
import { chosenFile, type FileSelection } from "./spaceCollection";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { LegendList } from "@legendapp/list/react-native";
import { NativeScrollView } from "../native/NativeScrollViewMarker";
import { Modal, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useTetRead } from "./TetPage";
import { writeGeneratedAttachmentFile } from "../lib/attachmentDownload";
import {
  createComposerFileAttachment,
  removePersistedComposerAttachmentFile,
} from "../lib/composerImages";
import { startComposerDraftOperation } from "../state/composerDraftOperations";
import {
  appendComposerDraftAttachments,
  captureComposerDraftInsertion,
  insertComposerDraftContext,
  getComposerDraftSnapshot,
} from "../state/use-composer-drafts";
import {
  libraryChoices,
  selectedRevision,
  type LibraryItem,
  type LibraryRevision,
} from "./fileRef";
import { base64ToBytes } from "./remoteClient";
import { nostrekaTetClient as tet } from "./tetClient";

export type LibraryTarget =
  | {
      spaceId: string;
      draftKey: string;
      maxBytes: number;
      canReuse?: boolean;
      thread?: { environmentId: string; threadId: string };
    }
  | { spaceId: "personal"; draftKey?: never };

async function attachFile(
  choice: LibraryRevision,
  target: LibraryTarget,
  signal: AbortSignal,
  cancelled: () => boolean,
  session: number,
  gt: ReturnType<typeof useGT>,
  selected?: SelectedFile,
) {
  const { spaceId, draftKey } = target;
  if (choice.spaceId !== spaceId) throw new Error(gt`Could not attach file`);
  const saved = await tet.call<{
    name: string;
    mime: string;
    base64: string;
    fileRef?: unknown;
  }>("openSaved", spaceId, { id: choice.itemId, versionId: choice.revisionId }, signal);
  if (cancelled()) return false;
  const fileRef = selectedRevision(choice, saved.fileRef);
  if (!fileRef) throw new Error(gt`Could not attach file`);
  const bytes = base64ToBytes(saved.base64);
  const cached = await writeGeneratedAttachmentFile({
    attachment: { name: saved.name, mimeType: saved.mime },
    bytes,
  });
  const copy = await createComposerFileAttachment({
    uri: cached.uri,
    name: saved.name,
    mimeType: saved.mime,
    sizeBytes: bytes.length,
    maxBytes: target.draftKey !== undefined ? target.maxBytes : PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  }).finally(cached.dispose);
  if (cancelled()) {
    await removePersistedComposerAttachmentFile(copy.fileUri);
    return false;
  }
  const file = { ...copy, fileRef, ...(selected ? { selected } : {}) };
  const limit = gt`You can attach up to ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments per message.`;
  if (draftKey) {
    const { text } = getComposerDraftSnapshot(draftKey);
    const insertion = selected
      ? { text, start: text.length, end: text.length }
      : captureComposerDraftInsertion(draftKey);
    if (appendComposerDraftAttachments(draftKey, [file], { appendReference: true, insertion }))
      throw new Error(limit);
  } else {
    if ((tet.getDraft().attachments?.length ?? 0) >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      await removePersistedComposerAttachmentFile(copy.fileUri);
      throw new Error(limit);
    }
    await tet.addAttachments([file], session);
  }
  return true;
}

export function useAttachLibraryRevision(target: LibraryTarget, onAttached: () => void) {
  const gt = useGT();
  const m = useMessages();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [session] = useState(tet.draftSession);
  const request = useRef<AbortController | null>(null);
  const { draftKey } = target;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel the openSaved transfer when the picker closes.
  useEffect(() => () => request.current?.abort(), []);
  const attachRevision = async (choice: LibraryRevision) => {
    if (request.current || session !== tet.draftSession()) return;
    request.current = new AbortController();
    const operation = draftKey ? startComposerDraftOperation(draftKey) : undefined;
    const { signal } = request.current;
    const cancelled = () =>
      signal.aborted || operation?.signal.aborted || session !== tet.draftSession();
    setBusy(true);
    setError(undefined);
    const attach = async () => {
      if (!(await attachFile(choice, target, signal, cancelled, session, gt))) return;
      onAttached();
    };
    await attach()
      .catch((e: unknown) => {
        if (!cancelled()) setError(errorDisplayMessage(e, m) ?? gt`Could not attach file`);
      })
      .finally(() => {
        request.current = null;
        operation?.finish();
        setBusy(false);
      });
  };
  return { attachRevision, busy, error };
}

export function draftFiles(target: LibraryTarget) {
  const draft = target.draftKey ? getComposerDraftSnapshot(target.draftKey) : undefined;
  const references = draft
    ? chipFiles(draft.context?.records ?? [])
    : (tet.getDraft().selected ?? []);
  const attachments = draft ? draft.attachments : (tet.getDraft().attachments ?? []);
  return [...references, ...attachments.flatMap((a) => (a.selected ? [a.selected] : []))];
}

async function addChosen(
  target: LibraryTarget,
  picked: FileSelection,
  signal: AbortSignal,
  cancelled: () => boolean,
  session: number,
  gt: ReturnType<typeof useGT>,
) {
  const { spaceId, draftKey } = target;
  const failed = new Map(picked);
  for (const [key, entry] of picked) {
    if (cancelled() || tet.getSnapshot().catalog?.fileSearchVersion !== 1) break;
    const file = chosenFile(
      entry,
      spaceId,
      target.draftKey === undefined || target.canReuse !== false,
    );
    const draft = draftKey ? getComposerDraftSnapshot(draftKey) : undefined;
    const files = draftFiles(target);
    if (files.some((f) => fileKey(f) === fileKey(file))) {
      failed.delete(key);
      continue;
    }
    if (!selectionFits([...files, file])) continue;
    try {
      if (file.attached && file.itemId) {
        if (
          !(await attachFile(
            { spaceId, itemId: file.itemId, revisionId: file.revisionId },
            target,
            signal,
            cancelled,
            session,
            gt,
            file,
          ))
        )
          break;
      } else if (draftKey && draft) {
        const chip = fileChip(file);
        const { text } = draft;
        if (
          !insertComposerDraftContext(
            draftKey,
            {
              text: formatComposerContextReference(chip),
              context: { version: 1, records: [chip] },
            },
            { text, start: text.length, end: text.length },
          )
        )
          continue;
      } else await tet.addReference(file, session);
      failed.delete(key);
    } catch {
      continue;
    }
  }
  return cancelled() ? undefined : failed;
}

export function useAddFiles() {
  const gt = useGT();
  const [session] = useState(tet.draftSession);
  const request = useRef<AbortController | null>(null);
  const [adding, setAdding] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop adding when this screen leaves the stack.
  useEffect(() => () => request.current?.abort(), []);
  const add = async (target: LibraryTarget, picked: FileSelection) => {
    if (request.current || tet.draftSession() !== session) return;
    const controller = new AbortController();
    request.current = controller;
    const { draftKey } = target;
    const operation = draftKey ? startComposerDraftOperation(draftKey) : undefined;
    const cancelled = () =>
      controller.signal.aborted || operation?.signal.aborted || tet.draftSession() !== session;
    setAdding(true);
    return addChosen(target, picked, controller.signal, cancelled, session, gt).finally(() => {
      request.current = null;
      operation?.finish();
      setAdding(false);
    });
  };
  return { adding, add };
}

export function LibraryPicker({ target, close }: { target: LibraryTarget; close: () => void }) {
  const gt = useGT();
  const { spaceId } = target;
  const { attachRevision, busy, error } = useAttachLibraryRevision(target, close);
  const { data: choices, status } = useTetRead(
    useCallback(
      async (signal: AbortSignal) =>
        libraryChoices(await tet.call<LibraryItem[]>("library", spaceId, {}, signal), spaceId),
      [spaceId],
    ),
  );
  return (
    <Modal onRequestClose={close} animationType="slide">
      <SafeAreaView style={{ flex: 1 }} className="bg-background">
        <View className="flex-row items-center justify-between p-4">
          <Text
            accessibilityRole="header"
            className="flex-1 text-lg font-semibold text-foreground"
          >{gt`From Files`}</Text>
          <Pressable accessibilityRole="button" className="p-3" onPress={close}>
            <Text className="text-foreground">{gt`Cancel`}</Text>
          </Pressable>
        </View>
        {error ? (
          <Text accessibilityRole="alert" className="p-4 text-danger">
            {error}
          </Text>
        ) : null}
        {status}
        {busy ? <Text className="p-4 text-muted-foreground">{gt`Loading files…`}</Text> : null}
        {choices ? (
          <LegendList
            renderScrollComponent={NativeScrollView}
            extraData={busy}
            data={choices}
            keyExtractor={({ ref }) => JSON.stringify([ref.threadId, ref.messageId])}
            ListEmptyComponent={
              <Text className="p-4 text-muted-foreground">{gt`No files found`}</Text>
            }
            renderItem={({ item }) => (
              <Pressable
                disabled={busy}
                accessibilityRole="button"
                className="px-4 py-3 active:opacity-60"
                onPress={() =>
                  void attachRevision({
                    spaceId: item.spaceId,
                    itemId: item.ref.threadId,
                    revisionId: item.ref.messageId,
                  })
                }
              >
                <Text className="text-base text-foreground">{item.name}</Text>
                <Text className="text-muted-foreground">
                  {item.version != null ? <>{gt`Version ${{ version: item.version }}`} · </> : null}
                  {new Date(item.createdAt).toLocaleString()}
                </Text>
              </Pressable>
            )}
          />
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}
