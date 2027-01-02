import { SelectedFile, uniqueFiles, fileKey } from "./selectedFiles";
import { messageFile, reuseRevision } from "./fileRef";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import { nostrekaOfflineWindow, TET_CONTACT_KEY } from "./offlineWindow";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type FileRef,
  type PageRequest,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
} from "@t3tools/contracts";

import {
  nostrekaConnectSession,
  type ConnectSessionSnapshot,
  type NostrekaConnectSession,
} from "./connectSession";
import { nostrekaHostRouter, type NostrekaHostRouter } from "./hostRouter";
import { joinParts } from "./connect/transport.mjs";
import { needOf, type PageNeed } from "./pageNeed";
import { decodeCollection, type CollectionAction } from "./projectCollection";
import type { BoardTask } from "./taskBoard";
import type { TetFileInput } from "./remoteClient";
import { createSandboxJsonStore, type SandboxJsonStore } from "./sandboxStore";
import { DraftComposerAttachmentSchema } from "../lib/composer-image-schema";
import { resolveOwnedComposerAttachmentFileUri } from "../lib/composerAttachmentFiles";

// Tet answers an unchanged contact after about 20 seconds; nostreka's client allows 35.
const CONTACT_TIMEOUT_MS = 35_000;
const CALL_TIMEOUT_MS = 180_000;
const CONTACT_RETRY_MS = 3_500;
const PAGE_SAVE_DELAY_MS = 2_000;
const SAVED_MESSAGES = 50;
const CATALOG_RETRY_BASE_MS = 2_000;
const CATALOG_RETRY_MAX_MS = 60_000;
const DENIED_STATUSES = [401, 403, 404];

export interface TetThreadRef {
  readonly environmentId: string;
  readonly threadId: string;
}

export interface TetSeszatRef extends TetThreadRef {
  readonly source: "seszat";
  readonly spaceId?: string;
  readonly messageId?: string;
  readonly fileId?: string;
}

const TetSpace = Schema.Struct({
  kataProject: Schema.optionalKey(Schema.String),
  parentId: Schema.optionalKey(Schema.String),
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  archived: Schema.optionalKey(Schema.Boolean),
  description: Schema.optionalKey(Schema.String),
  pinned: Schema.optionalKey(Schema.Boolean),
  pinnedFiles: Schema.optionalKey(Schema.Array(Schema.String)),
  activityAt: Schema.optionalKey(Schema.String),
  /** False for a Space that Tet and agents elsewhere cannot read. The person's own lists name it. */
  visibleToOthers: Schema.optionalKey(Schema.Boolean),
  /** False for a Space where agents cannot read the others. The person's own rules still apply. */
  seesOthers: Schema.optionalKey(Schema.Boolean),
});
export type TetSpace = typeof TetSpace.Type;

const ThreadSpaces = Schema.Struct({
  home: Schema.String,
  spaces: Schema.Array(TetSpace),
  assignments: Schema.Array(
    Schema.Struct({
      ref: Schema.Struct({ environmentId: Schema.String, threadId: Schema.String }),
      spaceId: Schema.String,
      projectId: Schema.optionalKey(Schema.String),
    }),
  ),
});
const readThreadSpaces = Schema.decodeUnknownOption(ThreadSpaces);

/** True for a Space itself; false for a project that lives inside one. */
export const isSpace = (entry: Pick<TetSpace, "parentId">) => !entry.parentId;

/** The Space that holds a row: its parent for a project, or the row itself. */
export const owningSpaceId = (entry: Pick<TetSpace, "id" | "parentId">) =>
  entry.parentId ?? entry.id;

/** Whether the person's own rules apply in a Space: any that the home names, also an archived one. */
export const takesOwnRules = (spaceId: string, spaces: ReadonlyArray<TetSpace>) =>
  spaceId === "personal" || spaces.some(({ id }) => id === spaceId);

export interface TetIntegrationAction {
  readonly id: string;
  readonly spaceId: string;
  readonly status:
    | "pending"
    | "running"
    | "done"
    | "failed"
    | "declined"
    | "expired"
    | "continued"
    | "unknown";
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly integration: string;
  readonly tool: string;
  readonly summary: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly outcome?: { readonly text?: string; readonly error?: string } | null;
  /** The integration's own question; its choices replace a plain yes. */
  readonly input?: {
    readonly message: string;
    readonly choices: ReadonlyArray<{
      readonly label?: string;
      readonly value: string | boolean;
    }>;
  } | null;
  /** The one recipient this card can add a rule for: later mail to them needs no card. */
  readonly always?: string;
  /** Mail the home sent without a card, by a rule or the person's own clear request. */
  readonly receipt?: { readonly recipients: ReadonlyArray<string>; readonly subject?: string };
  /** The project the home itself saves a mail attachment to. Older homes leave it out. */
  readonly copiesTo?: string;
  /** The conversation that asked, when one did. */
  readonly origin?: {
    readonly environmentId?: string | null;
    readonly threadId?: string | null;
  };
}

/** An action without its content: its Space is gone, or an older home hides it. */
type RedactedIntegrationAction = Pick<
  TetIntegrationAction,
  "id" | "spaceId" | "status" | "createdAt" | "expiresAt"
>;

/** A place kept in a Space for a thread that moves to another computer. */
export interface TetHandoff extends TetThreadRef {
  readonly handoffId: string;
  readonly handoffFrom: TetThreadRef;
}

/** A reservation as the catalog lists it. */
export interface TetOpenHandoff extends TetHandoff {
  /** Epoch milliseconds. A move can still arrive later, so this alone ends nothing. */
  readonly expires: number;
}

/** The `catalog` fields the phone uses; Tet sends more. */
/** An ongoing matter the person explicitly entrusted to Tet until they end it. */
export interface TetEntrustedMatter {
  readonly id: string;
  readonly spaceId?: string;
  readonly revision: number;
  readonly status: "active" | "cancelled";
  readonly title: string;
  readonly scope: string;
  readonly createdAt?: string;
}

export interface TetCatalog {
  /** Digests of the long lists as Tet sent them. */
  readonly marks?: Readonly<Record<string, string>>;
  /** Moves whose end Tet does not know yet. */
  readonly handoffs?: ReadonlyArray<TetOpenHandoff>;
  readonly taskLinks?: readonly import("./taskLinks").TaskLink[];
  readonly memoryRevisions?: Readonly<Record<string, number>>;
  readonly pageRevision?: string;
  readonly history?: readonly {
    ref: TetThreadRef & { source: string };
    spaceId: string;
    projectId?: string;
    title?: string;
    createdAt?: string;
    isDocument?: boolean;
    /** The thread that continues this chat. */
    live?: TetThreadRef | null;
  }[];
  readonly files?: readonly { id: string; spaceId: string; fileRef?: FileRef }[];
  readonly fileRefVersion?: number;
  /** 1 when the home keeps the files of conversations, so they can be deleted and corrected. */
  readonly fileDeliveryVersion?: number;
  readonly fileSearchVersion?: number;
  /** Whether an imported chat outlives the thread that continued it. */
  readonly continuationsFollow?: boolean;
  readonly savedChunkVersion?: number;
  /** 1 when the home can save independent copies of its files in folders. */
  readonly fileCopiesVersion?: number;
  readonly projectsVersion?: number;
  readonly projectHomeVersion?: number;
  readonly homeEnvironmentId: string;
  readonly available: boolean;
  readonly tetOnly?: boolean;
  readonly tetQuestions?: boolean;
  readonly spaces: ReadonlyArray<TetSpace>;
  /** The owner's one Tet conversation, a thread on the home host; absent before the first message. */
  readonly contact?: TetSeszatRef | null;
  readonly contactLastMessageAt?: string;
  readonly contactWaiting?: boolean;
  /**
   * What the person has not read. `message` marks what Tet's conversation got on its own, such as a
   * report, which opening the conversation reads. The rest is read by hand on a computer.
   */
  readonly unreadEvents?: ReadonlyArray<{
    readonly id: string;
    readonly spaceId: string;
    readonly eventId: string;
    readonly message?: boolean;
  }>;
  /** Tet's own turn, the emoji of its current tool, and the emoji of work a helper is doing. */
  readonly contactPresence?: {
    readonly running?: boolean;
    readonly topic?: string;
    readonly job?: string;
  };
  readonly waitingJobs?: ReadonlyArray<
    TetThreadRef & {
      readonly spaceId: string;
      readonly title?: string;
      /** What a helper needs the person for on a page. */
      readonly page?: PageNeed;
    }
  >;
  readonly integrationActions?: ReadonlyArray<TetIntegrationAction | RedactedIntegrationAction>;
  readonly entrusted?: ReadonlyArray<TetEntrustedMatter>;
  /** Revisions of the latest reviews of what Tet gathered for a project. Missing from an older home. */
  readonly collections?: Readonly<Record<string, number>>;
  /** Tasks that wait for the person. An older home leaves out the title of a hidden Space's task. */
  readonly decisions?: ReadonlyArray<{
    readonly spaceId: string;
    readonly issue: string;
    readonly title?: string;
    /** The task is finished and closes once the person has tried it. */
    readonly accept?: boolean;
  }>;
  readonly decisionsPartial?: boolean;
  /** Whether the home answers `taskBoard`, `changeTasks` and `answerTask`. */
  readonly taskBoard?: boolean;
  /** Whether the home answers `caretaker`. */
  readonly caretaker?: boolean;
  /** Conversations whose agents may not look decisions up on their own. Missing from an older home. */
  readonly lookupOff?: { readonly tet: boolean; readonly threads: ReadonlyArray<TetThreadRef> };
  /** Integrations that lost their sign-in; an older home does not name one used only in hidden Spaces. */
  readonly integrationSignIns?: ReadonlyArray<{
    readonly id: string;
    readonly spaceId: string;
    readonly name?: string;
  }>;
  readonly assignments?: ReadonlyArray<{
    readonly ref: TetThreadRef;
    readonly spaceId: string;
    readonly projectId?: string;
    readonly hiddenHelper?: boolean | "caretaker";
    readonly helper?: { readonly added: boolean };
  }>;
}

export type CaretakerMode = "off" | "care" | "act";

export interface CaretakerTask {
  readonly project: string;
  readonly ref: string;
  readonly title: string;
}

export interface CaretakerWork {
  readonly reason: string;
  readonly startedAt?: string;
  readonly environmentId?: string;
  readonly threadId?: string;
  readonly tasks: readonly CaretakerTask[];
}

export interface CaretakerState {
  readonly mode: CaretakerMode;
  readonly threads?: number;
  /** Whether a fresh agent reviews handed-over pull requests, in any mode. Missing from an older home. */
  readonly reviews?: boolean;
  readonly rest?: string;
  readonly host?: boolean;
  readonly work: readonly CaretakerWork[];
}

export interface CaretakerChange {
  readonly mode?: CaretakerMode;
  readonly threads?: number;
  readonly reviews?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The actions with a switch of their own. A release is set up per grant instead. */
export const DELIVERY_ACTIONS = ["merge", "update", "retry", "timetable"] as const;
export type DeliveryAction = (typeof DELIVERY_ACTIONS)[number];

/** What an earlier run showed a finished release looks like. */
export interface DeliveryPublicationChoice {
  readonly runId: number;
  readonly job: string;
  readonly step: string;
  /** A file name, where `{version}`, `{sha}` or `{tag}` may stand for the part that changes. */
  readonly asset: string;
  readonly environment?: string;
  /** Present, even when empty, only if Nostreka may start the workflow itself. */
  readonly inputs?: Readonly<Record<string, string>>;
}
export interface DeliveryPublication extends DeliveryPublicationChoice {
  readonly name: string;
  readonly workflowId: number;
}
export interface DeliveryExamples {
  readonly runs: ReadonlyArray<{
    readonly runId: number;
    readonly workflowId: number;
    readonly name: string;
    readonly sha: string;
    readonly steps: ReadonlyArray<{
      readonly job: string;
      readonly step: string;
      /** The files this step published. Without it, any file of the run may be its own. */
      readonly assets?: readonly string[];
    }>;
    readonly assets: readonly string[];
  }>;
  readonly environments: readonly string[];
}

export interface DeliveryGrant {
  readonly id: string;
  /** A repository by name, or everything below a path with `/*` at the end. */
  readonly repository: string;
  readonly base: string;
  readonly host: string;
  readonly account: string;
  readonly ready: boolean;
  readonly actions: readonly DeliveryAction[];
  /** What its computer can do now. An older one can do nothing. */
  readonly supported: readonly DeliveryAction[];
  /** Whether its computer can follow a release now. Older homes leave it out. */
  readonly canPublish?: boolean;
  readonly publication?: DeliveryPublication;
}
export interface DeliveryHost {
  readonly environmentId: string;
  readonly name: string;
  /** What it can do through GitHub. Empty when only its own delivery tool can act. */
  readonly actions: readonly DeliveryAction[];
  /** Whether a repository may be added only to follow its releases. Older homes leave it out. */
  readonly canPublish?: boolean;
}
export interface DeliveryState {
  readonly grants: readonly DeliveryGrant[];
  readonly hosts: readonly DeliveryHost[];
}
export interface DeliveryTarget {
  readonly repository: string;
  readonly accountId: string;
  readonly account: string;
  readonly base?: string;
  readonly branches: readonly string[];
  /** The computer's own delivery tool answers for this repository, with its own `actions`. Older homes leave both out. */
  readonly tool?: boolean;
  readonly actions?: readonly DeliveryAction[];
}
export interface DeliveryChange {
  readonly add?: {
    readonly environmentId: string;
    readonly repository: string;
    readonly base: string;
    readonly accountId: string;
    readonly actions: readonly DeliveryAction[];
  };
  readonly change?: { readonly id: string; readonly action: DeliveryAction; readonly on: boolean };
  readonly remove?: string;
  readonly publication?:
    | ({ readonly id: string } & DeliveryPublicationChoice)
    | { readonly id: string; readonly remove: true };
}

/** Leaves out actions this version has no words for, so nobody agrees to something unnamed. */
const knownDeliveryActions = (actions: readonly string[]) =>
  DELIVERY_ACTIONS.filter((action) => actions.includes(action));

export function decodeDelivery(raw: unknown): DeliveryState {
  const { grants, hosts } = raw as DeliveryState;
  return {
    grants: grants.map((grant) => ({
      ...grant,
      actions: knownDeliveryActions(grant.actions),
      supported: knownDeliveryActions(grant.supported),
    })),
    // A host listed without any action has a delivery tool. One with only unknown actions has nothing to offer here.
    hosts: hosts.flatMap((host) => {
      const actions = knownDeliveryActions(host.actions);
      return actions.length > 0 || host.actions.length === 0 || host.canPublish === true
        ? [{ ...host, actions }]
        : [];
    }),
  };
}

/** Decodes a `caretaker` reply, tolerating missing optional fields and newer server fields. */
export function decodeCaretaker(raw: unknown): CaretakerState {
  if (!isRecord(raw)) return { mode: "off", work: [] };
  const mode: CaretakerMode =
    raw.mode === "care" || raw.mode === "act" || raw.mode === "off" ? raw.mode : "off";
  const work: CaretakerWork[] = Array.isArray(raw.work)
    ? raw.work.flatMap((entry): CaretakerWork[] => {
        if (!isRecord(entry)) return [];
        const tasks: CaretakerTask[] = Array.isArray(entry.tasks)
          ? entry.tasks.flatMap((task): CaretakerTask[] =>
              isRecord(task)
                ? [
                    {
                      project: typeof task.project === "string" ? task.project : "",
                      ref: typeof task.ref === "string" ? task.ref : "",
                      title: typeof task.title === "string" ? task.title : "",
                    },
                  ]
                : [],
            )
          : [];
        return [
          {
            reason: typeof entry.reason === "string" ? entry.reason : "",
            ...(typeof entry.startedAt === "string" ? { startedAt: entry.startedAt } : {}),
            ...(typeof entry.environmentId === "string"
              ? { environmentId: entry.environmentId }
              : {}),
            ...(typeof entry.threadId === "string" ? { threadId: entry.threadId } : {}),
            tasks,
          },
        ];
      })
    : [];
  const threads =
    typeof raw.threads === "number" && Number.isInteger(raw.threads) && raw.threads >= 1
      ? raw.threads
      : undefined;
  return {
    mode,
    ...(threads !== undefined ? { threads } : {}),
    ...(typeof raw.reviews === "boolean" ? { reviews: raw.reviews } : {}),
    ...(typeof raw.rest === "string" && raw.rest ? { rest: raw.rest } : {}),
    ...(typeof raw.host === "boolean" ? { host: raw.host } : {}),
    work,
  };
}

/** A home from before the task board sends none of the board's fields. */
export interface TetTask extends Partial<BoardTask> {
  readonly title: string;
  readonly body?: string;
  /** Tet's reason to close the task, for the person to accept or turn down. */
  readonly proposal?: {
    readonly id: string;
    readonly reason: "done" | "wontfix" | "duplicate";
    readonly evidence: string;
    readonly duplicate?: string;
  };
}

const MessageReply = Schema.Struct({ messageId: Schema.String, text: Schema.String });

export interface TetContactFile {
  readonly id: string;
  readonly fileId?: string;
  readonly canRetryDelivery?: boolean;
  readonly delivery?: import("@t3tools/contracts").FileDelivery;
  readonly sourcePath?: string;
  readonly fullSizeBytes?: number;
  readonly latestAttachmentId?: string;
  readonly publishedHeight?: number;
  readonly name: string;
  readonly mime: string;
  readonly version?: string;
  readonly ref: TetSeszatRef;
  readonly fileRef?: FileRef;
}

/** Why a turn failed. A newer home can name a cause this version does not know. */
export interface TetTurnError {
  readonly runId: string;
  readonly cause: string;
  readonly code?: string;
  /** ISO time when a usage limit renews. */
  readonly resetAt?: string;
  /** The person's message to send again, on this page. Missing when that would not help. */
  readonly retryMessageId?: string;
}

export interface TetAnswer {
  readonly question: string;
  /** Empty when the person only attached files or chose nothing. */
  readonly answer: string;
  readonly fileIds?: ReadonlyArray<string>;
}

export interface TetContactMessage {
  readonly id: string;
  readonly ref: TetSeszatRef;
  readonly role: "user" | "assistant" | "system";
  readonly author: string;
  readonly agent?: boolean;
  readonly agentRef?: TetSeszatRef;
  readonly failed?: boolean;
  readonly guidance?: import("./guidance").GuidanceChange;
  readonly text: string;
  readonly createdAt: string;
  readonly files: ReadonlyArray<TetContactFile>;
  readonly streaming?: boolean;
  /** A Tet notification; `contactWork` reads its job files. */
  readonly eventId?: string;
  /** Set while the message waits in the queue; `cancelQueuedTet` takes it. */
  readonly queuedRunId?: string;
  readonly reminder?: { readonly late: boolean };
  readonly update?: { readonly build: number | null; readonly state: string | null };
  readonly reply?: typeof MessageReply.Type;
  readonly quote?: string;
  readonly quoteSource?: string;
  readonly selected?: readonly SelectedFile[];
  /** Set on a failed turn, whose `text` is the engine's own. Older homes send only the text. */
  readonly error?: TetTurnError;
  /** Set on the person's answer to a question, which `text` repeats. Older homes send only that. */
  readonly answers?: ReadonlyArray<TetAnswer>;
}

export interface TetContactQuestion {
  readonly id: string;
  readonly kind: "question";
  readonly prompt: string;
  readonly questions: ReadonlyArray<unknown>;
  readonly dismissible: boolean;
  /** The page in the owner's Browser that Tet or its helper needs the person on. */
  readonly page?: PageRequest;
  /** When Seszat made a page request. Older homes do not send it. */
  readonly requestedAt?: string;
}

/** A helper's question on its card. `id` names the card and goes back with an answer in words. */
export interface TetHelperQuestion extends TetContactQuestion {
  /** Seszat's ID of a page request, which Browser needs. Older homes do not send it. */
  readonly requestId?: string;
}

export interface TetContactPage {
  readonly ref: TetSeszatRef | null;
  readonly version: string;
  readonly title: string;
  readonly messages: ReadonlyArray<TetContactMessage>;
  readonly workLog: ReadonlyArray<unknown>;
  readonly requests: ReadonlyArray<TetContactQuestion>;
  readonly running: boolean;
  /** What Tet is doing: a known key such as `web_search`, or its own words. */
  readonly activity?: string;
  /** What the avatar shows: one emoji for the current tool, and the last run if it failed. */
  readonly presence?: {
    readonly topic?: string;
    readonly failed?: string;
    readonly waiting?: boolean;
  };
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
  /** Files the home keeps for its own notifications, by `eventId`. */
  readonly eventFiles: Readonly<Record<string, ReadonlyArray<TetWorkFile>>>;
  readonly workReady: boolean;
}

/** A thread that takes no messages once access to Tet ends. */
export interface IsolatedThread extends TetThreadRef {
  /** The person's own rules apply: its Space is only kept apart, not unknown. */
  readonly ownRules?: true;
}

export interface NostrekaTetSnapshot {
  /** The Tet grant from the Connect session. Tet never travels over a host grant. */
  readonly grant: "none" | "offline" | "online";
  readonly catalog: TetCatalog | null;
  /** List labels and filters only. A saved directory cannot authorize a turn or a move. */
  readonly threadSpaces: typeof ThreadSpaces.Type | null;
  /**
   * Tet's contact threads, from the last live answer or the copy saved before this launch, so
   * work-host lists can hide them while Tet is offline. Cleared on sign-out and revocation.
   */
  readonly contactThreads: ReadonlyArray<TetThreadRef>;
  readonly contactThreadsReady: boolean;
  /**
   * False while a connected home has yet to say which threads are helpers or private and no
   * saved copy says so either. Lists wait instead of showing them for a moment.
   */
  readonly placementReady: boolean;
  /** Tet's private helper threads and caretaker threads, saved like `contactThreads`. Lists hide them. */
  readonly helperThreads: ReadonlyArray<TetThreadRef>;
  /** Caretaker threads (also in `helperThreads`), which Space pages show while they are at work. */
  readonly caretakerThreads: ReadonlyArray<TetThreadRef>;
  /** Threads whose Space nobody can name, saved so their titles never show before the first catalog. */
  readonly privateThreads: ReadonlyArray<TetThreadRef>;
  /** Threads of isolated or unknown Spaces; saved for when Tet cannot be asked. */
  readonly isolatedThreads: ReadonlyArray<IsolatedThread>;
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
  readonly selected?: readonly SelectedFile[];
  readonly reply?: typeof MessageReply.Type;
  readonly quote?: string;
  readonly source?: string;
}

export interface TetRespondParams {
  readonly targetThreadId: string;
  readonly requestId: string;
  readonly answers?: Readonly<Record<string, string | ReadonlyArray<string>>>;
  readonly questionIds?: ReadonlyArray<string>;
  readonly files?: ReadonlyArray<TetFileInput>;
  readonly dismiss?: boolean;
}

export type TetWorkFile = Pick<
  TetContactFile,
  "id" | "name" | "mime" | "fileRef" | "version" | "delivery" | "canRetryDelivery" | "fullSizeBytes"
> & { readonly ref?: TetSeszatRef };

/** A published answer of a helper, or the person's own follow-up to it. */
export interface TetMatterReply {
  readonly id: string;
  readonly at: number;
  readonly text?: string;
  readonly question?: string;
}
export interface TetHelperAnswer extends TetMatterReply {
  readonly own?: undefined;
  /** The message ID that `contactFile` takes for `files`. */
  readonly result?: string;
  readonly files?: ReadonlyArray<TetWorkFile>;
}
export interface TetOwnFollowUp extends TetMatterReply {
  readonly own: true;
  readonly files?: ReadonlyArray<string>;
}

export interface TetMatter {
  readonly id: string;
  readonly spaceId: string;
  readonly state: string;
  readonly cardAt?: number;
  /** Stable across status changes and follow-ups, unlike cardAt. */
  readonly startedAt?: number;
  readonly originMessageId?: string;
  readonly consultation?: true;
  readonly brief?: string;
  readonly replyPending?: boolean;
  readonly canStop: boolean;
  /** A question left open by an earlier run, which Stop no longer reaches. Older homes never set it. */
  readonly canDismiss?: boolean;
  readonly thread?: TetThreadRef;
  readonly title?: string;
  /** Chosen by Tet for what the work is about. */
  readonly emoji?: string;
  readonly runId?: string;
  readonly stopping?: boolean;
  readonly request?:
    | TetHelperQuestion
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
  readonly files?: ReadonlyArray<TetWorkFile>;
  readonly replies?: ReadonlyArray<TetHelperAnswer | TetOwnFollowUp>;
  /** The person moved this helper's thread to their own threads. */
  readonly added?: boolean;
  readonly adopted?: { readonly agent: string; readonly host: string };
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
  Schema.Struct({ dismiss: Schema.Literal(true) }),
  Schema.Struct({ addToChats: Schema.Literal(true) }),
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

export const matterNeedsReply = (matter: TetMatter) =>
  !matter.stopping &&
  !matter.replyPending &&
  ["question", "approval", "takeover"].includes(matter.state);

function fromPerson(message: TetContactMessage, ref?: TetSeszatRef | null) {
  return (
    message.role === "user" &&
    !message.agent &&
    !message.failed &&
    !message.eventId &&
    !message.queuedRunId &&
    (!ref || ref.threadId === message.ref.threadId)
  );
}

export function backgroundConsultations(page: TetContactPage, matters: readonly TetMatter[]) {
  const questions = page.messages.filter((message) => fromPerson(message, page.ref));
  const latest = questions.pop();
  if (!latest) return [];
  const previous = new Set(questions.map((message) => message.id));
  return matters.filter(
    (matter) =>
      matter.thread &&
      matter.consultation &&
      !matter.added &&
      matter.originMessageId &&
      (previous.has(matter.originMessageId) ||
        (page.hasOlder &&
          matter.originMessageId !== latest.id &&
          matter.startedAt !== undefined &&
          matter.startedAt < Date.parse(latest.createdAt))) &&
      (matter.replyPending || !["done", "cancelled", "failed"].includes(matter.state)),
  );
}

export type TetConversationRow =
  | TetContactMessage
  | { readonly id: string; readonly consultation: TetMatter }
  | {
      readonly id: string;
      readonly matter: TetMatter;
      readonly reply: TetHelperAnswer | undefined;
      readonly followUps: ReadonlyArray<TetHelperAnswer | TetOwnFollowUp>;
    }
  | { readonly id: string; readonly action: TetIntegrationAction };

/**
 * A consultation belongs to the question. Other jobs stay where they started,
 * or at their first published answer for jobs predating startedAt.
 */
export function conversationRows(
  page: Pick<TetContactPage, "messages" | "hasOlder" | "ref">,
  matters: readonly TetMatter[],
  actions: TetCatalog["integrationActions"] = [],
): ReadonlyArray<TetConversationRow> {
  const start = page.hasOlder ? Date.parse(page.messages[0]?.createdAt ?? "") : -Infinity;
  const events: Array<{ at: number; row: TetConversationRow }> = [];
  const consultations = new Map<string, TetMatter[]>();
  for (const action of actions) {
    const at = Date.parse(action.createdAt);
    if ("summary" in action && (at >= start || action.status === "pending"))
      events.push({ at, row: { id: `integration/${action.id}`, action } });
  }
  for (const matter of matters) {
    if (!matter.thread) continue;
    if (matter.consultation && !matter.added) {
      if (matter.originMessageId) {
        const group = consultations.get(matter.originMessageId) ?? [];
        group.push(matter);
        consultations.set(matter.originMessageId, group);
      }
      continue;
    }
    const replies = matter.replies ?? [];
    const first = replies.findIndex((reply) => !reply.own);
    const reply = replies[first];
    const startedAt = matter.adopted ? undefined : matter.startedAt;
    const at = startedAt ?? reply?.at;
    if (at === undefined || at < start || reply?.own) continue;
    events.push({
      at,
      row: {
        id: startedAt === undefined && reply ? reply.id : `job/${matter.id}`,
        matter,
        reply: matter.added ? undefined : reply,
        followUps: !reply || matter.added ? [] : replies.slice(first + 1),
      },
    });
  }
  events.sort((left, right) => left.at - right.at);
  const rows: TetConversationRow[] = [];
  let next = 0;
  for (const message of page.messages) {
    const at = Date.parse(message.createdAt);
    while (events[next] && events[next]!.at < at) rows.push(events[next++]!.row);
    rows.push(message);
    if (fromPerson(message, page.ref)) {
      for (const consultation of consultations.get(message.id) ?? []) {
        rows.push({ id: `job/${consultation.id}`, consultation });
      }
    }
  }
  return rows.concat(events.slice(next).map((event) => event.row));
}

export type TetWaitingItem = {
  readonly id: string;
  readonly spaceId: string;
  readonly title?: string;
  /** Its Space is unknown or its content did not come: a list says only that something waits. */
  readonly masked: boolean;
  /** What the person is needed for on a page. */
  readonly page?: PageNeed;
} & (
  | { readonly kind: "question" }
  | { readonly kind: "helper"; readonly thread?: TetThreadRef }
  | { readonly kind: "decision"; readonly issue: string; readonly accept?: true }
  | { readonly kind: "signIn"; readonly integration: string }
  | {
      readonly kind: "action";
      readonly masked: false;
      readonly action: TetIntegrationAction;
    }
  | { readonly kind: "action"; readonly masked: true }
);

/** Everything in Tet's care that waits for the person. Its length is the count. */
export function tetWaiting(
  { grant, catalog, contact }: Pick<NostrekaTetSnapshot, "grant" | "catalog" | "contact">,
  now: number,
): readonly TetWaitingItem[] {
  if (grant !== "online") return [];
  const known = new Set(catalog?.spaces.map((space) => space.id));
  const isUnknown = (spaceId: string) => spaceId !== "personal" && !known.has(spaceId);
  const content = (spaceId: string, title: string | undefined) =>
    title === undefined || isUnknown(spaceId) ? { masked: true } : { masked: false, title };
  const items: TetWaitingItem[] = [];

  const asked = { kind: "question", spaceId: "personal", masked: false } as const;
  if (contact.status === "live" && contact.page) {
    for (const { id, prompt, page } of contact.page.requests)
      items.push({
        ...asked,
        id: `question/${id}`,
        // The agent's own words stay out of a list. The page says what is needed.
        ...(page ? { page: needOf(page) } : { title: prompt }),
      });
  } else if (catalog?.contactWaiting) items.push({ ...asked, id: "question" });

  const jobs = (catalog?.waitingJobs ?? []).map(({ spaceId, title, page, ...thread }) => ({
    id: JSON.stringify([thread.environmentId, thread.threadId]),
    spaceId,
    title,
    page,
    thread,
  }));
  // A card from a Space hidden from Tet comes without its thread and question. The catalog has both.
  const helpers = contact.workReady
    ? [
        ...contact.matters
          .filter((matter) => matter.thread && matterNeedsReply(matter))
          .map(({ id, spaceId, title, thread, request }) => ({
            id,
            spaceId,
            title,
            page: request?.kind === "question" && request.page ? needOf(request.page) : undefined,
            thread,
          })),
        ...jobs.filter(
          (job) =>
            !contact.matters.some(({ thread }) => thread && isSameThread(thread, job.thread)),
        ),
      ]
    : jobs;
  for (const { id, spaceId, title, page, thread } of helpers) {
    items.push({
      kind: "helper",
      id: `helper/${id}`,
      spaceId,
      ...content(spaceId, title),
      ...(page && !isUnknown(spaceId) ? { page } : {}),
      ...(thread ? { thread } : {}),
    });
  }

  for (const action of catalog?.integrationActions ?? []) {
    if (action.status !== "pending" || Date.parse(action.expiresAt) <= now) continue;
    const item = { kind: "action", id: `action/${action.id}`, spaceId: action.spaceId } as const;
    items.push(
      "summary" in action && !isUnknown(action.spaceId)
        ? { ...item, masked: false, action }
        : { ...item, masked: true },
    );
  }

  for (const { spaceId, issue, title, accept } of catalog?.decisions ?? []) {
    const id = `decision/${JSON.stringify([spaceId, issue])}`;
    items.push({
      kind: "decision",
      id,
      spaceId,
      issue,
      ...(accept ? { accept } : {}),
      ...content(spaceId, title),
    });
  }

  for (const { id, spaceId, name } of catalog?.integrationSignIns ?? []) {
    items.push({
      kind: "signIn",
      id: `sign-in/${id}`,
      spaceId,
      integration: id,
      ...(name === undefined || isUnknown(spaceId)
        ? { masked: true }
        : { masked: false, title: name }),
    });
  }
  return items;
}

/** The work thread where an item is answered, or undefined for Tet's own conversation. */
export function waitingThread(
  item: TetWaitingItem,
  { catalog, contactThreads }: Pick<NostrekaTetSnapshot, "catalog" | "contactThreads">,
): TetThreadRef | undefined {
  if (item.kind === "action") {
    const origin = item.masked ? null : threadRef(item.action.origin);
    return origin && !isTetContactThreadIn(contactThreads, origin.environmentId, origin.threadId)
      ? origin
      : undefined;
  }
  if (item.kind !== "helper") return undefined;
  const space = catalog?.spaces.find(({ id }) => id === item.spaceId);
  const personal = catalog?.spaces.find(({ id }) => id === "personal");
  if (!space || owningSpaceId(space) === "personal") return undefined;
  const owner = space.parentId ? catalog?.spaces.find(({ id }) => id === space.parentId) : space;
  // Tet's conversation shows no question from a Space that Personal cannot see.
  return space.visibleToOthers === false ||
    owner?.visibleToOthers === false ||
    personal?.seesOthers === false
    ? item.thread
    : undefined;
}

/** What moving a thread to another Space changes. Older homes leave out `busy` and `matter`. */
export interface TetMovePlan {
  /** The Spaces that would gain the conversation. */
  readonly readers: readonly string[];
  /** The saved items it would lose. */
  readonly unavailable: readonly string[];
  readonly preview: string;
  readonly busy?: boolean;
  /** The project that will be detached when moving this thread to another Space. */
  readonly clearsProject?: string;
  /** Tet's matter about this thread, which does not move with it. */
  readonly matter?: { readonly space: string; readonly continues: boolean };
}

export interface TetProjectMovePlan {
  readonly from: string;
  readonly to: string;
  readonly readers: readonly string[];
  readonly hiddenReaders?: number;
  readonly movingThreads: number;
  readonly detachedThreads: number;
  /** Single files that stay in the current Space and leave the project. Missing from an older home. */
  readonly detachedFiles?: number;
  readonly preview: string;
}

/** `undo` is the `preview` that moves the thread back. Older homes confirm a move without details. */
export type TetMoveResult = Partial<Omit<TetMovePlan, "busy">> & { readonly undo?: string };

/** `status` is null when Tet could not be reached at all. */
export class TetCallError extends Schema.TaggedError<TetCallError>()("TetCallError", {
  status: Schema.NullOr(Schema.Number),
  message: Schema.String,
}) {}

export const isTetCallError = Schema.is(TetCallError);
const isAccessDenied = (error: unknown) =>
  isTetCallError(error) && DENIED_STATUSES.includes(error.status ?? 0);

/** Tet could not be reached or was restarting, so the same call can succeed later. */
export const isTetOutage = (error: unknown) =>
  isTetCallError(error) && (error.status === null || error.status >= 500);

/** The home refused because something changed since it was shown. */
export const isTetConflict = (error: unknown) => isTetCallError(error) && error.status === 409;

/** The home was asked about a thread in a Space that no longer holds it. */
const isThreadElsewhere = (error: unknown) => isTetCallError(error) && error.status === 404;

export function isTetRejection(error: unknown) {
  if (!isTetCallError(error) || error.status === null || isAccessDenied(error)) return false;
  return (
    error.status >= 400 && error.status < 500 && ![407, 408, 425, 429, 499].includes(error.status)
  );
}

type TetDraftAttachment = typeof DraftComposerAttachmentSchema.Type;
export interface TetDraftFiles {
  readonly read: (attachment: TetDraftAttachment) => Promise<TetFileInput>;
  readonly remove: (attachment: TetDraftAttachment) => void;
}

const draftFiles: TetDraftFiles = {
  async read(attachment) {
    const { name, mimeType: mime } = attachment;
    if (attachment.fileUri === undefined) {
      const inline = attachment.type === "image" ? attachment.dataUrl : undefined;
      return { name, mime, base64: inline?.slice(inline.indexOf(",") + 1) ?? "" };
    }
    const { File, Paths } = await import("expo-file-system");
    const uri = resolveOwnedComposerAttachmentFileUri(attachment.fileUri, Paths.document.uri);
    return { name, mime, base64: await new File(uri ?? attachment.fileUri).base64() };
  },
  remove(attachment) {
    if (attachment.fileUri === undefined) return;
    const uri = attachment.fileUri;
    void import("../lib/composerImages").then((images) =>
      images.removePersistedComposerAttachmentFile(uri),
    );
  },
};

export interface NostrekaTetClientOptions {
  readonly onContactVerified?: () => void;
  readonly router?: Pick<NostrekaHostRouter, "tetCall">;
  readonly session?: Pick<NostrekaConnectSession, "getSnapshot" | "subscribe">;
  readonly storage?: SandboxJsonStore;
  readonly draftStorage?: SandboxJsonStore;
  readonly pageStorage?: SandboxJsonStore;
  readonly files?: TetDraftFiles;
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

function threadRefs(value: unknown): ReadonlyArray<TetThreadRef> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const ref = threadRef(entry);
    return ref === null ? [] : [ref];
  });
}

function isolatedRefs(value: unknown): ReadonlyArray<IsolatedThread> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const ref = threadRef(entry);
    if (ref === null) return [];
    return [(entry as IsolatedThread).ownRules === true ? { ...ref, ownRules: true } : ref];
  });
}

function storedThreads(value: unknown) {
  if (typeof value !== "object" || value === null) return null;
  const {
    version,
    threads,
    helpers,
    caretaker,
    private: hidden,
    isolated,
    threadSpaces,
  } = value as Record<string, unknown>;
  if (version !== 1 || !Array.isArray(threads)) return null;
  return {
    threadSpaces: Option.getOrNull(readThreadSpaces(threadSpaces)),
    placementReady: [helpers, hidden, isolated].every(Array.isArray),
    contactThreads: threadRefs(threads),
    helperThreads: threadRefs(helpers),
    caretakerThreads: threadRefs(caretaker),
    privateThreads: threadRefs(hidden),
    isolatedThreads: isolatedRefs(isolated),
  };
}

/** Isolated threads by home. A copy from before they were kept by home belongs to no known one. */
function storedClosedThreads(
  value: unknown,
): Readonly<Record<string, ReadonlyArray<IsolatedThread>>> {
  const { closed, isolated } = (value ?? {}) as Record<string, unknown>;
  if (typeof closed !== "object" || closed === null)
    return Array.isArray(isolated) ? { [UNKNOWN_HOME]: isolatedRefs(isolated) } : {};
  return Object.fromEntries(
    Object.entries(closed).map(([home, refs]) => [home, isolatedRefs(refs)]),
  );
}

function normalizeContactPage(page: TetContactPage, spaceId: string): TetContactPage {
  return {
    ...page,
    messages: page.messages.map((message) =>
      message.files?.length > 0
        ? { ...message, files: message.files.map((file) => messageFile(file, spaceId)) }
        : message,
    ),
  };
}

function normalizeMatterFiles(matter: TetMatter): TetMatter {
  return {
    ...matter,
    ...(matter.files
      ? { files: matter.files.map((file) => messageFile(file, matter.spaceId, matter.result)) }
      : {}),
    ...(matter.replies
      ? {
          replies: matter.replies.map((reply) =>
            !reply.own && reply.files
              ? {
                  ...reply,
                  files: reply.files.map((file) => messageFile(file, matter.spaceId, reply.result)),
                }
              : reply,
          ),
        }
      : {}),
  };
}

function storedPage(value: unknown) {
  if (typeof value !== "object" || value === null) return null;
  const { version, page, matters, eventFiles } = value as Partial<TetContactState> & {
    readonly version?: unknown;
  };
  if (version !== 1 || !Array.isArray(page?.messages) || !Array.isArray(page.requests)) return null;
  const normalizedEventFiles: Record<string, TetWorkFile[]> = {};
  for (const [eventId, list] of Object.entries(eventFiles ?? {})) {
    normalizedEventFiles[eventId] = Array.isArray(list)
      ? (list as ReadonlyArray<TetWorkFile>).map((file) => messageFile(file, "personal", eventId))
      : [];
  }
  return {
    page: normalizeContactPage(page, "personal"),
    matters: (matters ?? []).map(normalizeMatterFiles),
    eventFiles: normalizedEventFiles,
  };
}

const UNKNOWN_HOME = "";
type ThreadPlaces = Pick<
  NostrekaTetSnapshot,
  "helperThreads" | "caretakerThreads" | "privateThreads" | "isolatedThreads"
>;
const NO_PLACES: ThreadPlaces = {
  helperThreads: [],
  caretakerThreads: [],
  privateThreads: [],
  isolatedThreads: [],
};

/** A thread's place that a catalog asked for earlier does not know: null once it left its Space. */
interface NewerPlace {
  readonly ref: TetThreadRef;
  readonly spaceId: string | null;
}

function threadPlacement({ assignments = [], spaces }: Pick<TetCatalog, "assignments" | "spaces">) {
  const known = new Map(spaces.map((s) => [s.id, s]));
  const helperThreads: TetThreadRef[] = [];
  const caretakerThreads: TetThreadRef[] = [];
  const privateThreads: TetThreadRef[] = [];
  const isolatedThreads: IsolatedThread[] = [];
  for (const { ref, spaceId, helper, hiddenHelper } of assignments) {
    const isPrivate = spaceId !== "personal" && !known.has(spaceId);
    if (hiddenHelper || helper?.added === false) {
      helperThreads.push(ref);
      if (hiddenHelper === "caretaker") {
        caretakerThreads.push(ref);
        if (isPrivate) privateThreads.push(ref);
      }
    } else if (isPrivate) privateThreads.push(ref);
    if (spaceId === "personal") continue;
    const space = known.get(spaceId);
    if (!space) isolatedThreads.push(ref);
    else if (space.seesOthers === false || space.visibleToOthers === false)
      isolatedThreads.push({ ...ref, ownRules: true });
  }
  return { helperThreads, caretakerThreads, privateThreads, isolatedThreads };
}

const isSameThread = (left: TetThreadRef, right: TetThreadRef) =>
  left.environmentId === right.environmentId && left.threadId === right.threadId;
const isSameIsolated = (left: IsolatedThread, right: IsolatedThread) =>
  isSameThread(left, right) && left.ownRules === right.ownRules;
const sameThreads = (left: ReadonlyArray<IsolatedThread>, right: ReadonlyArray<IsolatedThread>) =>
  left.length === right.length && left.every((ref, index) => isSameIsolated(ref, right[index]!));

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

/** `displaced` is the typed answer that a chosen option replaced. */
export type AnswerFields = Record<string, PendingUserInputDraftAnswer & { displaced?: string }>;
const Attachments = Schema.optional(Schema.Array(DraftComposerAttachmentSchema));
const Outgoing = Schema.Struct({
  /** Tet knows a repeated message by it, so it never changes. */
  commandId: Schema.String,
  text: Schema.String,
  attachments: Attachments,
  selected: Schema.optional(Schema.Array(SelectedFile)),
  /** What a message sent again pointed at. The phone's composer cannot hold these. */
  reply: Schema.optionalKey(MessageReply),
  quote: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(Schema.String),
  /** Sent at least once without an answer, so Tet may already have it. */
  tried: Schema.optionalKey(Schema.Boolean),
  /** Waits for the person, and holds back the messages after it. */
  stopped: Schema.optionalKey(Schema.Literals(["rejected", "failed"])),
});
/** A message that left the composer and that Tet has not confirmed yet. */
export type TetOutgoing = typeof Outgoing.Type;
const StoredDraft = Schema.Struct({
  text: Schema.String,
  /** The task's question that `text` was begun for. A newer question must not get it unseen. */
  asked: Schema.optionalKey(Schema.String),
  attachments: Attachments,
  selected: Schema.optional(Schema.Array(SelectedFile)),
  outbox: Schema.optionalKey(Schema.Array(Outgoing)),
  /** Written by versions that kept one message, together with `revision`. */
  pending: Schema.optional(
    Schema.Struct({
      commandId: Schema.String,
      text: Schema.String,
      attachments: Attachments,
      revision: Schema.Int,
      offline: Schema.optionalKey(Schema.Literals(["waiting", "tried"])),
    }),
  ),
  revision: Schema.optionalKey(Schema.Int),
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
        displaced: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
});
const isDrafts = Schema.is(Schema.Record(Schema.String, StoredDraft));
type TetDraft = Pick<
  typeof StoredDraft.Type,
  "text" | "asked" | "attachments" | "selected" | "pendingMatter"
> & {
  readonly outbox: ReadonlyArray<TetOutgoing>;
  readonly answers: ReadonlyMap<string, AnswerFields>;
};
const EMPTY_DRAFT: TetDraft = { text: "", outbox: [], answers: new Map() };

function storedDraft(saved: typeof StoredDraft.Type): TetDraft {
  const { text, attachments, pendingMatter, pending, revision } = saved;
  const draft = {
    text,
    ...(saved.asked === undefined ? {} : { asked: saved.asked }),
    attachments,
    selected: saved.selected,
    pendingMatter,
    outbox: saved.outbox ?? [],
    answers: new Map(Object.entries(saved.answers)),
  };
  if (!pending) return draft;
  const { commandId, offline } = pending;
  const message = { commandId, text: pending.text, attachments: pending.attachments };
  if (offline === "waiting") return { ...draft, outbox: [message] };
  const tried = { ...message, tried: true };
  if (offline === "tried") return { ...draft, outbox: [tried] };
  // Sent online, so the composer kept its text. An edited one may be meant to replace it.
  if (pending.revision !== revision)
    return { ...draft, outbox: [{ ...tried, stopped: "failed" as const }] };
  return { ...draft, text: "", attachments: [], outbox: [tried] };
}

function joinAttachments(...lists: ReadonlyArray<ReadonlyArray<TetDraftAttachment> | undefined>) {
  const files = lists.flatMap((list) => list ?? []);
  return [...new Map(files.map((file) => [file.id, file])).values()];
}

type TetDraftContent = Pick<TetOutgoing, "text" | "attachments" | "selected">;
const joinContent = (first: TetDraftContent, second: TetDraftContent) => ({
  text: [first.text, second.text].filter((text) => text.trim()).join("\n\n"),
  attachments: joinAttachments(first.attachments, second.attachments),
  selected: uniqueFiles([...(first.selected ?? []), ...(second.selected ?? [])]),
});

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
  eventFiles: {},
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
  readonly #answering = new Set<string>();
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
    threadSpaces: null,
    contactThreads: [],
    contactThreadsReady: false,
    placementReady: false,
    helperThreads: [],
    caretakerThreads: [],
    privateThreads: [],
    isolatedThreads: [],
    contact: IDLE_CONTACT,
  };
  #started = false;
  #background = false;
  // Bumped by sign-out: answers from before it must not restore what it removed.
  #generation = 0;
  /** Where the last catalog, or the copy saved from it, put each thread. */
  #places: ThreadPlaces = NO_PLACES;
  #newerPlaces: ReadonlyArray<NewerPlace> = [];
  /** By home, its last `isolatedThreads`. They name no Space, so they outlast a sign-out. */
  #closedThreads: Readonly<Record<string, ReadonlyArray<IsolatedThread>>> = {};
  /** Whether this phone lost its access to Tet, or never had any. Not while it only reconnects. */
  #accessEnded = false;
  #placesKnown = false;
  #threadSpaces: typeof ThreadSpaces.Type | null = null;
  /** The home whose catalog, not a saved copy of one, gave `#places`. */
  #placesHome: string | undefined;
  #contactKnown = false;
  #catalogsAsked = 0;
  #catalogTaken = 0;
  #threadsRead = false;
  #threadsUnsaved = false;
  readonly #draftStorage: SandboxJsonStore;
  readonly #files: TetDraftFiles;
  readonly #pageStorage: SandboxJsonStore;
  readonly #sending = new Set<string>();
  #savedPage: TetContactPage | null = null;
  #pageTimer: ReturnType<typeof setTimeout> | null = null;
  #draftsReady = false;
  #draftResets = 0;
  #draftSession = 0;
  #catalogRun: AbortController | null = null;
  #refreshWork: (() => void) | null = null;
  #retryContact: (() => void) | null = null;
  #stopFollow: (() => void) | null = null;

  constructor(options: NostrekaTetClientOptions = {}) {
    this.#onContactVerified = options.onContactVerified;
    this.#router = options.router ?? nostrekaHostRouter;
    this.#session = options.session ?? nostrekaConnectSession;
    this.#storage = options.storage ?? createSandboxJsonStore("nostreka-tet-contacts.v1.json");
    this.#draftStorage =
      options.draftStorage ?? createSandboxJsonStore("nostreka-tet-drafts.v1.json");
    this.#pageStorage =
      options.pageStorage ?? createSandboxJsonStore("nostreka-tet-conversation.v1.json");
    this.#files = options.files ?? draftFiles;
    this.#wait = options.wait ?? waitFor;
  }

  /** Loads the saved contact threads and follows the Tet grant. Safe to call repeatedly. */
  start(): void {
    if (this.#started) return;
    this.#started = true;
    void this.#loadContactThreads();
    void this.#loadDrafts();
    void this.#loadPage();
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

  /**
   * Whether a thread's message may leave now, and with which rules. "closed", for an unknown Space,
   * leaves the person's own out. An archived Space goes by its switches, like any other. A home that
   * is only offline keeps its last word. Once access ends, every isolated thread is refused. `meant`
   * is a new thread's Space, which must still be there.
   */
  messageRules(
    thread: TetThreadRef,
    meant = "personal",
  ): "refused" | "waiting" | "closed" | "open" {
    const { catalog, isolatedThreads } = this.getSnapshot();
    const isThread = (ref: IsolatedThread) => isSameThread(ref, thread);
    const remembered = Object.values(this.#closedThreads).flat().filter(isThread);
    const isolated = isolatedThreads.filter(isThread);
    if (this.#accessEnded && (isolated.length || remembered.length)) return "refused";
    if (meant !== "personal") {
      if (!catalog) return this.#accessEnded ? "refused" : "waiting";
      if (!catalog.spaces.some(({ id }) => id === meant)) return "refused";
    }
    const places = this.#homeHasSpoken() ? isolated : [...isolated, ...remembered];
    return places.some(({ ownRules }) => !ownRules) ? "closed" : "open";
  }

  /**
   * The Space a thread takes along to another computer. Its next turn starts there at once, so null,
   * which keeps it here, whenever the home cannot say or a message would be refused.
   */
  spaceToMoveWith(thread: TetThreadRef): string | null {
    if (this.#snapshot.grant === "offline" || this.messageRules(thread) === "refused") return null;
    return this.#lastSpace(thread);
  }

  #home = () => this.#session.getSnapshot().tetGrant?.hostId;
  /** Whether the home said where its threads are. Until then, what homes said before stands. */
  #homeHasSpoken = () => this.#placesHome !== undefined && this.#placesHome === this.#home();

  async #reserve<T extends TetSeszatRef>(spaceId: string, params: Record<string, unknown>) {
    const generation = this.#generation;
    const home = this.#home();
    const answer = await this.call<T>("reserve", spaceId, params);
    // Only the home that answered knows the Space, so without it the thread must not start.
    if (generation !== this.#generation || !home || home !== this.#home())
      throw new TetCallError({ status: 401, message: "Access ended." });
    return answer;
  }

  /** Gives a thread that is about to start its Space (and optional project), and the ID it must use. */
  async reserveThread(environmentId: string, spaceId: string, projectId?: string | null) {
    const { threadId } = await this.#reserve(spaceId, {
      environmentId,
      ...(projectId ? { projectId } : {}),
    });
    this.#place({ environmentId, threadId }, spaceId);
    return threadId;
  }

  /**
   * The ID for a thread that carries on another one's conversation, reserved in the same Space
   * (and optional project). Null for Personal without a project, where the phone picks the ID itself.
   * Throws when nobody confirms the Space.
   */
  async reserveBeside(source: TetThreadRef): Promise<string | null> {
    if (this.messageRules(source) === "refused")
      throw new TetCallError({ status: 401, message: "Access ended." });
    const spaceId = this.#lastSpace(source);
    if (spaceId === null) throw new TetCallError({ status: null, message: "Tet is offline." });
    const projectId = this.#lastProject(source, spaceId);
    if (spaceId === "personal" && !projectId) return null;
    const threadId = await this.reserveThread(source.environmentId, spaceId, projectId);
    if (this.#lastSpace(source) !== spaceId || this.#lastProject(source, spaceId) !== projectId)
      throw new TetCallError({ status: 409, message: "The thread's Space changed." });
    return threadId;
  }

  #lastProject(thread: TetThreadRef, spaceId: string): string | null {
    if (this.#accessEnded) return null;
    const { catalog } = this.#snapshot;
    if (!catalog) return null;
    const assignment = catalog.assignments?.find(({ ref }) => isSameThread(ref, thread));
    const projectId = assignment?.projectId ?? null;
    if (!projectId) return null;
    return catalog.spaces.some((space) => space.id === projectId && space.parentId === spaceId)
      ? projectId
      : null;
  }

  /** A thread's Space by the last word of the home, or null while only the home could tell. */
  #lastSpace(thread: TetThreadRef) {
    // Without access there are no Spaces, and what was in an isolated one is refused before this.
    if (this.#accessEnded) return "personal";
    const newer = this.#newerPlaces.find(({ ref }) => isSameThread(ref, thread));
    if (newer) return newer.spaceId;
    const { catalog, contactThreadsReady, placementReady } = this.#snapshot;
    // A home too old to place threads has them all in Personal.
    if (catalog)
      return (
        catalog.assignments?.find(({ ref }) => isSameThread(ref, thread))?.spaceId ?? "personal"
      );
    // A phone that never had Tet has no saved places either, also while it reconnects.
    return !this.#home() && contactThreadsReady && !placementReady ? "personal" : null;
  }

  /** Whether this thread continues a chat imported to Tet, which has to follow it to another computer. */
  continuesImport(thread: TetThreadRef) {
    return !!this.#snapshot.catalog?.history?.some(
      ({ ref, live }) => ref.source !== "tet" && !!live && isSameThread(live, thread),
    );
  }

  /** Whether this thread is in a project, which the home keeps when it moves to another computer. */
  hasProject(thread: TetThreadRef) {
    const spaceId = this.#lastSpace(thread);
    return spaceId !== null && this.#lastProject(thread, spaceId) !== null;
  }

  /** Keeps a moving thread's place in its Space. Null when the home is too old to do it. */
  async reserveHandoff(spaceId: string, environmentId: string, handoffFrom: TetThreadRef) {
    const { threadId, handoffId, excludePersonalGuidance } = await this.#reserve<
      TetSeszatRef & { readonly handoffId?: string; readonly excludePersonalGuidance?: true }
    >(spaceId, { environmentId, handoffFrom });
    if (!handoffId) return null;
    this.#place({ environmentId, threadId }, spaceId);
    return { environmentId, threadId, handoffId, handoffFrom, excludePersonalGuidance };
  }

  finishHandoff({ environmentId, threadId, handoffId, handoffFrom }: TetHandoff, arrived: boolean) {
    const params = { environmentId, threadId, handoffId, handoffFrom, arrived };
    return this.call("finishHandoff", "personal", params);
  }

  /** Holds until a catalog that was asked for after it. */
  #place(ref: TetThreadRef, spaceId: string | null) {
    this.#newerPlaces = [
      ...this.#newerPlaces.filter((place) => !isSameThread(place.ref, ref)),
      { ref, spaceId },
    ];
    this.#publishThreads();
  }

  /** Resolves once the saved exclusions are read, so nothing leaves before they apply. */
  readonly threadsLoaded = () =>
    new Promise<void>((resolve) => {
      if (this.#snapshot.contactThreadsReady) return resolve();
      const stop = this.subscribe(() => {
        if (!this.#snapshot.contactThreadsReady) return;
        stop();
        resolve();
      });
    });

  /** Long polls stop in the background and start fresh on return. */
  setForeground(foreground: boolean) {
    this.#background = !foreground;
    if (foreground) {
      if (this.#snapshot.grant === "online") this.#syncCatalog();
    } else {
      this.#catalogRun?.abort();
      this.#catalogRun = null;
      if (this.#pageTimer) this.#savePage();
    }
  }

  readonly subscribeDrafts = (listener: () => void) => {
    this.#draftListeners.add(listener);
    return () => {
      this.#draftListeners.delete(listener);
    };
  };
  readonly getDraft = (spaceId = "personal") => this.#drafts.get(spaceId) ?? EMPTY_DRAFT;

  readonly draftsReady = () => this.#draftsReady;
  /** Grows when the composer is emptied, so that late keystrokes and dictation stay out of it. */
  readonly draftResets = () => this.#draftResets;
  /**
   * Take it before preparing files for the draft or the queue. A sign-out ends it, and what was
   * prepared must not reach the next account.
   */
  readonly draftSession = () => this.#draftSession;

  #accepts(session: number, prepared: ReadonlyArray<TetDraftAttachment> | undefined) {
    if (session === this.#draftSession) return true;
    for (const attachment of prepared ?? []) this.#files.remove(attachment);
    return false;
  }
  readonly isSending = (spaceId = "personal") => this.#sending.has(spaceId);

  async #loadDrafts() {
    const saved = await this.#draftStorage.load().catch(() => null);
    if (isDrafts(saved)) {
      for (const [space, draft] of Object.entries(saved)) {
        // Signed out while this was loading: only the files are left to remove.
        if (this.#draftsReady) this.#removeFiles(storedDraft(draft));
        else this.#drafts.set(space, storedDraft(draft));
      }
    }
    this.#draftsReady = true;
    for (const listener of this.#draftListeners) listener();
    if (this.#snapshot.grant === "online") this.#deliverWaiting();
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
    void this.#saveDraft(spaceId, { ...this.getDraft(spaceId), text }).catch(() => undefined);
  }

  /** Keeps an unsent answer to a task together with the question it answers. */
  setTaskAnswer(text: string, asked: string | undefined, key: string) {
    const { asked: _, ...draft } = this.getDraft(key);
    void this.#saveDraft(key, {
      ...draft,
      text,
      ...(text && asked !== undefined ? { asked } : {}),
    }).catch(() => undefined);
  }

  async addReference(file: SelectedFile, session: number) {
    if (!this.#accepts(session, undefined)) return;
    const draft = this.getDraft();
    await this.#saveDraft("personal", {
      ...draft,
      selected: uniqueFiles([...(draft.selected ?? []), file]),
    });
  }

  removeReference(key: string) {
    const draft = this.getDraft();
    void this.#saveDraft("personal", {
      ...draft,
      selected: draft.selected?.filter((file) => fileKey(file) !== key),
    }).catch(() => undefined);
  }

  async addAttachments(
    added: ReadonlyArray<TetDraftAttachment>,
    session: number,
    spaceId = "personal",
  ) {
    if (!this.#accepts(session, added)) return;
    const draft = this.getDraft(spaceId);
    const attachments = [...(draft.attachments ?? []), ...added];
    await this.#saveDraft(spaceId, { ...draft, attachments });
  }

  removeAttachment(id: string, spaceId = "personal") {
    const draft = this.getDraft(spaceId);
    const removed = draft.attachments?.find((attachment) => attachment.id === id);
    if (!removed) return;
    const attachments = draft.attachments?.filter((attachment) => attachment !== removed);
    void this.#saveDraft(spaceId, { ...draft, attachments }).catch(() => undefined);
    this.#release([removed], spaceId);
  }

  /** Puts a withdrawn message in front of what the person has written since. */
  async restoreDraft(content: TetDraftContent, session: number, spaceId = "personal") {
    if (!this.#accepts(session, content.attachments)) return;
    const draft = this.getDraft(spaceId);
    await this.#saveDraft(spaceId, { ...draft, ...joinContent(content, draft) });
  }

  /**
   * Adds shared content after the draft and returns the files that did not fit. A share that is
   * read again after a crash adds nothing. Null, with nothing added, once the person signed out.
   */
  async shareIntoDraft(content: TetDraftContent, spaceId = "personal") {
    const session = this.#draftSession;
    await new Promise<void>((resolve) => {
      if (this.#draftsReady) return resolve();
      const stop = this.subscribeDrafts(() => {
        if (!this.#draftsReady) return;
        stop();
        resolve();
      });
    });
    if (session !== this.#draftSession || this.#snapshot.grant === "none") return null;
    const draft = this.getDraft(spaceId);
    const drafted = new Set(draft.attachments?.map(({ id }) => id));
    const added = (content.attachments ?? []).filter(({ id }) => !drafted.has(id));
    const room = Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - drafted.size);
    const repeated = draft.text === content.text || draft.text.endsWith(`\n\n${content.text}`);
    const shared = { text: repeated ? "" : content.text, attachments: added.slice(0, room) };
    await this.#saveDraft(spaceId, { ...draft, ...joinContent(draft, shared) });
    return added.slice(room);
  }

  // A message waiting for confirmation may still need the file for its retry.
  #release(attachments: ReadonlyArray<TetDraftAttachment> | undefined, spaceId: string) {
    const { attachments: drafted, outbox } = this.getDraft(spaceId);
    const used = joinAttachments(drafted, ...outbox.map((message) => message.attachments));
    const ids = new Set(used.map(({ id }) => id));
    for (const attachment of attachments ?? []) {
      if (!ids.has(attachment.id)) this.#files.remove(attachment);
    }
  }

  setAnswer(requestId: string, fields: AnswerFields | null, spaceId = "personal") {
    const draft = this.getDraft(spaceId);
    const answers = new Map(draft.answers);
    if (fields) answers.set(requestId, fields);
    else answers.delete(requestId);
    void this.#saveDraft(spaceId, { ...draft, answers }).catch(() => undefined);
  }

  /** Moves the composer's message to the end of the queue, which leaves whenever Tet answers. */
  async queueDraft(newId: () => string, spaceId = "personal") {
    const draft = this.getDraft(spaceId);
    const text = draft.text.trim();
    const { attachments, selected } = draft;
    if (!text && !attachments?.length && !selected?.length) return;
    const message = {
      commandId: newId(),
      text,
      ...(selected?.length ? { selected } : {}),
      ...(attachments?.length ? { attachments } : {}),
    };
    this.#draftResets++;
    await this.#saveDraft(spaceId, {
      ...draft,
      text: "",
      attachments: [],
      selected: [],
      outbox: [...draft.outbox, message],
    });
    this.#deliverIfLive(spaceId);
  }

  /** Queues a message without touching the draft, as for a turn that failed. */
  async queueMessage(message: TetOutgoing, session: number, spaceId = "personal") {
    if (!this.#accepts(session, message.attachments)) return;
    const draft = this.getDraft(spaceId);
    await this.#saveDraft(spaceId, { ...draft, outbox: [...draft.outbox, message] });
    this.#deliverIfLive(spaceId);
  }

  #deliverIfLive(spaceId: string) {
    if (this.#snapshot.grant === "online" && this.#snapshot.contact.status === "live")
      void this.deliver(spaceId).catch(() => undefined);
  }

  // Every answer from Tet is a chance to deliver what a lost connection held back.
  #deliverWaiting() {
    for (const spaceId of this.#drafts.keys()) void this.deliver(spaceId).catch(() => undefined);
  }

  /** Sends the queue in order, up to the first message that Tet does not confirm. */
  async deliver(spaceId = "personal") {
    if (this.#sending.has(spaceId) || !this.getDraft(spaceId).outbox.length) return;
    this.#sending.add(spaceId);
    for (const listener of this.#draftListeners) listener();
    try {
      for (;;) {
        const [message] = this.getDraft(spaceId).outbox;
        if (!message || message.stopped || !(await this.#deliverMessage(message, spaceId))) return;
      }
    } finally {
      this.#sending.delete(spaceId);
      for (const listener of this.#draftListeners) listener();
    }
  }

  async #deliverMessage(message: TetOutgoing, spaceId: string) {
    const {
      attachments = [],
      selected: references = [],
      tried: _tried,
      stopped: _stopped,
      ...params
    } = message;
    const { commandId } = params;
    const selected = uniqueFiles([
      ...references,
      ...attachments.flatMap((a) => (a.selected ? [a.selected] : [])),
    ]);
    if (selected.length && this.#snapshot.catalog?.fileSearchVersion !== 1) {
      if (this.#snapshot.catalog)
        await this.#updateMessage(commandId, { ...message, stopped: "failed" }, spaceId);
      return false;
    }
    let files: ReadonlyArray<TetFileInput>;
    try {
      files = await Promise.all(
        attachments.map(async (item) => {
          const file = await this.#files.read(item);
          return { ...file, ...reuseRevision(item.fileRef, spaceId) };
        }),
      );
    } catch {
      await this.#updateMessage(commandId, { ...message, stopped: "failed" }, spaceId);
      return false;
    }
    // Persist the exact retry before dispatch. The person can sign out during the write.
    await this.#updateMessage(commandId, { ...message, tried: true }, spaceId);
    if (!this.#message(commandId, spaceId)) return false;
    try {
      await this.sendTet(
        { ...params, ...(files.length ? { files } : {}), ...(selected.length ? { selected } : {}) },
        spaceId,
      );
    } catch (error) {
      // Only an earlier attempt can still have reached Tet, so `tried` goes back to what it was.
      if (isTetRejection(error))
        await this.#updateMessage(commandId, { ...message, stopped: "rejected" }, spaceId);
      return false;
    }
    await this.#updateMessage(commandId, null, spaceId);
    return true;
  }

  #message(commandId: string, spaceId: string) {
    return this.getDraft(spaceId).outbox.find((message) => message.commandId === commandId);
  }

  /** `null` takes the message off the queue. */
  async #updateMessage(commandId: string, next: TetOutgoing | null, spaceId: string) {
    const current = this.#message(commandId, spaceId);
    if (!current) return;
    const draft = this.getDraft(spaceId);
    const outbox = draft.outbox.flatMap((message) =>
      message !== current ? [message] : next ? [next] : [],
    );
    await this.#saveDraft(spaceId, { ...draft, outbox });
    if (!next) this.#release(current.attachments, spaceId);
  }

  /** Sends a message again under its own ID, also one that could not be sent before. */
  async retryMessage(commandId: string, spaceId = "personal") {
    const message = this.#message(commandId, spaceId);
    if (message?.stopped === "failed") {
      const { stopped: _stopped, ...waiting } = message;
      await this.#updateMessage(commandId, waiting, spaceId);
    }
    this.#deliverIfLive(spaceId);
  }

  /** Takes a message off the queue if Tet turns out to have it. */
  async checkDelivery(commandId: string, spaceId = "personal") {
    const receipt = await this.call<{ ref: TetSeszatRef; messageId: string } | null>(
      "postOutcome",
      spaceId,
      { kind: "tet", commandId },
    );
    if (!receipt?.messageId || !threadRef(receipt.ref)) return false;
    await this.#updateMessage(commandId, null, spaceId);
    this.#deliverIfLive(spaceId);
    return true;
  }

  /** Takes a message off the queue; `edit` puts it back in front of the current draft. */
  async withdrawMessage(commandId: string, edit: boolean, spaceId = "personal") {
    const message = this.#message(commandId, spaceId);
    const draft = this.getDraft(spaceId);
    // Its delivery is under way, so a copy in the composer could be sent twice.
    if (!message || (this.#sending.has(spaceId) && draft.outbox[0] === message)) return;
    const outbox = draft.outbox.filter((item) => item !== message);
    await this.#saveDraft(spaceId, {
      ...draft,
      outbox,
      ...(edit && joinContent(message, draft)),
    });
    this.#release(message.attachments, spaceId);
    this.#deliverIfLive(spaceId);
  }

  #removeFiles({ attachments, outbox }: Pick<TetDraft, "attachments" | "outbox">) {
    for (const file of joinAttachments(attachments, ...outbox.map((item) => item.attachments)))
      this.#files.remove(file);
  }

  #clearDrafts() {
    this.#draftsReady = true;
    this.#draftResets++;
    this.#draftSession++;
    for (const draft of this.#drafts.values()) this.#removeFiles(draft);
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
    return (await this.#request<T>(method, spaceId, params, signal, foreground)).value as T;
  }

  async #request<T>(
    method: string,
    spaceId: string,
    params: Record<string, unknown>,
    signal: AbortSignal | undefined,
    foreground: boolean,
  ): Promise<{ readonly value?: T; readonly revision?: string }> {
    this.start();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(
      abort,
      method === "contact" || method === "changes" ? CONTACT_TIMEOUT_MS : CALL_TIMEOUT_MS,
    );
    try {
      let result: { readonly status: number; readonly data: unknown };
      try {
        result = await this.#router.tetCall(method, spaceId, params, controller.signal, foreground);
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new TetCallError({ status: null, message: "Tet is offline." });
      }
      const data = (result.data ?? {}) as {
        readonly value?: T;
        readonly revision?: string;
        readonly error?: unknown;
      };
      if (result.status !== 200) {
        if (
          method === "fileSearch" &&
          !signal?.aborted &&
          typeof data.error === "string" &&
          /unknown (?:home request|request|method)|unavailable through the tet home/i.test(
            data.error,
          )
        )
          this.#fileSearchUnavailable();
        throw new TetCallError({
          status: result.status,
          message: typeof data.error === "string" ? data.error : "Tet is unavailable.",
        });
      }
      return data;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  #fileSearchUnavailable() {
    const { catalog } = this.#snapshot;
    if (catalog?.fileSearchVersion === 1)
      this.#update({ catalog: { ...catalog, fileSearchVersion: 0 } });
  }

  async refreshCatalog(signal?: AbortSignal): Promise<TetCatalog> {
    const generation = this.#generation;
    const home = this.#home();
    const asked = this.#newerPlaces;
    const turn = ++this.#catalogsAsked;
    // Tet leaves out the lists that this phone has. Only the catalog named here can complete the answer.
    const listed = this.#snapshot.catalog;
    const buildThrough = process.env.EXPO_PUBLIC_NOSTREKA_BUILD_THROUGH?.trim();
    const params = {
      ...(listed?.marks ? { have: listed.marks } : {}),
      ...(buildThrough && /^\d{4}-\d{2}-\d{2}$/.test(buildThrough)
        ? { client: { app: "phone", through: buildThrough } }
        : {}),
    };
    const catalog = joinParts(
      listed,
      await this.call<TetCatalog>("catalog", "personal", params, signal, false),
    );
    if (generation !== this.#generation || home !== this.#home()) return catalog;
    // Answers can overtake each other, and an older one would undo what the newer one said.
    if (turn < this.#catalogTaken) return catalog;
    this.#catalogTaken = turn;
    const contact = threadRef(catalog.contact);
    this.#places = threadPlacement(catalog);
    this.#newerPlaces = this.#newerPlaces.filter((place) => !asked.includes(place));
    const { [UNKNOWN_HOME]: _, ...closed } = this.#closedThreads;
    this.#closedThreads = closed;
    this.#placesKnown = true;
    this.#placesHome = home;
    this.#threadSpaces = home
      ? Option.getOrNull(
          readThreadSpaces({
            home,
            spaces: catalog.spaces,
            assignments: catalog.assignments ?? [],
          }),
        )
      : null;
    this.#contactKnown = true;
    this.#publishThreads({
      catalog,
      placementReady: true,
      contactThreads: contact === null ? [] : [contact],
    });
    return catalog;
  }

  /** Long-polls the contact conversation into `snapshot.contact` until `stop`. */
  followContact(spaceId = "personal", throughMessageId?: string): TetContactFollow {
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
          const work = await this.call<{
            matters: readonly TetMatter[];
            files?: ReadonlyArray<TetWorkFile & { readonly eventId: string }>;
          }>(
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
            const eventFiles: Record<string, TetWorkFile[]> = {};
            for (const file of work.files ?? []) {
              (eventFiles[file.eventId] ??= []).push(messageFile(file, spaceId, file.eventId));
            }
            const matters = (work.matters ?? []).map(normalizeMatterFiles);
            this.#updateContact({ ...contact, matters, eventFiles, workReady: true });
            this.#savePageSoon();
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
            this.#deliverWaiting();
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
            this.#publishContact(contact === null ? [] : [contact]);
            const previous = this.#snapshot.contact;
            const same = previous.page?.ref?.threadId === contact?.threadId;
            this.#updateContact({
              status: "live",
              spaceId,
              page: normalizeContactPage(page, spaceId),
              loadingOlder: false,
              matters: same ? previous.matters : [],
              eventFiles: same ? previous.eventFiles : {},
              workReady: same && previous.status === "live" && previous.workReady,
            });
            this.#savePageSoon();
            if (contact) void refreshWork();
          } catch (error) {
            if (current.signal.aborted) return;
            if (isAccessDenied(error)) {
              current.abort();
              if (run === current) run = null;
              this.#forgetPage();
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
      this.#retryContact = null;
      const { page, status } = this.#snapshot.contact;
      this.#updateContact(
        page && status !== "denied"
          ? {
              ...IDLE_CONTACT,
              spaceId,
              page,
              matters: this.#snapshot.contact.matters,
              eventFiles: this.#snapshot.contact.eventFiles,
            }
          : IDLE_CONTACT,
      );
    };
    this.#stopFollow = stop;
    const previous = this.#snapshot.contact;
    this.#updateContact({
      status: "connecting",
      spaceId,
      matters: previous.spaceId === spaceId ? previous.matters : [],
      eventFiles: previous.spaceId === spaceId ? previous.eventFiles : {},
      workReady: false,
      page: previous.spaceId === spaceId ? previous.page : null,
      loadingOlder: false,
    });
    this.#retryContact = () => {
      if (this.#snapshot.contact.status === "offline") watch(first ?? throughMessageId, false);
    };
    // Tet reads back to a given message, which can be far for a page saved before this launch.
    const { page: shown } = this.#snapshot.contact;
    watch(
      throughMessageId ?? (shown === this.#savedPage ? undefined : shown?.messages[0]?.id),
      false,
    );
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
    if (generation === this.#generation && contact !== null) this.#publishContact([contact]);
    return result;
  }

  respondTet(params: TetRespondParams, spaceId = "personal", signal?: AbortSignal) {
    return this.call<{ readonly answered: true }>("respondTet", spaceId, { ...params }, signal);
  }

  readNotification(id: string) {
    return this.call<boolean>("readNotification", "personal", { id }, undefined, false);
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
    if (this.#sending.has(key)) return;
    this.#sending.add(key);
    try {
      await this.#writeMatter(key, targetThreadId, matter, action, newId);
    } finally {
      this.#sending.delete(key);
      for (const listener of this.#draftListeners) listener();
    }
  }

  async #writeMatter(
    key: string,
    targetThreadId: string,
    matter: TetMatter,
    action: MatterAction,
    newId: () => string,
  ) {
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
        ("decision" in payload || "dismiss" in payload) &&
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
          ("dismiss" in payload
            ? card.request?.id !== pending.requestId
            : card.state !== "approval" || (card.request && card.request.id !== pending.requestId))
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

  /** `moveThread` takes the `preview` the person agreed to. */
  async previewMove({ environmentId, threadId }: TetThreadRef, from: string, to: string) {
    const ref = { source: "seszat", environmentId, threadId };
    const lost = this.#watchPlace({ environmentId, threadId });
    try {
      return await this.call<TetMovePlan>("previewMove", from, { ref, to });
    } catch (error) {
      if (isThreadElsewhere(error)) lost();
      throw error;
    }
  }

  async moveThread(
    { environmentId, threadId }: TetThreadRef,
    from: string,
    to: string,
    preview: string,
  ): Promise<TetMoveResult> {
    const ref = { source: "seszat", environmentId, threadId };
    const generation = this.#generation;
    const home = this.#home();
    const lost = this.#watchPlace({ environmentId, threadId });
    let result: TetMoveResult | true;
    try {
      result = await this.call<TetMoveResult | true>("move", from, { ref, to, preview });
    } catch (error) {
      if (isThreadElsewhere(error) || isTetOutage(error)) lost();
      throw error;
    }
    // Confirmed, so its rules hold now and not only from the next catalog on.
    if (generation === this.#generation && home === this.#home()) this.#place(ref, to);
    // Lists name a thread's Space by the catalog, so it must follow at once.
    await this.refreshCatalog().catch(lost);
    return result === true ? {} : result;
  }

  async createProject(spaceId: string, name: string, description?: string): Promise<TetSpace> {
    const created = await this.call<TetSpace>("createProject", spaceId, {
      name,
      parentId: spaceId,
      ...(description ? { description } : {}),
    });
    await this.refreshCatalog().catch(() => undefined);
    return created;
  }

  async setThreadProject(
    { environmentId, threadId }: TetThreadRef,
    spaceId: string,
    projectId: string | null,
  ): Promise<{ readonly spaceId: string; readonly projectId: string | null }> {
    const ref = { source: "seszat", environmentId, threadId };
    const result = await this.call<{ readonly spaceId: string; readonly projectId: string | null }>(
      "setThreadProject",
      spaceId,
      { ref, projectId },
    );
    await this.refreshCatalog().catch(() => undefined);
    return result;
  }

  async previewProjectMove(id: string, parentId: string): Promise<TetProjectMovePlan> {
    return await this.call<TetProjectMovePlan>("previewProjectMove", "personal", { id, parentId });
  }

  async moveProject(id: string, fromSpaceId: string, parentId: string, preview: string) {
    const updated = await this.call<TetSpace>("editSpace", fromSpaceId, { id, parentId, preview });
    await this.refreshCatalog().catch(() => undefined);
    return updated;
  }

  /**
   * For a call that can leave a thread's place in doubt. What it returns keeps the thread out of the
   * Space it left and reads where it is now. The home asked may be gone by then, and stays strict.
   */
  #watchPlace(ref: TetThreadRef) {
    const generation = this.#generation;
    const home = this.#home();
    return () => {
      if (home && home !== this.#home()) this.#rememberClosed(home, [ref]);
      if (generation !== this.#generation) return this.#saveThreads();
      this.#place(ref, null);
      void this.refreshCatalog().catch(() => undefined);
    };
  }

  resolveTaskProposal(spaceId: string, id: string, action: "keep" | "close") {
    return this.call<true>("resolveTaskProposal", spaceId, { id, action });
  }

  async caretaker(
    spaceId: string,
    set?: CaretakerChange & { readonly language?: "pl" | "en" },
    signal?: AbortSignal,
  ): Promise<CaretakerState> {
    const raw = await this.call<unknown>("caretaker", spaceId, set ? { ...set } : {}, signal);
    return decodeCaretaker(raw);
  }

  /** Where Nostreka may act on pull requests for the person. */
  async delivery(spaceId: string, change: DeliveryChange = {}, signal?: AbortSignal) {
    return decodeDelivery(await this.call<unknown>("delivery", spaceId, { ...change }, signal));
  }

  /** What a computer says about its repositories, or about one of them. */
  deliveryRepositories(spaceId: string, environmentId: string, signal?: AbortSignal) {
    return this.call<{ readonly repositories: readonly string[] }>(
      "delivery",
      spaceId,
      { look: { environmentId } },
      signal,
    );
  }
  async deliveryTarget(
    spaceId: string,
    environmentId: string,
    repository: string,
    signal?: AbortSignal,
  ): Promise<DeliveryTarget> {
    const target = await this.call<DeliveryTarget>(
      "delivery",
      spaceId,
      { look: { environmentId, repository } },
      signal,
    );
    return target.actions ? { ...target, actions: knownDeliveryActions(target.actions) } : target;
  }

  /** Earlier runs of a grant's repository, to pick what a finished release looks like. */
  deliveryExamples(spaceId: string, grantId: string, signal?: AbortSignal) {
    return this.call<DeliveryExamples>("delivery", spaceId, { examples: grantId }, signal);
  }

  /** What Tet gathered for a project, as it is now or after the person's `action` on it. */
  async collection(
    id: string,
    change: { readonly action?: CollectionAction; readonly keys?: ReadonlyArray<string> } = {},
    signal?: AbortSignal,
  ) {
    return decodeCollection(
      await this.call<unknown>("collection", "personal", { id, ...change }, signal),
    );
  }

  /** The person's answer to an integration that asked before acting. */
  async resolveIntegrationAction(params: {
    readonly id: string;
    readonly approve: boolean;
    readonly choice?: string | boolean;
    readonly always?: string;
  }) {
    const { id } = params;
    // The same request can be on screen twice, in the list and in Tet. One answer counts.
    if (this.#answering.has(id)) return;
    this.#answering.add(id);
    const generation = this.#generation;
    try {
      const action = await this.call<TetIntegrationAction>("resolveIntegrationAction", "personal", {
        ...params,
      });
      const { catalog } = this.#snapshot;
      if (generation !== this.#generation || !catalog) return;
      const integrationActions = catalog.integrationActions?.map((item) =>
        item.id === action.id ? action : item,
      );
      // This list no longer matches its digest.
      const { integrationActions: _, ...marks } = catalog.marks ?? {};
      this.#update({ catalog: { ...catalog, integrationActions, marks } });
    } finally {
      this.#answering.delete(id);
    }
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
    if (grant !== "none") this.#endAccess(false);
    if (grant === "none" && !this.#accessEnded && session.phase === "connected") {
      this.#endAccess(true);
      this.#stopFollow?.();
      this.#clearDrafts();
      this.#forgetPage();
      this.#update({ contact: IDLE_CONTACT, catalog: null });
    }
    const threadSpaces = this.#listSpaces();
    if (grant !== previous || threadSpaces !== this.#snapshot.threadSpaces)
      this.#update({ grant, threadSpaces });
    if (grant === "online" && previous !== "online") {
      if (!this.#background) this.#syncCatalog();
      this.#retryContact?.();
      this.#refreshWork?.();
    }
    if (grant !== "online") {
      if (this.#snapshot.contact.workReady)
        this.#updateContact({ ...this.#snapshot.contact, workReady: false });
      this.#catalogRun?.abort();
      this.#catalogRun = null;
    }
  }

  // While the grant is online: read the catalog again whenever the home reports a change.
  #syncCatalog(): void {
    this.#catalogRun?.abort();
    const run = new AbortController();
    this.#catalogRun = run;
    void (async () => {
      let after: string | undefined;
      for (let attempt = 0; !run.signal.aborted; attempt++) {
        try {
          // Take the revision first, so a change during the read is read again.
          const { revision } = await this.#request(
            "changes",
            "personal",
            { after },
            run.signal,
            false,
          ).catch((error) => {
            // A home older than the feed refuses the method; a removed grant refuses the read too.
            if (
              after === undefined &&
              isTetCallError(error) &&
              [400, 403, 404].includes(error.status ?? 0)
            )
              return { revision: undefined };
            throw error;
          });
          this.#deliverWaiting();
          if (revision === undefined || revision !== after) {
            await this.refreshCatalog(run.signal);
            this.#refreshWork?.();
          }
          // A home without a change feed is read once.
          if (revision === undefined) return;
          after = revision;
          attempt = -1;
        } catch (error) {
          if (run.signal.aborted) return;
          if (!this.#snapshot.placementReady) this.#update({ placementReady: true });
          if (isAccessDenied(error)) return;
          const delay = Math.min(CATALOG_RETRY_MAX_MS, CATALOG_RETRY_BASE_MS * 2 ** attempt);
          await this.#wait(delay, run.signal).catch(() => undefined);
        }
      }
    })().finally(() => {
      if (this.#catalogRun === run) this.#catalogRun = null;
    });
  }

  async #loadPage() {
    const generation = this.#generation;
    const saved = storedPage(await this.#pageStorage.load().catch(() => null));
    const { contact } = this.#snapshot;
    if (!saved || generation !== this.#generation || this.#accessEnded) return;
    if (contact.page || contact.status === "denied") return;
    this.#savedPage = saved.page;
    this.#updateContact({ ...contact, spaceId: "personal", ...saved });
  }

  // A running reply changes the page many times a second.
  #savePageSoon() {
    this.#pageTimer ??= setTimeout(() => this.#savePage(), PAGE_SAVE_DELAY_MS);
  }

  #savePage() {
    if (this.#pageTimer) clearTimeout(this.#pageTimer);
    this.#pageTimer = null;
    const { page, matters, eventFiles } = this.#snapshot.contact;
    if (!page) return;
    const messages = page.messages.slice(-SAVED_MESSAGES);
    const hasOlder = page.hasOlder || messages.length < page.messages.length;
    void this.#pageStorage
      .save({ version: 1, page: { ...page, messages, hasOlder }, matters, eventFiles })
      .catch(() => undefined);
  }

  #forgetPage() {
    if (this.#pageTimer) clearTimeout(this.#pageTimer);
    this.#pageTimer = null;
    this.#savedPage = null;
    void this.#pageStorage.delete().catch(() => undefined);
  }

  async #loadContactThreads(): Promise<void> {
    const generation = this.#generation;
    const saved = await this.#storage.load().catch(() => null);
    for (const [at, threads] of Object.entries(storedClosedThreads(saved)))
      if (!this.#placesHome || (at !== UNKNOWN_HOME && at !== this.#placesHome))
        this.#rememberClosed(at, threads);
    const { ended } = (saved ?? {}) as { readonly ended?: unknown };
    if (ended === true && !this.#home()) this.#accessEnded = true;
    this.#threadsRead = true;
    const stored = generation === this.#generation ? storedThreads(saved) : null;
    if (stored && !this.#placesKnown) {
      const { contactThreads, placementReady, threadSpaces, ...places } = stored;
      if (placementReady && !this.#accessEnded) this.#threadSpaces = threadSpaces;
      this.#places = places;
      this.#placesKnown = placementReady;
      const live = this.#contactKnown;
      this.#contactKnown = true;
      this.#publishThreads({ placementReady, ...(live ? {} : { contactThreads }) });
    } else this.#update({ contactThreadsReady: true });
    if (this.#threadsUnsaved) this.#saveThreads();
  }

  #publishContact(contactThreads: ReadonlyArray<TetThreadRef>) {
    this.#contactKnown = true;
    this.#publishThreads({ contactThreads });
  }

  #endAccess(ended: boolean) {
    if (ended === this.#accessEnded) return;
    this.#accessEnded = ended;
    if (ended) this.#threadSpaces = null;
    this.#saveThreads();
  }

  #listSpaces() {
    return this.#threadSpaces?.home === this.#home() ? this.#threadSpaces : null;
  }

  /** Brings the lists that screens read, and the saved copy, up to the places known now. */
  #publishThreads({
    contactThreads,
    ...patch
  }: Partial<Pick<NostrekaTetSnapshot, "catalog" | "placementReady" | "contactThreads">> = {}) {
    const current = this.#snapshot;
    const newer = this.#newerPlaces;
    const lost = newer.flatMap(({ ref, spaceId }) => (spaceId === null ? [ref] : []));
    const assignments = newer.flatMap(({ ref, spaceId }) =>
      spaceId === null ? [] : [{ ref, spaceId }],
    );
    const placed = threadPlacement({
      spaces: (patch.catalog ?? current.catalog)?.spaces ?? [],
      assignments,
    });
    const settled = (ref: TetThreadRef) => !newer.some((place) => isSameThread(place.ref, ref));
    const directory = this.#listSpaces();
    if (directory && newer.length) {
      this.#threadSpaces = {
        ...directory,
        assignments: [...directory.assignments.filter(({ ref }) => settled(ref)), ...assignments],
      };
    }
    const next = {
      contactThreads: contactThreads ?? current.contactThreads,
      helperThreads: this.#places.helperThreads,
      caretakerThreads: this.#places.caretakerThreads,
      privateThreads: [
        ...this.#places.privateThreads.filter(settled),
        ...placed.privateThreads,
        ...lost,
      ],
      isolatedThreads: [
        ...this.#places.isolatedThreads.filter(settled),
        ...placed.isolatedThreads,
        ...lost,
      ],
    };
    const lists = Object.keys(next) as ReadonlyArray<keyof typeof next>;
    // A list that stayed the same keeps its identity, so nothing that reads it renders again.
    const changed = Object.fromEntries(
      lists.flatMap((key) => (sameThreads(next[key], current[key]) ? [] : [[key, next[key]]])),
    );
    const contactThreadsReady = this.#threadsRead;
    if (
      this.#listSpaces() !== current.threadSpaces ||
      Object.keys({ ...patch, ...changed }).length ||
      current.contactThreadsReady !== contactThreadsReady
    )
      this.#update({ ...patch, ...changed, threadSpaces: this.#listSpaces(), contactThreadsReady });
    const home = this.#home();
    if (home && this.#homeHasSpoken())
      this.#closedThreads = { ...this.#closedThreads, [home]: next.isolatedThreads };
    else if (home) this.#rememberClosed(home, [...placed.isolatedThreads, ...lost]);
    this.#saveThreads();
  }

  /** Adds to what a home last said, which stands until its next catalog. */
  #rememberClosed(home: string, threads: ReadonlyArray<IsolatedThread>) {
    const before = this.#closedThreads[home] ?? [];
    const added = threads.filter((ref) => !before.some((at) => isSameIsolated(at, ref)));
    if (added.length)
      this.#closedThreads = { ...this.#closedThreads, [home]: [...before, ...added] };
  }

  #savedThreads = "";
  #saveThreads() {
    // What the saved copy says must not be lost to one written before it was read.
    this.#threadsUnsaved = !this.#threadsRead;
    if (this.#threadsUnsaved) return;
    const { contactThreads, helperThreads, caretakerThreads, privateThreads, isolatedThreads } =
      this.#snapshot;
    const closed = Object.entries(this.#closedThreads).filter(([, threads]) => threads.length);
    const copy = {
      version: 1,
      ...(this.#contactKnown ? { threads: contactThreads } : {}),
      ...(this.#placesKnown
        ? {
            ...(this.#threadSpaces ? { threadSpaces: this.#threadSpaces } : {}),
            helpers: helperThreads,
            ...(caretakerThreads.length ? { caretaker: caretakerThreads } : {}),
            private: privateThreads,
            isolated: isolatedThreads,
          }
        : {}),
      ...(closed.length ? { closed: Object.fromEntries(closed) } : {}),
      ...(this.#accessEnded ? { ended: true } : {}),
    };
    const text = JSON.stringify(copy);
    if (text === this.#savedThreads) return;
    this.#savedThreads = text;
    void this.#storage.save(copy).catch(() => {
      this.#savedThreads = "";
    });
  }

  #reset(): void {
    this.#generation++;
    this.#clearDrafts();
    this.#forgetPage();
    this.#places = NO_PLACES;
    this.#newerPlaces = [];
    this.#placesKnown = false;
    this.#placesHome = undefined;
    this.#threadSpaces = null;
    this.#contactKnown = false;
    this.#accessEnded = true;
    this.#catalogRun?.abort();
    this.#catalogRun = null;
    this.#stopFollow?.();
    const empty: NostrekaTetSnapshot = {
      ...this.#snapshot,
      grant: "none",
      catalog: null,
      threadSpaces: null,
      contactThreads: [],
      helperThreads: [],
      caretakerThreads: [],
      privateThreads: [],
      isolatedThreads: [],
      contactThreadsReady: this.#threadsRead,
      contact: IDLE_CONTACT,
    };
    // The session says so again on every change, and nothing needs to render for that.
    if (JSON.stringify(empty) !== JSON.stringify(this.#snapshot)) this.#update(empty);
    this.#saveThreads();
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
