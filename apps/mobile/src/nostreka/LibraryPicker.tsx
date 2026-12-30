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
  | { spaceId: string; draftKey: string; maxBytes: number }
  | { spaceId: "personal"; draftKey?: never };

export function useAttachLibraryRevision(target: LibraryTarget, onAttached: () => void) {
  const gt = useGT();
  const m = useMessages();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [session] = useState(tet.draftSession);
  const request = useRef<AbortController | null>(null);
  const { spaceId, draftKey } = target;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel the openSaved transfer when the picker closes.
  useEffect(() => () => request.current?.abort(), []);
  const attachRevision = async (choice: LibraryRevision) => {
    if (request.current || session !== tet.draftSession()) return;
    request.current = new AbortController();
    const operation = draftKey ? startComposerDraftOperation(draftKey) : undefined;
    const insertion = draftKey ? captureComposerDraftInsertion(draftKey) : undefined;
    const { signal } = request.current;
    const cancelled = () =>
      signal.aborted || operation?.signal.aborted || session !== tet.draftSession();
    setBusy(true);
    setError(undefined);
    const attach = async () => {
      if (choice.spaceId !== spaceId) throw new Error(gt`Could not attach file`);
      const saved = await tet.call<{
        name: string;
        mime: string;
        base64: string;
        fileRef?: unknown;
      }>("openSaved", spaceId, { id: choice.itemId, versionId: choice.revisionId }, signal);
      if (cancelled()) return;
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
        maxBytes:
          target.draftKey !== undefined ? target.maxBytes : PROVIDER_SEND_TURN_MAX_FILE_BYTES,
      }).finally(cached.dispose);
      if (cancelled()) {
        await removePersistedComposerAttachmentFile(copy.fileUri);
        return;
      }
      const file = { ...copy, fileRef };
      const limit = gt`You can attach up to ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments per message.`;
      if (draftKey && insertion) {
        if (appendComposerDraftAttachments(draftKey, [file], { appendReference: true, insertion }))
          throw new Error(limit);
      } else {
        if ((tet.getDraft().attachments?.length ?? 0) >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
          await removePersistedComposerAttachmentFile(copy.fileUri);
          throw new Error(limit);
        }
        await tet.addAttachments([file], session);
      }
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
