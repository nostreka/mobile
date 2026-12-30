import { useAtomValue } from "@effect/atom-react";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";

import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { ListSection } from "../components/ui/ListSection";
import { ListToggleRow } from "../components/ui/ListToggleRow";
import { Sheet } from "../components/ui/Sheet";
import { SheetScrollView } from "../components/ui/SheetScrollView";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "../state/atom-registry";
import {
  checkThreadFiles,
  countFiles,
  deleteRequestAtom,
  deleteThreadLabel,
  deleteThreadWithFiles,
  threadDeletionAtom,
  type DeleteRequest,
  type FileCheck,
} from "./deleteThread";
import { nostrekaTetClient as tet } from "./tetClient";
import { useThreadSpaces } from "./useReading";

/** A home that does not answer must not hold a deletion up. */
const CHECK_TIMEOUT_MS = 10_000;

/** Mounted at the app root, as the deletion takes away the screen that asked for it. */
export function DeleteThreadHost() {
  const request = useAtomValue(deleteRequestAtom);
  return request ? (
    <DeleteThread
      key={JSON.stringify([request.thread.environmentId, request.thread.id])}
      request={request}
      onClose={() => {
        if (appAtomRegistry.get(deleteRequestAtom) === request)
          appAtomRegistry.set(deleteRequestAtom, null);
      }}
    />
  ) : null;
}

function DeleteThread({
  request,
  onClose,
}: {
  readonly request: DeleteRequest;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, id: threadId, title } = request.thread;
  const [check, setCheck] = useState<FileCheck | "checking">("checking");
  const [withFiles, setWithFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  // A thread whose Space nobody can name keeps its title and its files to itself.
  const hidden = useThreadSpaces().isPrivate(environmentId, threadId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the home which files only this thread uses
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
    let closed = false;
    void checkThreadFiles(tet, { environmentId, threadId }, controller.signal).then((result) => {
      clearTimeout(timer);
      if (!closed) setCheck(result);
    });
    return () => {
      closed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [environmentId, threadId]);

  const reviewed = check === "checking" || check === "failed" ? null : check;
  const { own, all } = countFiles(reviewed);
  const remove = async () => {
    setBusy(true);
    const outcome = await deleteThreadWithFiles(
      tet,
      { environmentId, threadId },
      withFiles ? reviewed : null,
      async (deleteFiles) => {
        const key = scopedThreadKey(environmentId, threadId);
        appAtomRegistry.set(threadDeletionAtom, { key, done: false });
        const deleted = await request.remove(deleteFiles);
        appAtomRegistry.set(threadDeletionAtom, deleted ? { key, done: true } : null);
        if (deleted) onClose();
        return deleted;
      },
    );
    if (outcome === "not-deleted") setBusy(false);
    else if (outcome === "files-unconfirmed")
      Dialog.alert(
        gt`Files`,
        gt`Thread deleted. Couldn’t confirm that its files were deleted too. Check Files and Trash.`,
      );
    else if (outcome.kept)
      Dialog.alert(
        gt`Files`,
        gt`Thread deleted. Files in the trash: ${{ deleted: outcome.deleted }}. Files that stay, because they changed or are used elsewhere: ${{ kept: outcome.kept }}.`,
      );
  };

  const names = reviewed ? [...reviewed.files, ...reviewed.pending].map(({ name }) => name) : [];
  const facts =
    check === "checking"
      ? [gt`Checking files…`]
      : check === "failed"
        ? [gt`Couldn’t check the files of this thread. They all stay.`]
        : withFiles
          ? [
              gt`They go to the trash. You can restore them there, but not in the messages of other threads.`,
              ...(all > own ? [gt`Files used elsewhere stay: ${{ count: all - own }}.`] : []),
            ]
          : all
            ? [gt`Its files stay in Files: ${{ count: all }}.`]
            : [];

  return (
    <Sheet title={gt`Delete thread?`} tall={own > 0} onClose={onClose}>
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 16 }}>
        <Text textRole="body" className="text-foreground">
          {gt`The history of “${{ title: hidden ? gt`Private thread` : title }}” will be deleted for good.`}
        </Text>
        {own ? (
          <ListSection>
            <ListToggleRow
              label={gt`${plural(
                { count: own },
                {
                  one: part`Also delete ${{ count: own }} file used only here`,
                  other: part`Also delete ${{ count: own }} files used only here`,
                },
              )}`}
              description={hidden ? undefined : names.join("\n")}
              value={withFiles}
              disabled={busy}
              onValueChange={setWithFiles}
            />
          </ListSection>
        ) : null}
        {facts.length ? (
          <Text textRole="body" accessibilityLiveRegion="polite" className="text-foreground-muted">
            {facts.join("\n")}
          </Text>
        ) : null}
        <Button
          label={deleteThreadLabel(reviewed, withFiles, m)}
          tone="danger"
          fullWidth
          loading={busy}
          disabled={check === "checking"}
          onPress={() => void remove()}
        />
      </SheetScrollView>
    </Sheet>
  );
}
