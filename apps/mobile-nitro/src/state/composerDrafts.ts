import { useAtomValue } from "@effect/atom-react";
import {
  COMPOSER_CONTEXT_MAX_RECORDS,
  type ComposerContextRecord,
  EnvironmentId,
  OrchestrationMessageContext,
  type RunId,
} from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";

import { t3Platform } from "../platform/native.ts";
import { discardAttachmentFiles, DraftAttachment } from "./draftAttachment.ts";
import { appAtomRegistry } from "./registry.ts";

/**
 * apps/mobile's composer drafts: each composer's unsent text and the context records its mention
 * chips name, kept as a file beside the environment caches so a draft survives leaving the thread
 * and relaunching. Its attachments are saved with it; `composerAttachments.ts` works on them.
 */
const DRAFTS_FILE = "composer-drafts.json";
const SAVE_DELAY_MS = 300;

export interface ComposerDraft {
  readonly text: string;
  readonly records: ReadonlyArray<ComposerContextRecord>;
  /** The message these words were sent as when no answer came, until it shows up. */
  readonly unconfirmedMessageId?: string;
}

const EMPTY_DRAFT: ComposerDraft = { text: "", records: [] };

const QUEUED_EDIT_MARKER = "~queued-edit~";

/** A queued message is edited in a draft of its own, so the thread's unsent draft survives it. */
export function queuedEditDraftKey(threadKey: string, runId: string): string {
  return `${threadKey}${QUEUED_EDIT_MARKER}${runId}`;
}

export interface AttachmentDraft {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftAttachment>;
}

const isEmptyDraft = (draft: ComposerDraft | undefined) =>
  draft === undefined || (draft.text.trim() === "" && draft.records.length === 0);

const DraftsDocument = Schema.Struct({
  version: Schema.Literal(1),
  drafts: Schema.Record(
    Schema.String,
    Schema.Struct({
      text: Schema.String,
      context: Schema.optional(OrchestrationMessageContext),
      unconfirmedMessageId: Schema.optional(Schema.String),
      files: Schema.optional(
        Schema.Struct({
          environmentId: EnvironmentId,
          attachments: Schema.Array(DraftAttachment),
        }),
      ),
    }),
  ),
});
const decodeDocument = Schema.decodeUnknownOption(Schema.fromJsonString(DraftsDocument));
const encodeDocument = Schema.encodeUnknownSync(Schema.fromJsonString(DraftsDocument));

export const attachmentDraftsAtom = Atom.make<Readonly<Record<string, AttachmentDraft>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("nitro:attachment-drafts"),
);

const state = Atom.make<{
  readonly drafts: Readonly<Record<string, ComposerDraft>>;
  readonly ready: boolean;
}>({ drafts: {}, ready: false }).pipe(Atom.keepAlive, Atom.withLabel("nitro:composer-drafts"));

let loading: Promise<void> | undefined;
let writes: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;

function load() {
  loading ??= t3Platform()
    .readCacheFile(DRAFTS_FILE)
    .catch(() => undefined)
    .then((raw) => {
      const document = raw === undefined ? undefined : decodeDocument(raw);
      const saved: Record<string, ComposerDraft> = {};
      const savedFiles: Record<string, AttachmentDraft> = {};
      if (document?._tag === "Some") {
        for (const [key, draft] of Object.entries(document.value.drafts)) {
          saved[key] = {
            text: draft.text,
            records: draft.context?.records ?? [],
            ...(draft.unconfirmedMessageId
              ? { unconfirmedMessageId: draft.unconfirmedMessageId }
              : {}),
          };
          if (draft.files) savedFiles[key] = draft.files;
        }
      }
      // Edits made before the file was read win over what it holds.
      const current = appAtomRegistry.get(state).drafts;
      const drafts = { ...saved, ...current };
      const currentFiles = appAtomRegistry.get(attachmentDraftsAtom);
      const files = { ...savedFiles, ...currentFiles };
      // An edit of a queued message ends with the app, so the draft it left goes back to its
      // thread's composer when that is empty and is dropped otherwise.
      for (const [key, draft] of Object.entries(saved)) {
        const marker = key.indexOf(QUEUED_EDIT_MARKER);
        if (marker === -1 || key in current || key in currentFiles) continue;
        delete drafts[key];
        delete files[key];
        const threadKey = key.slice(0, marker);
        const added = savedFiles[key];
        if (!isEmptyDraft(drafts[threadKey]) || files[threadKey]?.attachments.length) {
          if (added) discardAttachmentFiles(added.attachments);
          continue;
        }
        // Attachment chips with no record are the queued message's own, which stay with it.
        const recordIds = new Set(draft.records.map((record) => record.contextId));
        const text = replaceComposerContextReferences(draft.text, (reference) =>
          (reference.kind === "file" || reference.kind === "image") &&
          !recordIds.has(reference.contextId)
            ? ""
            : reference.source,
        );
        drafts[threadKey] = { ...draft, text };
        if (added) files[threadKey] = added;
      }
      appAtomRegistry.set(attachmentDraftsAtom, files);
      appAtomRegistry.set(state, { drafts, ready: true });
    });
  return loading;
}

async function writeDrafts() {
  const texts = appAtomRegistry.get(state).drafts;
  const files = appAtomRegistry.get(attachmentDraftsAtom);
  const drafts = Object.fromEntries(
    [...new Set([...Object.keys(texts), ...Object.keys(files)])].flatMap((key) => {
      const draft = texts[key] ?? EMPTY_DRAFT;
      const held = files[key];
      const hasFiles = held !== undefined && held.attachments.length > 0;
      if (isEmptyDraft(draft) && !hasFiles) return [];
      return [
        [
          key,
          {
            text: draft.text,
            ...(draft.records.length > 0
              ? { context: { version: 1 as const, records: draft.records } }
              : {}),
            ...(hasFiles ? { files: held } : {}),
            ...(draft.unconfirmedMessageId
              ? { unconfirmedMessageId: draft.unconfirmedMessageId }
              : {}),
          },
        ] as const,
      ];
    }),
  );
  await t3Platform().writeCacheFile(DRAFTS_FILE, encodeDocument({ version: 1, drafts }));
}

/** Writes the drafts now; rejects when they could not be saved. */
export function flushComposerDrafts(): Promise<void> {
  clearTimeout(timer);
  // After the read, so a save never drops drafts the file holds.
  const write = writes.then(load).then(writeDrafts);
  // A failed write leaves the draft in memory; the next edit writes again.
  writes = write.catch(() => undefined);
  return write;
}

function scheduleSave() {
  clearTimeout(timer);
  timer = setTimeout(() => void flushComposerDrafts().catch(() => undefined), SAVE_DELAY_MS);
}

function update(key: string, transform: (draft: ComposerDraft) => ComposerDraft) {
  void load();
  const current = appAtomRegistry.get(state);
  appAtomRegistry.set(state, {
    ...current,
    drafts: { ...current.drafts, [key]: transform(current.drafts[key] ?? EMPTY_DRAFT) },
  });
  scheduleSave();
}

/** An emptied draft keeps its entry, so a file read later does not bring its attachments back. */
export function setAttachmentDraft(key: string, draft: AttachmentDraft): void {
  void load();
  appAtomRegistry.set(attachmentDraftsAtom, {
    ...appAtomRegistry.get(attachmentDraftsAtom),
    [key]: draft,
  });
  scheduleSave();
  settleDiscardedDraft(key);
}

export function readComposerDraft(key: string): ComposerDraft {
  return appAtomRegistry.get(state).drafts[key] ?? EMPTY_DRAFT;
}

/** Resolves once the saved drafts file has been read into memory. */
export function waitForComposerDraftsLoaded(): Promise<void> {
  return load();
}

/** Whether the saved drafts have been read, so a composer that mounted earlier can take its own. */
export function useComposerDraftsReady(): boolean {
  void load();
  return useAtomValue(state, (value) => value.ready);
}

/** Whether the draft holds words or files, as far as it has been read. */
export function useHasComposerDraft(key: string): boolean {
  const hasText = useAtomValue(state, ({ drafts }) => (drafts[key]?.text.trim() ?? "") !== "");
  const hasFiles = useAtomValue(
    attachmentDraftsAtom,
    (files) => (files[key]?.attachments.length ?? 0) > 0,
  );
  return hasText || hasFiles;
}

export function useUnconfirmedMessage(key: string): string | undefined {
  return useAtomValue(state, ({ drafts }) => drafts[key]?.unconfirmedMessageId);
}

export function setComposerDraftText(key: string, text: string): void {
  if (readComposerDraft(key).text === text) return;
  update(key, (draft) => ({ ...draft, text }));
  settleDiscardedDraft(key);
}

/** Null once the message showed up, or another took its place. */
export function setUnconfirmedMessage(key: string, messageId: string | null): void {
  if ((readComposerDraft(key).unconfirmedMessageId ?? null) === messageId) return;
  update(key, ({ unconfirmedMessageId: _previous, ...draft }) =>
    messageId === null ? draft : { ...draft, unconfirmedMessageId: messageId },
  );
}

/** Nothing is left that could be sent twice. */
function settleDiscardedDraft(key: string): void {
  const files = appAtomRegistry.get(attachmentDraftsAtom)[key]?.attachments ?? [];
  if (readComposerDraft(key).text.trim() === "" && files.length === 0)
    setUnconfirmedMessage(key, null);
}

/**
 * Adds the record a mention chip names; false when the draft already holds as many records as a
 * message can carry. A record already attached is replaced, so a renamed thread sends its new title.
 */
export function addComposerDraftRecord(key: string, record: ComposerContextRecord): boolean {
  const { records } = readComposerDraft(key);
  const attached = records.some((existing) => existing.contextId === record.contextId);
  if (!attached && records.length >= COMPOSER_CONTEXT_MAX_RECORDS) return false;
  update(key, (draft) => ({
    ...draft,
    records: attached
      ? draft.records.map((existing) =>
          existing.contextId === record.contextId ? record : existing,
        )
      : [...draft.records, record],
  }));
  return true;
}

/** The records whose chips `text` still names, as the context its send carries. */
export function composerDraftContext(
  key: string,
  text: string,
): ReadonlyArray<ComposerContextRecord> {
  const named = new Set(collectComposerContextReferences(text).map((ref) => ref.contextId));
  return readComposerDraft(key).records.filter((record) => named.has(record.contextId));
}

export function clearComposerDraft(key: string): void {
  const draft = readComposerDraft(key);
  if (draft.text === "" && draft.records.length === 0 && !draft.unconfirmedMessageId) return;
  update(key, () => EMPTY_DRAFT);
}

/** Moves `from`'s text and records over `to`'s, e.g. an edit whose queued message started. */
export function moveComposerDraft(from: string, to: string): void {
  const draft = readComposerDraft(from);
  update(to, () => draft);
  clearComposerDraft(from);
}

/** Puts a failed send's text and records back ahead of any text and records added since. */
export function restoreComposerDraft(
  key: string,
  text: string,
  records: ReadonlyArray<ComposerContextRecord>,
): void {
  update(key, (draft) => ({
    ...draft,
    text:
      text === "" || draft.text === text
        ? draft.text
        : draft.text === ""
          ? text
          : `${text}\n\n${draft.text}`,
    records: [
      ...records,
      ...draft.records.filter(
        (record) => !records.some((restored) => restored.contextId === record.contextId),
      ),
    ],
  }));
}

const freshSessionFamily = Atom.family((_key: string) => Atom.make(false).pipe(Atom.keepAlive));

/** Set while `/clear` is armed: the thread's next message starts a fresh provider session. */
export function freshSessionAtom(key: string) {
  return freshSessionFamily(key);
}

export function setFreshSessionPending(key: string, pending: boolean): void {
  appAtomRegistry.set(freshSessionFamily(key), pending);
}

const keepFullHistoryFamily = Atom.family((_key: string) => Atom.make(false).pipe(Atom.keepAlive));

/** apps/mobile's compact-before-send opt-out: the thread's next send keeps its full history. */
export function keepFullHistoryAtom(key: string) {
  return keepFullHistoryFamily(key);
}

export function setKeepFullHistory(key: string, keep: boolean): void {
  appAtomRegistry.set(keepFullHistoryFamily(key), keep);
}

const sentOverSuggestionFamily = Atom.family((_key: string) =>
  Atom.make<RunId | null>(null).pipe(Atom.keepAlive),
);

/**
 * The run whose suggestion showed when the thread's last message went out. The thread looks idle
 * until its new run arrives, so that run's suggestion stays hidden, also in a composer mounted
 * meanwhile.
 */
export function sentOverSuggestionAtom(key: string) {
  return sentOverSuggestionFamily(key);
}

export function setSentOverSuggestion(key: string, runId: RunId | null): void {
  appAtomRegistry.set(sentOverSuggestionFamily(key), runId);
}
