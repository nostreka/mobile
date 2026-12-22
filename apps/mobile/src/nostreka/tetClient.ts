import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import { nostrekaOfflineWindow, TET_CONTACT_KEY } from "./offlineWindow";
import * as Schema from "effect/Schema";

import {
  nostrekaConnectSession,
  type ConnectSessionSnapshot,
  type NostrekaConnectSession,
} from "./connectSession";
import { nostrekaHostRouter, type NostrekaHostRouter } from "./hostRouter";
import type { TetFileInput } from "./remoteClient";
import { createSandboxJsonStore, type SandboxJsonStore } from "./sandboxStore";

// Tet answers an unchanged contact after about 20 seconds; nostreka's client allows 35.
const CONTACT_TIMEOUT_MS = 35_000;
const CALL_TIMEOUT_MS = 180_000;
const CONTACT_RETRY_MS = 3_500;
const CATALOG_RETRY_BASE_MS = 2_000;
const CATALOG_RETRY_MAX_MS = 60_000;
const DENIED_STATUSES = [401, 403, 404];

export interface TetThreadRef {
  readonly environmentId: string;
  readonly threadId: string;
}

export interface TetSeszatRef extends TetThreadRef {
  readonly source: "seszat";
  readonly messageId?: string;
  readonly fileId?: string;
}

export interface TetSpace {
  readonly id: string;
  readonly name?: string;
  readonly archived?: boolean;
}

/** The `catalog` fields the phone uses; Tet sends more. */
export interface TetCatalog {
  readonly homeEnvironmentId: string;
  readonly available: boolean;
  readonly tetOnly?: boolean;
  readonly tetQuestions?: boolean;
  readonly spaces: ReadonlyArray<TetSpace>;
  /** The owner's one Tet conversation, a thread on the home host; absent before the first message. */
  readonly contact?: TetSeszatRef | null;
  readonly contactLastMessageAt?: string;
}

export interface TetContactFile {
  readonly id: string;
  readonly fileId?: string;
  readonly name: string;
  readonly mime: string;
  readonly version?: string;
  readonly ref: TetSeszatRef;
}

export interface TetContactMessage {
  readonly id: string;
  readonly ref: TetSeszatRef;
  readonly role: "user" | "assistant" | "system";
  readonly author: string;
  readonly text: string;
  readonly createdAt: string;
  readonly files: ReadonlyArray<TetContactFile>;
  readonly streaming?: boolean;
  /** A Tet notification; `contactWork` reads its job files. */
  readonly eventId?: string;
  /** Set while the message waits in the queue; `cancelQueuedTet` takes it. */
  readonly queuedRunId?: string;
}

export interface TetContactQuestion {
  readonly id: string;
  readonly kind: "question";
  readonly prompt: string;
  readonly questions: ReadonlyArray<unknown>;
  readonly dismissible: boolean;
}

export interface TetContactPage {
  readonly ref: TetSeszatRef | null;
  readonly version: string;
  readonly title: string;
  readonly messages: ReadonlyArray<TetContactMessage>;
  readonly workLog: ReadonlyArray<unknown>;
  readonly requests: ReadonlyArray<TetContactQuestion>;
  readonly running: boolean;
  readonly activity?: unknown;
  /** What the avatar shows: one emoji for the current tool, and the last run if it failed. */
  readonly presence?: { readonly topic?: string; readonly failed?: string };
  /** The running reply; `stopTet` takes it. */
  readonly steerRunId?: string;
  readonly readOnly: boolean;
  readonly archived?: boolean;
  readonly hasOlder: boolean;
  readonly lastMessageAt?: string;
}

export type TetContactStatus = "idle" | "connecting" | "live" | "offline" | "denied";

export interface TetContactState {
  readonly status: TetContactStatus;
  readonly spaceId: string | null;
  /** The last page Tet sent; kept while offline. */
  readonly page: TetContactPage | null;
  readonly loadingOlder: boolean;
  readonly matters: readonly TetMatter[];
  readonly workReady: boolean;
}

export interface NostrekaTetSnapshot {
  /** The Tet grant from the Connect session. Tet never travels over a host grant. */
  readonly grant: "none" | "offline" | "online";
  readonly catalog: TetCatalog | null;
  /**
   * Tet's contact threads, from the last live answer or the copy saved before this launch, so
   * work-host lists can hide them while Tet is offline. Cleared on sign-out and revocation.
   */
  readonly contactThreads: ReadonlyArray<TetThreadRef>;
  readonly contactThreadsReady: boolean;
  readonly contact: TetContactState;
}

export interface TetContactFollow {
  readonly stop: () => void;
  /** Loads the page before the oldest loaded message; false when there is none. */
  readonly older: () => boolean;
}

export interface TetSendParams {
  /** A UUID that stays the same when the same message is sent again. */
  readonly commandId: string;
  readonly text: string;
  readonly files?: ReadonlyArray<TetFileInput>;
  readonly queue?: boolean;
  readonly targetRunId?: string;
}

export interface TetRespondParams {
  readonly targetThreadId: string;
  readonly requestId: string;
  readonly answers?: Readonly<Record<string, string | ReadonlyArray<string>>>;
  readonly questionIds?: ReadonlyArray<string>;
  readonly files?: ReadonlyArray<TetFileInput>;
  readonly dismiss?: boolean;
}

export interface TetMatter {
  readonly id: string;
  readonly spaceId: string;
  readonly state: string;
  readonly cardAt?: number;
  readonly canStop: boolean;
  readonly thread?: TetThreadRef;
  readonly title?: string;
  /** Chosen by Tet for what the work is about. */
  readonly emoji?: string;
  readonly runId?: string;
  readonly stopping?: boolean;
  readonly request?:
    | TetContactQuestion
    | {
        readonly kind: "approval";
        readonly id: string;
        readonly prompt: string;
        readonly detail?: string;
        readonly options: ReadonlyArray<{ readonly decision: "accept" | "decline" }>;
      };
  readonly report?: { readonly summary?: string; readonly question?: string };
  readonly missingReport?: boolean;
  readonly result?: string;
  readonly files?: ReadonlyArray<Pick<TetContactFile, "id" | "name" | "mime">>;
  readonly log?: ReadonlyArray<{
    readonly text: string;
    readonly files?: ReadonlyArray<string>;
    readonly tet: boolean;
    readonly status: "unconfirmed" | "returned" | "delivered";
  }>;
}

const MatterAction = Schema.Union([
  Schema.Struct({ stop: Schema.Literal(true) }),
  Schema.Struct({ decision: Schema.Literals(["accept", "decline"]) }),
  Schema.Struct({
    text: Schema.String,
    answers: Schema.optional(
      Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Array(Schema.String)])),
    ),
  }),
]);
export type MatterAction = typeof MatterAction.Type;

const PendingMatter = Schema.Struct({
  commandId: Schema.String,
  targetThreadId: Schema.String,
  id: Schema.String,
  spaceId: Schema.String,
  runId: Schema.optional(Schema.String),
  requestId: Schema.optional(Schema.String),
  action: MatterAction,
});

export function matterDraftKey(threadId: string, matter: TetMatter) {
  return JSON.stringify(["matter", threadId, matter.spaceId, matter.id]);
}

export function conversationRows(page: TetContactPage, matters: readonly TetMatter[]) {
  const rows: Array<TetContactMessage | { id: string; matter: TetMatter }> = [...page.messages];
  for (const matter of [...matters].sort((a, b) => (a.cardAt ?? 0) - (b.cardAt ?? 0))) {
    const index = rows.findLastIndex(
      (row) => "matter" in row || Date.parse(row.createdAt) <= (matter.cardAt ?? 0),
    );
    rows.splice(index + 1, 0, { id: `matter/${matter.id}`, matter });
  }
  return rows;
}

/** `status` is null when Tet could not be reached at all. */
export class TetCallError extends Schema.TaggedError<TetCallError>()("TetCallError", {
  status: Schema.NullOr(Schema.Number),
  message: Schema.String,
}) {}

const isTetCallError = Schema.is(TetCallError);
const isAccessDenied = (error: unknown) =>
  isTetCallError(error) && DENIED_STATUSES.includes(error.status ?? 0);

export function isTetRejection(error: unknown) {
  if (!isTetCallError(error) || error.status === null || isAccessDenied(error)) return false;
  return (
    error.status >= 400 && error.status < 500 && ![407, 408, 425, 429, 499].includes(error.status)
  );
}

export interface NostrekaTetClientOptions {
  readonly onContactVerified?: () => void;
  readonly router?: Pick<NostrekaHostRouter, "tetCall">;
  readonly session?: Pick<NostrekaConnectSession, "getSnapshot" | "subscribe">;
  readonly storage?: SandboxJsonStore;
  readonly draftStorage?: SandboxJsonStore;
  /** Resolves after `ms`; rejects once `signal` aborts. */
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Aborted."));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted."));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function threadRef(value: unknown): TetThreadRef | null {
  if (typeof value !== "object" || value === null) return null;
  const { environmentId, threadId } = value as Partial<TetThreadRef>;
  return typeof environmentId === "string" && typeof threadId === "string"
    ? { environmentId, threadId }
    : null;
}

function storedContactThreads(value: unknown): ReadonlyArray<TetThreadRef> | null {
  if (typeof value !== "object" || value === null) return null;
  const { version, threads } = value as { version?: unknown; threads?: unknown };
  if (version !== 1 || !Array.isArray(threads)) return null;
  return threads.flatMap((entry) => {
    const ref = threadRef(entry);
    return ref === null ? [] : [ref];
  });
}

const sameThreads = (left: ReadonlyArray<TetThreadRef>, right: ReadonlyArray<TetThreadRef>) =>
  left.length === right.length &&
  left.every(
    (ref, index) =>
      ref.environmentId === right[index]!.environmentId && ref.threadId === right[index]!.threadId,
  );

/** For render: filter with the snapshot's `contactThreads`, not the client singleton. */
export function isTetContactThreadIn(
  contactThreads: ReadonlyArray<TetThreadRef>,
  environmentId: string,
  threadId: string,
): boolean {
  return contactThreads.some(
    (ref) => ref.environmentId === environmentId && ref.threadId === threadId,
  );
}

type AnswerFields = Record<string, PendingUserInputDraftAnswer>;
const StoredDraft = Schema.Struct({
  text: Schema.String,
  revision: Schema.Int,
  pending: Schema.optional(
    Schema.Struct({
      commandId: Schema.String,
      text: Schema.String,
      queue: Schema.optionalKey(Schema.Boolean),
      revision: Schema.Int,
    }),
  ),
  pendingMatter: Schema.optional(PendingMatter),
  answers: Schema.Record(
    Schema.String,
    Schema.Record(
      Schema.String,
      Schema.Struct({
        selectedOptionValues: Schema.optionalKey(Schema.Array(Schema.String)),
        customAnswer: Schema.optionalKey(Schema.String),
        attachmentCount: Schema.optionalKey(Schema.Number),
        attachmentsBlocked: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
});
const isDrafts = Schema.is(Schema.Record(Schema.String, StoredDraft));
type TetDraft = Omit<typeof StoredDraft.Type, "answers"> & {
  readonly answers: ReadonlyMap<string, AnswerFields>;
};
const EMPTY_DRAFT: TetDraft = { text: "", revision: 0, answers: new Map() };

export function canOpenWorkThread(
  snapshot: NostrekaTetSnapshot,
  environmentId: string,
  threadId: string,
) {
  return (
    snapshot.contactThreadsReady &&
    !isTetContactThreadIn(snapshot.contactThreads, environmentId, threadId)
  );
}

const IDLE_CONTACT: TetContactState = {
  status: "idle",
  spaceId: null,
  page: null,
  matters: [],
  workReady: false,
  loadingOlder: false,
};

/**
 * The phone's Tet: calls through the Tet grant only (`tetCall`), the owner's contact
 * conversation as a long poll, and the contact threads that work-host lists hide.
 */
export class NostrekaTetClient {
  readonly #drafts = new Map<string, TetDraft>();
  readonly #matterCleanup = new Set<string>();
  readonly #draftListeners = new Set<() => void>();
  readonly #onContactVerified: (() => void) | undefined;
  readonly #router: Pick<NostrekaHostRouter, "tetCall">;
  readonly #session: Pick<NostrekaConnectSession, "getSnapshot" | "subscribe">;
  readonly #storage: SandboxJsonStore;
  readonly #wait: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly #listeners = new Set<() => void>();
  #snapshot: NostrekaTetSnapshot = {
    grant: "none",
    catalog: null,
    contactThreads: [],
    contactThreadsReady: false,
    contact: IDLE_CONTACT,
  };
  #started = false;
  // Bumped by sign-out: answers from before it must not restore what it removed.
  #generation = 0;
  #liveContactThreads = false;
  readonly #draftStorage: SandboxJsonStore;
  #draftsReady = false;
  #grantRemoved = false;
  #catalogRun: AbortController | null = null;
  #refreshWork: (() => void) | null = null;
  #stopFollow: (() => void) | null = null;

  constructor(options: NostrekaTetClientOptions = {}) {
    this.#onContactVerified = options.onContactVerified;
    this.#router = options.router ?? nostrekaHostRouter;
    this.#session = options.session ?? nostrekaConnectSession;
    this.#storage = options.storage ?? createSandboxJsonStore("nostreka-tet-contacts.v1.json");
    this.#draftStorage =
      options.draftStorage ?? createSandboxJsonStore("nostreka-tet-drafts.v1.json");
    this.#wait = options.wait ?? waitFor;
  }

  /** Loads the saved contact threads and follows the Tet grant. Safe to call repeatedly. */
  start(): void {
    if (this.#started) return;
    this.#started = true;
    void this.#loadContactThreads();
    void this.#loadDrafts();
    this.#observe(this.#session.getSnapshot());
    this.#session.subscribe((snapshot) => this.#observe(snapshot));
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.start();
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): NostrekaTetSnapshot => this.#snapshot;

  isTetContactThread(environmentId: string, threadId: string): boolean {
    return isTetContactThreadIn(this.#snapshot.contactThreads, environmentId, threadId);
  }

  readonly subscribeDrafts = (listener: () => void) => {
    this.#draftListeners.add(listener);
    return () => {
      this.#draftListeners.delete(listener);
    };
  };
  readonly getDraft = (spaceId = "personal") => this.#drafts.get(spaceId) ?? EMPTY_DRAFT;

  readonly draftsReady = () => this.#draftsReady;

  async #loadDrafts() {
    const saved = await this.#draftStorage.load().catch(() => null);
    if (!this.#draftsReady && isDrafts(saved)) {
      for (const [space, draft] of Object.entries(saved)) {
        this.#drafts.set(space, { ...draft, answers: new Map(Object.entries(draft.answers)) });
      }
    }
    this.#draftsReady = true;
    for (const listener of this.#draftListeners) listener();
  }

  #saveDraft(spaceId: string, draft: TetDraft) {
    const clearing = this.getDraft(spaceId).pendingMatter && !draft.pendingMatter;
    if (clearing) this.#matterCleanup.add(spaceId);
    this.#drafts.set(spaceId, draft);
    const saved = this.#draftStorage.save(
      Object.fromEntries(
        Array.from(this.#drafts, ([space, value]) => [
          space,
          { ...value, answers: Object.fromEntries(value.answers) },
        ]),
      ),
    );
    for (const listener of this.#draftListeners) listener();
    if (!clearing) return saved;
    return saved.then(() => {
      if (this.getDraft(spaceId) === draft) this.#matterCleanup.delete(spaceId);
    });
  }

  setText(text: string, spaceId = "personal") {
    const draft = this.getDraft(spaceId);
    void this.#saveDraft(spaceId, { ...draft, text, revision: draft.revision + 1 }).catch(
      () => undefined,
    );
  }

  setAnswer(requestId: string, fields: AnswerFields | null, spaceId = "personal") {
    const draft = this.getDraft(spaceId);
    const answers = new Map(draft.answers);
    if (fields) answers.set(requestId, fields);
    else answers.delete(requestId);
    void this.#saveDraft(spaceId, { ...draft, answers }).catch(() => undefined);
  }

  async sendDraft(queue: boolean, newId: () => string, spaceId = "personal") {
    const draft = this.getDraft(spaceId);
    const text = draft.text.trim();
    if (!draft.pending && !text) return;
    const pending = draft.pending ?? {
      commandId: newId(),
      text,
      revision: draft.revision,
      ...(queue ? { queue: true } : {}),
    };
    // Persist the exact retry before dispatch. Edits can advance the composer independently.
    await this.#saveDraft(spaceId, { ...draft, pending });
    if (this.getDraft(spaceId).pending !== pending) return;
    const { revision: _revision, ...params } = pending;
    try {
      await this.sendTet(params, spaceId);
    } catch (error) {
      if (isTetRejection(error)) await this.dismissPending(pending, spaceId);
      throw error;
    }
    await this.#confirmDelivery(pending, spaceId);
  }

  async checkDelivery(spaceId = "personal") {
    const { pending } = this.getDraft(spaceId);
    if (!pending) return false;
    const receipt = await this.call<{ ref: TetSeszatRef; messageId: string } | null>(
      "postOutcome",
      spaceId,
      { kind: "tet", commandId: pending.commandId },
    );
    if (!receipt?.messageId || !threadRef(receipt.ref)) return false;
    return this.#confirmDelivery(pending, spaceId);
  }

  async #confirmDelivery(pending: NonNullable<TetDraft["pending"]>, spaceId: string) {
    const current = this.getDraft(spaceId);
    if (current.pending !== pending) return false;
    await this.#saveDraft(spaceId, {
      ...current,
      pending: undefined,
      text: current.revision === pending.revision ? "" : current.text,
    });
    return true;
  }

  async dismissPending(pending: NonNullable<TetDraft["pending"]>, spaceId = "personal") {
    const current = this.getDraft(spaceId);
    if (current.pending !== pending) return;
    await this.#saveDraft(spaceId, { ...current, pending: undefined });
  }

  #clearDrafts() {
    this.#draftsReady = true;
    this.#drafts.clear();
    this.#matterCleanup.clear();
    void this.#draftStorage.delete().catch(() => undefined);
    for (const listener of this.#draftListeners) listener();
  }

  /** One Tet `/call`; resolves with its `value`. */
  async call<T>(
    method: string,
    spaceId: string,
    params: Record<string, unknown> = {},
    signal?: AbortSignal,
    foreground = true,
  ): Promise<T> {
    this.start();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, method === "contact" ? CONTACT_TIMEOUT_MS : CALL_TIMEOUT_MS);
    try {
      let result: { readonly status: number; readonly data: unknown };
      try {
        result = await this.#router.tetCall(method, spaceId, params, controller.signal, foreground);
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new TetCallError({ status: null, message: "Tet is offline." });
      }
      const data = (result.data ?? {}) as { readonly value?: T; readonly error?: unknown };
      if (result.status !== 200) {
        throw new TetCallError({
          status: result.status,
          message: typeof data.error === "string" ? data.error : "Tet is unavailable.",
        });
      }
      return data.value as T;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  async refreshCatalog(signal?: AbortSignal): Promise<TetCatalog> {
    const generation = this.#generation;
    const catalog = await this.call<TetCatalog>("catalog", "personal", {}, signal, false);
    if (generation !== this.#generation) return catalog;
    const contact = threadRef(catalog.contact);
    this.#update({ catalog });
    this.#setContactThreads(contact === null ? [] : [contact]);
    return catalog;
  }

  /** Long-polls the contact conversation into `snapshot.contact` until `stop`. */
  followContact(spaceId = "personal"): TetContactFollow {
    this.start();
    this.#stopFollow?.();
    let run: AbortController | null = null;
    let first: string | undefined;
    let hasOlder = false;

    let refreshing = false;
    let dirty = false;
    const refreshWork = async () => {
      dirty = true;
      if (refreshing) return;
      refreshing = true;
      while (dirty && run && !run.signal.aborted) {
        dirty = false;
        const current = run;
        const { page } = this.#snapshot.contact;
        const threadId = page?.ref?.threadId;
        if (!page || !threadId) break;
        try {
          const work = await this.call<{ matters: readonly TetMatter[] }>(
            "contactWork",
            spaceId,
            {
              targetThreadId: threadId,
              eventIds: page.messages.flatMap((m) => (m.eventId ? [m.eventId] : [])),
            },
            current.signal,
            false,
          );
          const contact = this.#snapshot.contact;
          if (!current.signal.aborted && contact.page?.ref?.threadId === threadId) {
            this.#updateContact({ ...contact, matters: work.matters ?? [], workReady: true });
          }
        } catch (error) {
          const contact = this.#snapshot.contact;
          if (current.signal.aborted || contact.page?.ref?.threadId !== threadId) continue;
          this.#updateContact({
            ...contact,
            workReady: false,
            matters: isAccessDenied(error) ? [] : contact.matters,
          });
        }
      }
      refreshing = false;
    };
    this.#refreshWork = () => void refreshWork();

    const watch = (initialThrough: string | undefined, initialOlder: boolean) => {
      run?.abort();
      const current = new AbortController();
      run = current;
      void (async () => {
        let opening = true;
        let after: string | undefined;
        let through = initialThrough;
        let older = initialOlder;
        while (!current.signal.aborted) {
          try {
            const foreground = opening;
            opening = false;
            const page = await this.call<TetContactPage | { readonly version: string }>(
              "contact",
              spaceId,
              { after, through, older },
              current.signal,
              foreground,
            );
            if (current.signal.aborted) return;
            this.#onContactVerified?.();
            after = page.version;
            // A helper can finish without a new contact message.
            if (!("messages" in page)) {
              void refreshWork();
              continue;
            }
            for (const id of this.getDraft(spaceId).answers.keys()) {
              if (!page.requests.some((request) => request.id === id))
                this.setAnswer(id, null, spaceId);
            }
            first = page.messages[0]?.id;
            hasOlder = page.hasOlder;
            // Later polls keep every page loaded so far.
            through = first;
            older = false;
            const contact = threadRef(page.ref);
            this.#setContactThreads(contact === null ? [] : [contact]);
            const previous = this.#snapshot.contact;
            const same = previous.page?.ref?.threadId === contact?.threadId;
            this.#updateContact({
              status: "live",
              spaceId,
              page,
              loadingOlder: false,
              matters: same ? previous.matters : [],
              workReady: same && previous.status === "live" && previous.workReady,
            });
            if (contact) void refreshWork();
          } catch (error) {
            if (current.signal.aborted) return;
            if (isAccessDenied(error)) {
              current.abort();
              if (run === current) run = null;
              this.#updateContact({
                ...IDLE_CONTACT,
                status: "denied",
                loadingOlder: false,
              });
              return;
            }
            const contact = this.#snapshot.contact;
            if (contact.status !== "offline" || contact.loadingOlder) {
              this.#updateContact({ ...contact, status: "offline", loadingOlder: false });
            }
            after = undefined;
            await this.#wait(CONTACT_RETRY_MS, current.signal).catch(() => undefined);
          }
        }
      })();
    };

    const stop = () => {
      run?.abort();
      run = null;
      if (this.#stopFollow !== stop) return;
      this.#stopFollow = null;
      this.#refreshWork = null;
      const { page, status } = this.#snapshot.contact;
      this.#updateContact(
        page && status !== "denied"
          ? { ...IDLE_CONTACT, spaceId, page, matters: this.#snapshot.contact.matters }
          : IDLE_CONTACT,
      );
    };
    this.#stopFollow = stop;
    const previous = this.#snapshot.contact;
    this.#updateContact({
      status: "connecting",
      spaceId,
      matters: previous.spaceId === spaceId ? previous.matters : [],
      workReady: false,
      page: previous.spaceId === spaceId ? previous.page : null,
      loadingOlder: false,
    });
    watch(undefined, false);
    return {
      stop,
      older: () => {
        const contact = this.#snapshot.contact;
        if (
          run === null ||
          !hasOlder ||
          first === undefined ||
          contact.loadingOlder ||
          contact.status === "denied"
        ) {
          return false;
        }
        this.#updateContact({ ...this.#snapshot.contact, loadingOlder: true });
        watch(first, true);
        return true;
      },
    };
  }

  async sendTet(
    params: TetSendParams,
    spaceId = "personal",
    signal?: AbortSignal,
  ): Promise<{ readonly ref: TetSeszatRef; readonly messageId: string }> {
    const generation = this.#generation;
    const result = await this.call<{ readonly ref: TetSeszatRef; readonly messageId: string }>(
      "sendTet",
      spaceId,
      { ...params },
      signal,
    );
    const contact = threadRef(result.ref);
    if (generation === this.#generation && contact !== null) this.#setContactThreads([contact]);
    return result;
  }

  respondTet(params: TetRespondParams, spaceId = "personal", signal?: AbortSignal) {
    return this.call<{ readonly answered: true }>("respondTet", spaceId, { ...params }, signal);
  }

  stopTet(targetRunId: string, spaceId = "personal", signal?: AbortSignal) {
    return this.call<{ readonly stopped: true }>("stopTet", spaceId, { targetRunId }, signal);
  }

  cancelQueuedTet(
    targetRunId: string,
    messageId: string,
    spaceId = "personal",
    signal?: AbortSignal,
  ) {
    return this.call<{ readonly cancelled: true }>(
      "cancelQueuedTet",
      spaceId,
      { targetRunId, messageId },
      signal,
    );
  }

  async writeMatter(
    targetThreadId: string,
    matter: TetMatter,
    action: MatterAction,
    newId: () => string,
  ) {
    const key = matterDraftKey(targetThreadId, matter);
    const draft = this.getDraft(key);
    // A confirmed command may still be on disk if local cleanup failed.
    if (this.#matterCleanup.has(key)) {
      await this.#saveDraft(key, draft);
      if (this.getDraft(key) !== draft) return;
      this.#matterCleanup.delete(key);
    }
    // A lost receipt can leave the card on a newer run. Tet identifies retries by commandId.
    const pending = draft.pendingMatter ?? {
      commandId: newId(),
      targetThreadId,
      id: matter.id,
      spaceId: matter.spaceId,
      runId: matter.runId,
      requestId: matter.request?.id,
      action,
    };
    await this.#saveDraft(key, { ...draft, pendingMatter: pending });
    if (this.getDraft(key).pendingMatter !== pending) return;
    const { action: payload, ...params } = pending;
    try {
      await this.call("writeMatter", "personal", { ...params, ...payload, files: [] });
    } catch (error) {
      if (
        draft.pendingMatter &&
        "decision" in payload &&
        isTetCallError(error) &&
        error.status === 409
      ) {
        const work = await this.call<{ matters: readonly TetMatter[] }>("contactWork", "personal", {
          targetThreadId,
          eventIds: [],
        }).catch(() => null);
        const card = work?.matters.find(
          (item) => item.id === pending.id && item.spaceId === pending.spaceId,
        );
        if (
          card &&
          (card.state !== "approval" || (card.request && card.request.id !== pending.requestId))
        ) {
          await this.discardMatterAction(key, pending).catch(() => undefined);
          return;
        }
      }
      if (isTetRejection(error) && this.getDraft(key).pendingMatter === pending) {
        await this.#saveDraft(key, { ...this.getDraft(key), pendingMatter: undefined });
      }
      throw error;
    } finally {
      this.#refreshWork?.();
    }
    await this.discardMatterAction(key, pending).catch(() => undefined);
  }

  async discardMatterAction(key: string, pending: typeof PendingMatter.Type) {
    const draft = this.getDraft(key);
    if (draft.pendingMatter !== pending) return;
    const { action, requestId } = pending;
    const answers = new Map(draft.answers);
    let text = draft.text;
    if ("text" in action) {
      if (action.answers && requestId) answers.delete(requestId);
      else if (text.trim() === action.text) text = "";
    }
    await this.#saveDraft(key, { ...draft, pendingMatter: undefined, answers, text });
  }

  contactFile(messageId: string, fileId: string, signal: AbortSignal) {
    return this.call<{ base64: string }>("contactFile", "personal", { messageId, fileId }, signal);
  }

  #observe(session: ConnectSessionSnapshot): void {
    if (session.phase === "signed-out" || session.phase === "revoked") {
      this.#reset();
      return;
    }
    const grant =
      session.tetGrant === null ? "none" : session.tetGrant.online ? "online" : "offline";
    const previous = this.#snapshot.grant;
    if (grant !== "none") this.#grantRemoved = false;
    if (grant === "none" && !this.#grantRemoved && session.phase === "connected") {
      this.#grantRemoved = true;
      this.#stopFollow?.();
      this.#clearDrafts();
      this.#update({ contact: IDLE_CONTACT, catalog: null });
    }
    if (grant !== previous) this.#update({ grant });
    if (grant === "online" && previous !== "online") {
      this.#syncCatalog();
      this.#refreshWork?.();
    }
    if (grant !== "online") {
      if (this.#snapshot.contact.workReady)
        this.#updateContact({ ...this.#snapshot.contact, workReady: false });
      this.#catalogRun?.abort();
      this.#catalogRun = null;
    }
  }

  // Each time the grant comes online, until one catalog read succeeds or access is denied.
  #syncCatalog(): void {
    this.#catalogRun?.abort();
    const run = new AbortController();
    this.#catalogRun = run;
    void (async () => {
      for (let attempt = 0; !run.signal.aborted; attempt++) {
        try {
          await this.refreshCatalog(run.signal);
          return;
        } catch (error) {
          if (run.signal.aborted) return;
          if (isAccessDenied(error)) return;
          const delay = Math.min(CATALOG_RETRY_MAX_MS, CATALOG_RETRY_BASE_MS * 2 ** attempt);
          await this.#wait(delay, run.signal).catch(() => undefined);
        }
      }
    })().finally(() => {
      if (this.#catalogRun === run) this.#catalogRun = null;
    });
  }

  async #loadContactThreads(): Promise<void> {
    const generation = this.#generation;
    const stored = storedContactThreads(await this.#storage.load().catch(() => null));
    if (generation !== this.#generation || this.#liveContactThreads) return;
    if (
      !this.#snapshot.contactThreadsReady ||
      (stored && !sameThreads(stored, this.#snapshot.contactThreads))
    ) {
      this.#update({ contactThreads: stored ?? [], contactThreadsReady: true });
    }
  }

  #setContactThreads(next: ReadonlyArray<TetThreadRef>): void {
    const wasLive = this.#liveContactThreads;
    this.#liveContactThreads = true;
    const changed = !sameThreads(next, this.#snapshot.contactThreads);
    if (changed || !this.#snapshot.contactThreadsReady)
      this.#update({ contactThreads: next, contactThreadsReady: true });
    // The first live answer also replaces a saved copy that has not finished loading.
    if (changed || !wasLive) {
      void this.#storage.save({ version: 1, threads: next }).catch(() => undefined);
    }
  }

  #reset(): void {
    this.#generation++;
    this.#clearDrafts();
    this.#liveContactThreads = false;
    this.#catalogRun?.abort();
    this.#catalogRun = null;
    this.#stopFollow?.();
    void this.#storage.delete().catch(() => undefined);
    const current = this.#snapshot;
    if (
      !current.contactThreadsReady ||
      current.grant !== "none" ||
      current.catalog !== null ||
      current.contactThreads.length > 0 ||
      current.contact !== IDLE_CONTACT
    ) {
      this.#update({
        grant: "none",
        catalog: null,
        contactThreads: [],
        contactThreadsReady: true,
        contact: IDLE_CONTACT,
      });
    }
  }

  #updateContact(contact: TetContactState): void {
    this.#update({ contact });
  }

  #update(patch: Partial<NostrekaTetSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }
}

export const nostrekaTetClient = new NostrekaTetClient({
  onContactVerified: () => nostrekaOfflineWindow.recordVerifiedResume(TET_CONTACT_KEY),
});
