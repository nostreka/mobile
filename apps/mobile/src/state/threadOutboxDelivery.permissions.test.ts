import {
  AuthOrchestrationOperateScope,
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import { AsyncResult, type Atom } from "effect/reactivity";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { threadOutboxRetryDelayMs, type QueuedThreadMessage } from "./thread-outbox-model";

const state = vi.hoisted(() => ({
  draftText: "Keep this draft separate",
  cleanups: [] as Array<() => void>,
  delivery: null as {
    readonly drain: () => void;
    readonly dispose: () => void;
  } | null,
  start: vi.fn(),
  metadata: vi.fn(),
  runtime: vi.fn(),
  interaction: vi.fn(),
  prepare: vi.fn(),
  checkout: vi.fn(),
  removeStoredMessage: vi.fn(async () => {}),
  /** What a computer says of threads by ID, archived ones too. */
  knownThreads: {} as Record<string, object>,
  onWrite: undefined as (() => void) | undefined,
  pendingTaskConfirm: vi.fn<(request: { onConfirm: () => void }) => void>(),
  // Delivery runs commands as Effects; tests steer them with the settled results the mocks return.
  command: (Effect: typeof import("effect/Effect"), settle: (input: unknown) => unknown) => ({
    label: "command",
    run: (_registry: unknown, input: unknown) =>
      Effect.promise(
        async () =>
          (await settle(input)) as
            | import("effect/reactivity").AsyncResult.Success<unknown>
            | import("effect/reactivity").AsyncResult.Failure<unknown, Error>,
      ).pipe(
        Effect.flatMap((result) =>
          result._tag === "Failure" ? Effect.failCause(result.cause) : Effect.succeed(result.value),
        ),
      ),
  }),
  modelUnavailable: vi.fn(() => false),
  familyMount: vi.fn(() => () => {}),
  threadShells: null as unknown as Atom.Writable<ReadonlyArray<unknown>>,
  manager: null as unknown as ReturnType<
    typeof import("./thread-outbox-manager").createThreadOutboxManager
  >,
  thread: {
    environmentId: "secondary",
    id: "thread",
    lineage: { rootThreadId: "thread" },
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    session: null,
  },
  config: {
    shellThreadFamilies: false,
    providers: [{ instanceId: "codex", driver: "codex", models: [] }],
    environment: { capabilities: {} as { fileAttachments?: { maxUploadBytes: number } } },
  },
}));
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../components/ui/Dialog", () => ({ alert: vi.fn(), confirm: state.pendingTaskConfirm }));
vi.mock("./shell", () => ({ environmentShell: {} }));
vi.mock("./session", async () => {
  const { Atom } = await import("effect/reactivity");
  const { appAtomRegistry } = await import("./atom-registry");
  // A session's state is reduced to whether it grants the operate scope.
  const sessionStateAtom = Atom.family((_id: string) => Atom.make(false).pipe(Atom.keepAlive));
  const sessionHasScope = (granted: boolean, scope: string) =>
    granted && scope === AuthOrchestrationOperateScope;
  return {
    environmentSession: { sessionStateAtom },
    sessionHasScope,
    readEnvironmentScope: (environmentId: string, scope: string) =>
      sessionHasScope(appAtomRegistry.get(sessionStateAtom(environmentId)), scope),
  };
});
vi.mock("./projects", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentProjects: { projectsAtom: Atom.make([]) } };
});
vi.mock("./workspace", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    workspaceConnections: {
      environmentsAtom: Atom.make([{ environmentId: "secondary", connectionState: "connected" }]),
    },
  };
});
vi.mock("./server", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    serverEnvironment: { configValueAtom: Atom.family((_id: string) => Atom.make(state.config)) },
    environmentServerConfigsAtom: Atom.make(new Map([["secondary", state.config]])),
  };
});
vi.mock("./threads", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const Effect = await import("effect/Effect");
  state.threadShells = Atom.make<ReadonlyArray<unknown>>([state.thread]).pipe(Atom.keepAlive);
  return {
    threadEnvironment: {
      startTurn: state.command(Effect, state.start),
      updateMetadata: state.command(Effect, state.metadata),
      setRuntimeMode: state.command(Effect, state.runtime),
      setInteractionMode: state.command(Effect, state.interaction),
    },
    environmentThreadShells: {
      threadShellsAtom: state.threadShells,
      threadShellAtom: (ref: { readonly threadId: string }) =>
        Atom.make(
          (get) =>
            get(state.threadShells).find(
              (shell) => (shell as { readonly id: string }).id === ref.threadId,
            ) ?? null,
        ),
    },
    threadFamilies: {
      mount: state.familyMount,
      familyAtom: () => Atom.make(AsyncResult.success({})),
      refresh: vi.fn(),
    },
    environmentThreadDetails: { stateAtom: () => Atom.make(null) },
  };
});
vi.mock("./git", async () => ({
  gitEnvironment: {
    preparePullRequestThread: state.command(await import("effect/Effect"), state.checkout),
  },
}));
vi.mock("./orchestration", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    orchestrationEnvironment: {
      threadLinkMetadata: () => Atom.make(() => AsyncResult.success(state.knownThreads)),
    },
  };
});
vi.mock("../lib/modelOptions", () => ({
  isModelSelectionUnavailable: state.modelUnavailable,
  describeUnavailableModelSelection: () => ({
    title: "Model unavailable",
    detail: "Choose another model.",
  }),
}));
vi.mock("../lib/uuid", () => ({ uuidv4: () => "uuid" }));
vi.mock("../lib/attachmentUpload", () => ({ prepareTurnAttachments: state.prepare }));
vi.mock("./composer-attachment-uploads", () => ({ uploadComposerAttachmentShared: vi.fn() }));
vi.mock("./thread-outbox", async () => {
  const { createThreadOutboxManager } = await import("./thread-outbox-manager");
  const { appAtomRegistry } = await import("./atom-registry");
  state.manager = createThreadOutboxManager({
    registry: appAtomRegistry,
    storage: {
      load: async () => ({ messages: [], errors: [] }),
      write: async () => state.onWrite?.(),
      remove: state.removeStoredMessage,
    },
  });
  return {
    threadOutboxManager: state.manager,
    threadOutboxRevision: (id: MessageId) => state.manager.revisionOf(id),
    confirmThreadOutboxMessageQueued: (message: QueuedThreadMessage) =>
      state.manager.confirmQueued(message),
    updateThreadOutboxMessage: (message: QueuedThreadMessage, revision?: number) =>
      state.manager.update(message, revision),
  };
});
vi.mock("./use-thread-outbox", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await importOriginal<typeof import("./use-thread-outbox")>()),
    threadOutboxShellStatusesAtom: Atom.make(new Map([["secondary", "live"]])),
  };
});
vi.mock("./use-composer-drafts", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerDraftsAtom: Atom.make({}),
    removeDeliveredCloudQueuedMessage: async () => {},
    appendComposerDraftAttachments: vi.fn(),
    clearComposerDraft: vi.fn(),
    clearComposerDraftContent: vi.fn(),
    flushComposerDrafts: vi.fn(async () => {}),
    getComposerDraftSnapshot: vi.fn(() => ({ text: state.draftText, attachments: [] })),
    mergeComposerDraftContent: vi.fn(async (_key: string, input: { text: string }) => {
      state.draftText += `\n${input.text}`;
    }),
    replaceComposerDraftAttachments: vi.fn(),
    scheduleUnusedComposerAttachmentCleanup: vi.fn(),
    setFreshSessionPending: vi.fn(),
    undoComposerDraftMerge: vi.fn(),
    updateComposerDraftSettings: vi.fn(),
    waitForComposerDraftsLoaded: async () => {},
  };
});

import { usePendingTaskListActions } from "../features/home/usePendingTaskListActions";
import { appAtomRegistry } from "./atom-registry";
import { buildPendingNewTasks } from "./pending-new-tasks-model";
import { pendingThreadCreationOutcomesAtom } from "./pending-thread-creation";
import { environmentSession } from "./session";
import { dispatchingQueuedMessageIdsAtom, editingQueuedMessageIdsAtom } from "./use-thread-outbox";

const sendingMessageIds = () => Object.keys(appAtomRegistry.get(dispatchingQueuedMessageIdsAtom));
import { createThreadOutboxDelivery } from "./threadOutboxDelivery";
import { workspaceConnections } from "./workspace";
import { retryTurn } from "@t3tools/client-runtime/state/own-messages";
import { resumeThread } from "@t3tools/client-runtime/state/resume-thread";
import { nostrekaTetClient, type TetSpace } from "../nostreka/tetClient";
import { bySpaceRules, findPlace, forkPlace, handoffOf } from "../nostreka/threadPlace";
import { mergeComposerDraftContent, updateComposerDraftSettings } from "./use-composer-drafts";

const message = (overrides: Partial<QueuedThreadMessage> = {}): QueuedThreadMessage => ({
  environmentId: EnvironmentId.make("secondary"),
  threadId: ThreadId.make("thread"),
  commandId: CommandId.make("command"),
  messageId: MessageId.make("message"),
  text: "Keep this queued",
  attachments: [],
  createdAt: "2026-09-05T00:00:00.000Z",
  ...overrides,
});
const remaining = () =>
  Object.values(appAtomRegistry.get(state.manager.queuedMessagesByThreadKeyAtom)).flat();
const environments = workspaceConnections.environmentsAtom as unknown as Atom.Writable<
  ReadonlyArray<{ environmentId: string; connectionState: string }>
>;

/** Opens a queued task's Delete confirmation from the pending task list and returns its Delete action. */
function openDeleteConfirmation(queued: QueuedThreadMessage): () => void {
  const [task] = buildPendingNewTasks({
    queuedMessages: [queued],
    drafts: {},
    sendGate: {
      connectedEnvironmentIds: new Set(),
      operableEnvironmentIds: new Set(),
      shellStatuses: new Map(),
      retryingMessageIds: {},
      heldMessageIds: {},
    },
  });
  if (!task) throw new Error("Missing pending task");
  function PendingTaskActions() {
    usePendingTaskListActions(() => {}).confirmDeletePendingTask(task!);
    return null;
  }
  renderToStaticMarkup(createElement(PendingTaskActions));
  const confirmDeletion = state.pendingTaskConfirm.mock.lastCall?.[0].onConfirm;
  if (!confirmDeletion) throw new Error("Missing confirmation action");
  return confirmDeletion;
}

function setOperateGrant(environmentId: string, granted: boolean): void {
  // The mocked session atom holds the grant itself (see the ./session mock).
  const sessionAtom = environmentSession.sessionStateAtom(EnvironmentId.make(environmentId));
  appAtomRegistry.set(sessionAtom as unknown as Atom.Writable<boolean>, granted);
}

function runDrain() {
  const settled = Promise.withResolvers<void>();
  const release = appAtomRegistry.subscribe(dispatchingQueuedMessageIdsAtom, (ids) => {
    if (Object.keys(ids).length === 0) settled.resolve();
  });
  startDelivery();
  return settled.promise.finally(release);
}

/** Starts the service once per test; later calls run another drain pass. */
function startDelivery(): void {
  if (state.delivery !== null) {
    state.delivery.drain();
    return;
  }
  const delivery = createThreadOutboxDelivery();
  state.delivery = delivery;
  state.cleanups.push(() => {
    delivery.dispose();
    state.delivery = null;
  });
}

beforeEach(() => {
  setOperateGrant("primary", true);
  setOperateGrant("secondary", false);
  state.draftText = "Keep this draft separate";
  state.config.shellThreadFamilies = false;
  state.config.environment.capabilities = {};
  state.knownThreads = {};
  state.onWrite = undefined;
  vi.mocked(updateComposerDraftSettings).mockClear();
  state.modelUnavailable.mockReset().mockReturnValue(false);
  state.familyMount.mockReset().mockReturnValue(() => {});
  appAtomRegistry.set(state.threadShells, [state.thread]);
  appAtomRegistry.set(state.manager.queuedMessagesByThreadKeyAtom, {});
  appAtomRegistry.set(dispatchingQueuedMessageIdsAtom, {});
  appAtomRegistry.set(editingQueuedMessageIdsAtom, {});
  appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {});
  for (const command of [
    state.start,
    state.metadata,
    state.runtime,
    state.interaction,
    state.checkout,
  ]) {
    command.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  }
  state.start.mockResolvedValue(AsyncResult.success({}));
  state.prepare.mockReset().mockImplementation(({ attachments }) =>
    Effect.succeed({
      status: "ready",
      attachments: [],
      draftAttachments: attachments,
      pendingAttachmentIds: [],
    }),
  );
});

describe("queued PR checkout", () => {
  const queuedPullRequest = () =>
    message({
      threadId: ThreadId.make("new-pr-thread"),
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      creation: {
        projectId: ProjectId.make("project"),
        projectCwd: "/repo",
        workspaceMode: "worktree",
        branch: "fork/feature",
        worktreePath: null,
        pullRequestReference: "https://github.com/acme/repo/pull/123",
      },
    });
  const preparedCheckout = {
    branch: "pr-123",
    worktreePath: "/repo/.t3/worktrees/pr-123",
    isOnPullRequestHead: true,
  };

  it("waits for the provider's PR checkout and launches in that worktree", async () => {
    setOperateGrant("secondary", true);
    await state.manager.enqueue(queuedPullRequest());
    const started = Promise.withResolvers<void>();
    const checkout =
      Promise.withResolvers<AsyncResult.AsyncResult<typeof preparedCheckout, Error>>();
    state.checkout.mockImplementationOnce(() => {
      started.resolve();
      return checkout.promise;
    });
    const drained = runDrain();
    await started.promise;
    expect(state.start).not.toHaveBeenCalled();
    expect(state.checkout).toHaveBeenCalledWith({
      environmentId: "secondary",
      input: { cwd: "/repo", reference: "https://github.com/acme/repo/pull/123", mode: "worktree" },
    });
    checkout.resolve(AsyncResult.success(preparedCheckout));
    await drained;
    expect(state.start).toHaveBeenCalledOnce();
    const bootstrap = state.start.mock.calls[0]?.[0].input.bootstrap;
    expect(bootstrap.createThread).toMatchObject({
      branch: "pr-123",
      worktreePath: preparedCheckout.worktreePath,
    });
    expect(bootstrap.prepareWorktree).toBeUndefined();
    expect(remaining()).toEqual([]);
  });

  it("keeps the PR source queued on a transport failure without starting the agent", async () => {
    setOperateGrant("secondary", true);
    const queued = queuedPullRequest();
    await state.manager.enqueue(queued);
    state.checkout.mockResolvedValueOnce(
      AsyncResult.failure(Cause.fail(new Error("Socket is not connected"))),
    );
    await runDrain();
    expect(state.start).not.toHaveBeenCalled();
    expect(remaining()).toEqual([queued]);
  });

  it("does not deliver a pending PR task deleted while checkout is running", async () => {
    const queued = queuedPullRequest();
    const connected = [{ environmentId: "secondary", connectionState: "connected" }];
    appAtomRegistry.set(environments, [
      { environmentId: "secondary", connectionState: "disconnected" },
    ]);
    state.cleanups.push(() => appAtomRegistry.set(environments, connected));
    setOperateGrant("secondary", true);
    await state.manager.enqueue(queued);
    const checkoutStarted = Promise.withResolvers<void>();
    const checkout =
      Promise.withResolvers<AsyncResult.AsyncResult<typeof preparedCheckout, Error>>();
    state.checkout.mockImplementationOnce(() => {
      checkoutStarted.resolve();
      return checkout.promise;
    });
    const removalStarted = Promise.withResolvers<void>();
    const removal = Promise.withResolvers<void>();
    state.removeStoredMessage.mockImplementationOnce(() => {
      removalStarted.resolve();
      return removal.promise;
    });
    const drained = runDrain();
    appAtomRegistry.set(environments, connected);
    await checkoutStarted.promise;
    openDeleteConfirmation(queued)();
    const removed = Promise.withResolvers<void>();
    const unsubscribe = appAtomRegistry.subscribe(editingQueuedMessageIdsAtom, (ids) => {
      if (!ids[queued.messageId]) removed.resolve();
    });
    await removalStarted.promise;
    checkout.resolve(AsyncResult.success(preparedCheckout));
    await drained;
    removal.resolve();
    await removed.promise.finally(unsubscribe);

    expect(remaining()).toEqual([]);
    const outcomes = appAtomRegistry.get(pendingThreadCreationOutcomesAtom);
    expect(
      Object.values(outcomes).find(({ message }) => message.messageId === queued.messageId)?.kind,
    ).toBeUndefined();
  });
});
afterEach(() => {
  state.cleanups.splice(0).forEach((cleanup) => cleanup());
});

describe("turns that leave outside the queue", () => {
  const secondary = EnvironmentId.make("secondary");
  type Rules = ReturnType<typeof nostrekaTetClient.messageRules>;
  function rulesOf(rules: Record<string, Rules>) {
    const asked = vi
      .spyOn(nostrekaTetClient, "messageRules")
      .mockImplementation(({ threadId }) => rules[threadId] ?? "open");
    state.cleanups.push(() => asked.mockRestore());
    return rules;
  }
  const command = () => vi.fn(async (_request: unknown) => AsyncResult.success(undefined));
  const thread = {
    environmentId: secondary,
    id: ThreadId.make("thread"),
    runtimeMode: "approval-required",
    interactionMode: "default",
  } as const;
  const closed = { context: { records: [], excludePersonalGuidance: true } };

  it("tries again by the rules after the permissions are saved", async () => {
    const rules = rulesOf({ thread: "open" });
    const startTurn = command();
    await retryTurn({
      environmentId: secondary,
      thread,
      target: { attempt: "attempt", message: { text: "Again", attachments: [] } } as never,
      context: undefined,
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "full-access",
      createdAt: "2026-09-05T00:00:00.000Z",
      setRuntimeMode: async () => {
        rules.thread = "closed";
        return AsyncResult.success(undefined);
      },
      startTurn: bySpaceRules(startTurn),
    });
    expect(startTurn.mock.lastCall?.[0]).toMatchObject({ input: { message: closed } });
  });

  it("resumes neither a run nor a held queue of a thread that takes no messages", async () => {
    rulesOf({ thread: "refused" });
    for (const resumableRunId of [RunId.make("run"), null]) {
      const startTurn = command();
      const resumeQueue = command();
      const result = await resumeThread({
        thread,
        resumableRunId,
        queueHeld: true,
        runtimeMode: "approval-required",
        interactionMode: "default",
        modelSelection: null,
        messageId: MessageId.make("resumed"),
        createdAt: "2026-09-05T00:00:00.000Z",
        setRuntimeMode: command(),
        setInteractionMode: command(),
        startTurn: bySpaceRules(startTurn),
        resumeQueue: bySpaceRules(resumeQueue),
      });
      expect(startTurn).not.toHaveBeenCalled();
      expect(resumeQueue).not.toHaveBeenCalled();
      expect(AsyncResult.isFailure(result) && Cause.squash(result.cause)).toMatchObject({
        message: expect.stringContaining("no longer has access to Tet"),
      });
    }
  });

  it("starts a thread over by the rules of the new one", async () => {
    const rules = rulesOf({ fresh: "closed" });
    const startTurn = command();
    const start = () =>
      bySpaceRules(startTurn)({
        environmentId: secondary,
        input: { threadId: ThreadId.make("fresh"), message: {} },
      });
    await start();
    expect(startTurn.mock.lastCall?.[0]).toMatchObject({ input: { message: closed } });
    rules.fresh = "refused";
    await start();
    expect(startTurn).toHaveBeenCalledOnce();
  });

  it("keeps a side thread and a subagent with their thread, outside Personal", () => {
    const spaces: Record<string, string> = { closed: "closed-space", open: "open-space" };
    // The home places only the threads that others follow, so it has the rest in Personal.
    const asked = vi
      .spyOn(nostrekaTetClient, "spaceToMoveWith")
      .mockImplementation(({ threadId }) => spaces[threadId] ?? "personal");
    state.cleanups.push(() => asked.mockRestore());
    const child = (id: string, parentThreadId: string, over: object) => ({
      ...state.thread,
      id,
      lineage: { rootThreadId: parentThreadId, parentThreadId, ...over },
    });
    const side = { relationshipToParent: "fork", sideChat: true };
    appAtomRegistry.set(state.threadShells, [
      state.thread,
      { ...state.thread, id: "closed" },
      child("side-closed", "closed", side),
      child("subagent-closed", "closed", { relationshipToParent: "subagent" }),
      child("side-open", "open", side),
      child("side-personal", "thread", side),
    ]);
    const move = (id: string) =>
      handoffOf({ environmentId: secondary, threadId: ThreadId.make(id) }, true);
    for (const id of ["side-closed", "subagent-closed", "side-open"])
      expect([id, move(id).block]).toEqual([id, "follows-thread"]);
    expect(move("side-personal")).toEqual({ spaceId: "personal", block: null });
    expect(move("closed")).toEqual({ spaceId: "closed-space", block: null });
  });

  it("knows a subagent's place only when the way to its thread is known", () => {
    const at = (id: string, parentThreadId: string | null, over: object = {}) =>
      ({
        ...state.thread,
        environmentId: secondary,
        id: ThreadId.make(id),
        lineage: {
          rootThreadId: "root",
          parentThreadId,
          relationshipToParent: parentThreadId && "subagent",
        },
        ...over,
      }) as unknown as Parameters<typeof findPlace>[0];
    const place = (thread: ReturnType<typeof at>, ...listed: ReturnType<typeof at>[]) => {
      const found = findPlace(
        thread,
        (ref) => listed.find(({ id }) => id === ref.threadId) ?? null,
      );
      return [found.place.threadId, found.known];
    };
    const [root, child, nested] = [at("root", null), at("child", "root"), at("nested", "child")];
    expect(place(nested, root, child)).toEqual(["root", true]);
    expect(place(child)).toEqual(["root", false]);
    expect(place(nested, root)).toEqual(["child", false]);
    const elsewhere = { environmentId: "primary", threadId: "asker" };
    expect(place(at("handed", null, { delegatedFrom: elsewhere }))).toEqual(["asker", false]);
  });

  it("puts a fork where the thread on screen is, not where an inherited reply came from", () => {
    const place = forkPlace({
      environmentId: secondary,
      threadId: ThreadId.make("private-fork"),
      projectedItem: { sourceThreadId: ThreadId.make("personal-origin") },
    });
    expect(place).toEqual({ environmentId: "secondary", threadId: "private-fork" });
  });
});

describe("queued task operation access", () => {
  it("parks a connected read-only target, then delivers its unchanged queue after a grant", async () => {
    const queued = message();
    await state.manager.enqueue(queued);
    startDelivery();
    expect(state.start).not.toHaveBeenCalled();
    expect(state.prepare).not.toHaveBeenCalled();
    expect(remaining()).toEqual([queued]);
    setOperateGrant("secondary", true);
    await runDrain();
    expect(state.start).toHaveBeenCalledOnce();
    expect(remaining()).toEqual([]);
  });

  it("leaves the person's own rules out of a thread moved to an archived Space while queued", async () => {
    await state.manager.enqueue(message());
    startDelivery();
    const isolated = vi.spyOn(nostrekaTetClient, "getSnapshot").mockReturnValue({
      ...nostrekaTetClient.getSnapshot(),
      contactThreadsReady: true,
      isolatedThreads: [{ environmentId: "secondary", threadId: "thread" }],
    });
    state.cleanups.push(() => isolated.mockRestore());
    setOperateGrant("secondary", true);
    await runDrain();
    expect(state.start.mock.lastCall?.[0]).toMatchObject({
      input: { message: { context: { records: [], excludePersonalGuidance: true } } },
    });
  });

  it("follows a fork's own Space, not the one of the thread it came from", async () => {
    const ref = (threadId: string) => ({ environmentId: "secondary", threadId });
    const closed = vi.spyOn(nostrekaTetClient, "getSnapshot");
    state.cleanups.push(() => closed.mockRestore());
    const snapshot = { ...nostrekaTetClient.getSnapshot(), contactThreadsReady: true };
    const fork = { rootThreadId: "source", parentThreadId: "source", relationshipToParent: "fork" };
    setOperateGrant("secondary", true);
    for (const [lineage, isolated, excluded] of [
      [fork, "thread", true],
      [fork, "source", false],
      [{ ...fork, sideChat: true }, "source", true],
    ] as const) {
      appAtomRegistry.set(state.threadShells, [{ ...state.thread, lineage }]);
      closed.mockReturnValue({ ...snapshot, isolatedThreads: [ref(isolated)] });
      await state.manager.enqueue(message());
      await runDrain();
      const sent = state.start.mock.lastCall?.[0].input.message.context;
      expect(sent?.excludePersonalGuidance === true).toBe(excluded);
    }
  });

  it("hands back a message to a closed Space once access to Tet has ended", async () => {
    const refuses = vi.spyOn(nostrekaTetClient, "messageRules").mockReturnValue("refused");
    state.cleanups.push(() => refuses.mockRestore());
    setOperateGrant("secondary", true);
    await state.manager.enqueue(message({ compactBeforeSend: true }));
    await runDrain();
    expect(refuses).toHaveBeenCalledWith({ environmentId: "secondary", threadId: "thread" });
    expect(state.start).not.toHaveBeenCalled();
    expect(state.draftText).toContain("Keep this queued");
    expect(remaining()).toEqual([]);
  });

  it("does not send when access to Tet ends while the message is marked as sent", async () => {
    const rules = vi.spyOn(nostrekaTetClient, "messageRules").mockReturnValue("closed");
    state.cleanups.push(() => rules.mockRestore());
    setOperateGrant("secondary", true);
    await state.manager.enqueue(message());
    state.onWrite = () => rules.mockReturnValue("refused");
    await runDrain();
    expect(state.start).not.toHaveBeenCalled();
    expect(state.draftText).toContain("Keep this queued");
    // It never left, so nothing may say that a copy of it could still arrive.
    expect(updateComposerDraftSettings).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ unconfirmedMessageId: expect.anything() }),
    );
    expect(remaining()).toEqual([]);
  });

  it("starts one delivery when mounting a thread family changes the rows mid-pass", async () => {
    setOperateGrant("secondary", true);
    state.config.shellThreadFamilies = true;
    const subAgentThread = { ...state.thread, id: "sub-agent" };
    // A cached family merges its rows into the shell list as soon as it is mounted.
    state.familyMount.mockImplementationOnce(() => {
      appAtomRegistry.set(state.threadShells, [state.thread, subAgentThread]);
      return () => {};
    });
    const queued = message({ threadId: ThreadId.make("sub-agent") });
    startDelivery();
    appAtomRegistry.set(editingQueuedMessageIdsAtom, { [queued.messageId]: true });
    await state.manager.enqueue(queued);
    const delivered = Promise.withResolvers<void>();
    const release = appAtomRegistry.subscribe(dispatchingQueuedMessageIdsAtom, (ids) => {
      if (Object.keys(ids).length === 0) delivered.resolve();
    });
    // Ending the edit wakes the thread through a registry notification, the path on which the
    // mount's synchronous row change wakes it again while it is deciding.
    appAtomRegistry.set(editingQueuedMessageIdsAtom, {});
    await delivered.promise.finally(release);
    expect(state.familyMount).toHaveBeenCalledOnce();
    // One fiber took the message: a second would have prepared it again.
    expect(state.prepare).toHaveBeenCalledOnce();
    expect(state.start).toHaveBeenCalledOnce();
    expect(remaining()).toEqual([]);
  });
});

describe("queued task launches", () => {
  const queuedTask = (creation: Partial<NonNullable<QueuedThreadMessage["creation"]>> = {}) =>
    message({
      threadId: ThreadId.make("new-thread"),
      text: "My dictated idea",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      creation: {
        projectId: ProjectId.make("project"),
        projectCwd: "/repo",
        workspaceMode: "local",
        branch: null,
        worktreePath: null,
        ...creation,
      },
    });

  it("deletes an unsent task when the host reconnects while confirmation is open", async () => {
    const queued = queuedTask();
    const environment = {
      environmentId: queued.environmentId,
      connectionState: "connected",
    } as const;
    appAtomRegistry.set(environments, [{ ...environment, connectionState: "reconnecting" }]);
    state.cleanups.push(() => appAtomRegistry.set(environments, [environment]));
    setOperateGrant("secondary", true);
    await state.manager.enqueue(queued);
    const confirm = openDeleteConfirmation(queued);

    // A second queued message lets us wait for the real delivery drain even if the task is held.
    await state.manager.enqueue(
      message({
        messageId: MessageId.make("control"),
        commandId: CommandId.make("control"),
      }),
    );
    startDelivery();
    const drained = runDrain();
    appAtomRegistry.set(environments, [environment]);
    await drained;

    const deleted = Promise.withResolvers<void>();
    const unsubscribe = appAtomRegistry.subscribe(
      state.manager.queuedMessagesByThreadKeyAtom,
      () => {
        if (!remaining().includes(queued)) deleted.resolve();
      },
      { immediate: true },
    );
    confirm();
    await deleted.promise.finally(unsubscribe);

    expect(
      appAtomRegistry.get(pendingThreadCreationOutcomesAtom)["secondary:new-thread"]?.kind,
    ).toBeUndefined();
  });

  /** The server creates the thread, but the launch reply is lost; the thread then shows up. */
  async function loseLaunchReply(queued: QueuedThreadMessage, edit?: string): Promise<void> {
    setOperateGrant("secondary", true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    state.cleanups.push(() => vi.useRealTimers());
    await state.manager.enqueue(queued);
    state.start.mockImplementationOnce(async () => {
      if (edit !== undefined) await state.manager.update({ ...queued, text: edit });
      return AsyncResult.failure(Cause.fail(new Error("Socket is not connected")));
    });
    await runDrain();
    expect(remaining()).toHaveLength(1);
    appAtomRegistry.set(state.threadShells, [state.thread, { ...state.thread, id: "new-thread" }]);
  }

  async function fireRetry(): Promise<void> {
    const settled = Promise.withResolvers<void>();
    const release = appAtomRegistry.subscribe(dispatchingQueuedMessageIdsAtom, (ids) => {
      if (Object.keys(ids).length === 0) settled.resolve();
    });
    vi.advanceTimersByTime(threadOutboxRetryDelayMs(1));
    await settled.promise.finally(release);
  }

  it("resends an unedited launch instead of handing its text back", async () => {
    await loseLaunchReply(queuedTask());
    await fireRetry();

    expect(state.draftText).toBe("Keep this draft separate");
    // The resend reuses the launch's command and message ids, so the server replays it.
    const [first, resent] = state.start.mock.calls.map(([call]) => call.input);
    expect(state.start).toHaveBeenCalledTimes(2);
    expect(resent.commandId).toBe(first.commandId);
    expect(resent.message.messageId).toBe(first.message.messageId);
    expect(remaining()).toEqual([]);
  });

  it("resends an unedited launch after a restart that lost its reply", async () => {
    await loseLaunchReply(queuedTask());
    state.cleanups.splice(0).forEach((cleanup) => cleanup());
    setOperateGrant("secondary", true);
    await runDrain();

    expect(state.draftText).toBe("Keep this draft separate");
    const [first, resent] = state.start.mock.calls.map(([call]) => call.input);
    expect(resent.commandId).toBe(first.commandId);
    expect(remaining()).toEqual([]);
  });

  describe("in a Space other than Personal", () => {
    const secret = { id: "secret", seesOthers: false, visibleToOthers: false } as TetSpace;
    const spaceTask = () => {
      const queued = queuedTask();
      return { ...queued, creation: { ...queued.creation!, spaceId: "secret" } };
    };
    function knowSpaces(spaces: ReadonlyArray<TetSpace> | null) {
      const snapshot = vi.spyOn(nostrekaTetClient, "getSnapshot").mockReturnValue({
        ...nostrekaTetClient.getSnapshot(),
        grant: "online",
        contactThreadsReady: true,
        catalog: spaces && { homeEnvironmentId: "home", available: true, spaces },
      });
      state.cleanups.push(() => snapshot.mockRestore());
    }

    it("hands the text back with its Space when that Space is no longer known", async () => {
      knowSpaces([]);
      setOperateGrant("secondary", true);
      await state.manager.enqueue(spaceTask());
      await runDrain();
      expect(state.start).not.toHaveBeenCalled();
      expect(state.draftText).toContain("My dictated idea");
      // In the same write as the text, so that a restart cannot leave it without its Space.
      expect(mergeComposerDraftContent).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ text: "My dictated idea", spaceId: "secret" }),
      );
      expect(remaining()).toEqual([]);
    });

    it("does not start when access to Tet ends while the launch is marked as sent", async () => {
      // Queued before a message carried its Space, so only its thread tells.
      for (const queued of [spaceTask(), queuedTask()]) {
        const rules = vi.spyOn(nostrekaTetClient, "messageRules").mockReturnValue("closed");
        state.cleanups.push(() => rules.mockRestore());
        setOperateGrant("secondary", true);
        state.onWrite = undefined;
        await state.manager.enqueue(queued);
        state.onWrite = () => rules.mockReturnValue("refused");
        await runDrain();
        expect(state.start).not.toHaveBeenCalled();
        expect(remaining()).toEqual([]);
      }
      expect(updateComposerDraftSettings).not.toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ unconfirmedMessageId: expect.anything() }),
      );
    });

    it("settles a launch without a reply once its Space is gone, by what the computer has", async () => {
      for (const arrived of [true, false]) {
        knowSpaces([]);
        setOperateGrant("secondary", true);
        state.knownThreads = arrived ? { "new-thread": {} } : {};
        await state.manager.enqueue({ ...spaceTask(), unconfirmed: true });
        await runDrain();
        expect(state.start).not.toHaveBeenCalled();
        expect(remaining()).toEqual([]);
        expect(state.draftText.includes("My dictated idea")).toBe(!arrived);
        expect(
          appAtomRegistry.get(pendingThreadCreationOutcomesAtom)["secondary:new-thread"]?.kind,
        ).toBe(arrived ? "delivered" : "failed");
      }
      expect(updateComposerDraftSettings).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ unconfirmedMessageId: "message" }),
      );
    });

    it("waits until Tet says which Spaces there are", async () => {
      knowSpaces(null);
      setOperateGrant("secondary", true);
      await state.manager.enqueue(spaceTask());
      await runDrain();
      expect(state.start).not.toHaveBeenCalled();
      expect(state.draftText).toBe("Keep this draft separate");
      expect(remaining()).toHaveLength(1);
    });

    it.each([
      ["a Space kept apart", secret],
      ["an archived Space", { ...secret, archived: true }],
    ])("takes the person's own rules to %s before the home lists the thread", async (_, space) => {
      knowSpaces([space]);
      setOperateGrant("secondary", true);
      await state.manager.enqueue(spaceTask());
      await runDrain();
      expect(state.start).toHaveBeenCalledOnce();
      const { context } = state.start.mock.lastCall![0].input.message;
      expect(context?.excludePersonalGuidance).toBeUndefined();
    });
  });

  it("hands back a task edited while its launch was in flight", async () => {
    await loseLaunchReply(queuedTask(), "Edited idea");
    await fireRetry();

    expect(state.draftText).toBe("Keep this draft separate\nEdited idea");
    expect(state.start).toHaveBeenCalledOnce();
    expect(remaining()).toEqual([]);
  });

  it.each([
    [
      "the model becomes unavailable",
      () => {
        state.modelUnavailable.mockReturnValue(true);
        return queuedTask();
      },
    ],
    [
      "file attachments are rejected before dispatch",
      () => {
        state.config.environment.capabilities = { fileAttachments: { maxUploadBytes: 10 } };
        return {
          ...queuedTask(),
          attachments: [
            {
              id: "file-1",
              type: "file" as const,
              name: "big.pdf",
              mimeType: "application/pdf",
              sizeBytes: 100,
              fileUri: "file:///documents/big.pdf",
            },
          ],
        };
      },
    ],
  ])("settles an unconfirmed launch by what the computer has when %s", async (_, setupCase) => {
    for (const arrived of [true, false]) {
      state.draftText = "Keep this draft separate";
      state.modelUnavailable.mockReset().mockReturnValue(false);
      state.config.environment.capabilities = {};
      appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {});
      setOperateGrant("secondary", true);
      state.knownThreads = arrived ? { "new-thread": {} } : {};
      await state.manager.enqueue({ ...setupCase(), unconfirmed: true });
      await runDrain();

      expect(state.start).not.toHaveBeenCalled();
      expect(remaining()).toEqual([]);
      expect(state.draftText.includes("My dictated idea")).toBe(!arrived);
      expect(
        appAtomRegistry.get(pendingThreadCreationOutcomesAtom)["secondary:new-thread"]?.kind,
      ).toBe(arrived ? "delivered" : "failed");
    }
  });

  it("does not treat an attachment re-upload on retry as a user edit when the launch already arrived", async () => {
    state.knownThreads = { "new-thread": {} };
    await loseLaunchReply(queuedTask());
    state.prepare.mockImplementationOnce(
      ({
        attachments,
        persistUploadedReferences,
      }: {
        readonly attachments: ReadonlyArray<unknown>;
        readonly persistUploadedReferences: (
          draftAttachments: ReadonlyArray<unknown>,
        ) => Effect.Effect<"persisted" | "abandon">;
      }) =>
        Effect.gen(function* () {
          yield* persistUploadedReferences(attachments);
          state.modelUnavailable.mockReturnValue(true);
          return {
            status: "ready",
            attachments: [],
            draftAttachments: attachments,
            pendingAttachmentIds: [],
          };
        }),
    );
    await fireRetry();

    expect(state.start).toHaveBeenCalledOnce();
    expect(remaining()).toEqual([]);
    expect(state.draftText).toBe("Keep this draft separate");
  });
});

describe("compaction before a queued send", () => {
  const compactTurn = {
    commandId: "command:compact",
    message: {
      messageId: "message:compact",
      role: "user",
      text: "/compact",
      attachments: [],
      idleCompaction: "onReturn",
    },
    dispatchMode: "queue",
  };

  it("queues /compact ahead of the message and resends the same /compact on a retry", async () => {
    setOperateGrant("secondary", true);
    const queued = message({ compactBeforeSend: true, dispatchMode: "queue" });
    await state.manager.enqueue(queued);
    state.start
      .mockResolvedValueOnce(AsyncResult.success({}))
      .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Socket is not connected"))));
    await runDrain();
    // It left, so an edited copy of it could arrive as a second message.
    expect(remaining()).toEqual([{ ...queued, unconfirmed: true }]);

    // A restarted app delivers the persisted message again.
    state.cleanups.splice(0).forEach((cleanup) => cleanup());
    await runDrain();
    expect(state.start.mock.calls.map(([call]) => call.input)).toEqual([
      expect.objectContaining(compactTurn),
      expect.objectContaining({ commandId: "command", dispatchMode: "queue" }),
      expect.objectContaining(compactTurn),
      expect.objectContaining({ commandId: "command", dispatchMode: "queue" }),
    ]);
    expect(remaining()).toEqual([]);
  });
});

describe("queued delivery timing", () => {
  /** Runs `change`, then resolves once the delivery it starts has settled. */
  async function deliveryAfter(change: () => void): Promise<void> {
    const started = Promise.withResolvers<void>();
    const settled = Promise.withResolvers<void>();
    const release = appAtomRegistry.subscribe(dispatchingQueuedMessageIdsAtom, (ids) => {
      if (Object.keys(ids).length > 0) started.resolve();
      else settled.resolve();
    });
    change();
    await started.promise;
    await settled.promise.finally(release);
  }

  it("starts a thread's next message only after its interrupted send has finished", async () => {
    setOperateGrant("secondary", true);
    const firstStarted = Promise.withResolvers<void>();
    const finishFirst = Promise.withResolvers<AsyncResult.AsyncResult<object, never>>();
    state.start.mockImplementationOnce(async () => {
      firstStarted.resolve();
      return finishFirst.promise;
    });
    const first = message();
    await state.manager.enqueue(first);
    startDelivery();
    await firstStarted.promise;
    // The queue empties under the running send, then the thread gets its next message.
    await state.manager.remove(first);
    const allDelivered = Promise.withResolvers<void>();
    const release = appAtomRegistry.subscribe(state.manager.queuedMessagesByThreadKeyAtom, () => {
      if (remaining().length === 0) allDelivered.resolve();
    });
    await state.manager.enqueue(
      message({ messageId: MessageId.make("next"), commandId: CommandId.make("next-command") }),
    );
    // The next message waits; only the interrupted send is still marked as sending.
    expect(sendingMessageIds()).toEqual(["message"]);
    expect(state.start).toHaveBeenCalledOnce();
    finishFirst.resolve(AsyncResult.success({}));
    await allDelivered.promise.finally(release);
    expect(state.start).toHaveBeenCalledTimes(2);
  });

  it("sends another thread's message while one thread's send is still running", async () => {
    setOperateGrant("secondary", true);
    const other = { ...state.thread, id: "other" };
    appAtomRegistry.set(state.threadShells, [state.thread, other]);
    const slowStarted = Promise.withResolvers<void>();
    const finishSlow = Promise.withResolvers<AsyncResult.AsyncResult<object, never>>();
    state.start.mockImplementation(async ({ input }: { input: { threadId: string } }) => {
      if (input.threadId !== "thread") return AsyncResult.success({});
      slowStarted.resolve();
      return finishSlow.promise;
    });
    /** Resolves once only these message ids are still queued. */
    const queuedBecomes = (ids: ReadonlyArray<string>) => {
      const reached = Promise.withResolvers<void>();
      const release = appAtomRegistry.subscribe(state.manager.queuedMessagesByThreadKeyAtom, () => {
        if (
          remaining()
            .map((queued) => queued.messageId)
            .join() === ids.join()
        ) {
          reached.resolve();
        }
      });
      return reached.promise.finally(release);
    };
    await state.manager.enqueue(message());
    startDelivery();
    await slowStarted.promise;
    const otherDelivered = queuedBecomes(["message"]);
    await state.manager.enqueue(
      message({
        threadId: ThreadId.make("other"),
        messageId: MessageId.make("other-message"),
        commandId: CommandId.make("other-command"),
      }),
    );
    await otherDelivered;
    const allDelivered = queuedBecomes([]);
    finishSlow.resolve(AsyncResult.success({}));
    await allDelivered;
    expect(state.start).toHaveBeenCalledTimes(2);
  });

  it("sends at once when its environment reconnects instead of waiting out the backoff", async () => {
    setOperateGrant("secondary", true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    state.cleanups.push(() => vi.useRealTimers());
    const connected = [{ environmentId: "secondary", connectionState: "connected" }];
    state.cleanups.push(() => appAtomRegistry.set(environments, connected));
    await state.manager.enqueue(message());
    state.start.mockResolvedValueOnce(
      AsyncResult.failure(Cause.fail(new Error("Socket is not connected"))),
    );
    await runDrain();
    expect(state.start).toHaveBeenCalledOnce();

    appAtomRegistry.set(environments, [
      { environmentId: "secondary", connectionState: "disconnected" },
    ]);
    await deliveryAfter(() => appAtomRegistry.set(environments, connected));
    expect(state.start).toHaveBeenCalledTimes(2);
    expect(remaining()).toEqual([]);
  });
});
