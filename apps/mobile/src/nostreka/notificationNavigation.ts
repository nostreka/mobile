import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AtomRegistry } from "effect/reactivity";
import type { Notification } from "expo-notifications";
import { SHOW, SUPPRESS } from "../features/agent-awareness/foregroundNotificationBehavior";
import { encodeThreadDeepLink } from "../features/agent-awareness/notificationPayload";
import { rootNavigationRef } from "../lib/rootNavigation";
import { appAtomRegistry } from "../state/atom-registry";
import { orchestrationEnvironment } from "../state/orchestration";
import {
  environmentThreads,
  startOpeningEnvironmentThread,
  notificationRequestAtom,
  showLatestThreadRows,
} from "../state/threads";
import { nostrekaConnectSession as session, type ConnectSessionPhase } from "./connectSession";
import { notificationTarget, type NotificationTarget } from "./notifications";
import { type Asked, askedInThread, askedOnCard, instructionOf, isOver } from "./remotePages.mjs";
import { followPage, pagesState } from "./remotePagesStore";
import { nostrekaTetClient as tet, type TetContactPage, type TetMatter } from "./tetClient";

function sessionLeaves(phase: ConnectSessionPhase, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      unsubscribe();
      signal.removeEventListener("abort", done);
      resolve();
    };
    const unsubscribe = session.subscribe((snapshot) => {
      if (snapshot.phase !== phase) done();
    });
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted || session.getSnapshot().phase !== phase) done();
  });
}

async function resume(signal: AbortSignal) {
  await session.initialize();
  signal.throwIfAborted();
  // A connection that is coming back keeps saying offline until it is there.
  if (await session.handleAppForeground()) await sessionLeaves("offline", signal);
  await sessionLeaves("connecting", signal);
  return !signal.aborted && session.getSnapshot().phase === "connected";
}

/** What the request of a tapped notification is by now: settled, waiting, or waiting on a page. */
type Waiting =
  | boolean
  | { readonly environmentId: string; readonly threadId: string; readonly asked: Asked };

async function pendingRequest(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: string,
  signal: AbortSignal,
): Promise<Waiting> {
  // The shell only exposes one pending request, with approvals taking priority.
  startOpeningEnvironmentThread(environmentId, threadId);
  const snapshot = await Effect.runPromise(
    AtomRegistry.toStreamResult(
      appAtomRegistry,
      environmentThreads.stateAtom(environmentId, threadId),
    ).pipe(
      Stream.filter(
        (state) =>
          state.status === "live" || state.status === "deleted" || Option.isSome(state.error),
      ),
      Stream.runHead,
    ),
    { signal },
  );
  if (
    Option.isNone(snapshot) ||
    snapshot.value.status !== "live" ||
    Option.isNone(snapshot.value.data)
  )
    return false;
  const projection = snapshot.value.data.value;
  const question = derivePendingThreadRequests(projection).userInputs.find(
    (request) => request.requestId === requestId,
  );
  if (question) {
    const { page, createdAt, questions } = question;
    if (!page) return true;
    const asked = askedInThread(requestId, createdAt, page, instructionOf(questions));
    return { environmentId, threadId, asked };
  }
  return projection.runtimeRequests.some(
    (request) => request.id === requestId && request.status === "pending",
  );
}

async function waitsInTet(
  target: NotificationTarget,
  requestId: string,
  signal: AbortSignal,
): Promise<Waiting> {
  const page = await tet.call<TetContactPage>("contact", "personal", {}, signal);
  const asked = page.requests.find((request) => request.id === requestId);
  if (asked) {
    const { environmentId, threadId } = target;
    const card = { ...asked, requestId: asked.id };
    const own = asked.page && askedOnCard(card, asked.page, instructionOf(asked.questions));
    return own ? { environmentId, threadId, asked: own } : true;
  }
  const { integrationActions } = await tet.refreshCatalog(signal);
  if (integrationActions?.some(({ id, status }) => id === requestId && status === "pending"))
    return true;
  const { matters } = await tet.call<{ matters: readonly TetMatter[] }>(
    "contactWork",
    "personal",
    {
      targetThreadId: target.threadId,
      eventIds: page.messages.flatMap((message) => (message.eventId ? [message.eventId] : [])),
    },
    signal,
  );
  const matter = matters.find(({ request }) => request?.id === requestId);
  if (!matter) return false;
  const { thread, request } = matter;
  if (!thread || request?.kind !== "question" || !request.page) return true;
  const { environmentId, threadId } = thread;
  const helper = askedOnCard(request, request.page, instructionOf(request.questions));
  return helper ? { environmentId, threadId, asked: helper } : true;
}

async function waitsInThread(
  target: NotificationTarget,
  requestId: string,
  signal: AbortSignal,
): Promise<Waiting> {
  const environmentId = EnvironmentId.make(target.environmentId);
  const threadId = ThreadId.make(target.threadId);
  const query = orchestrationEnvironment.threadFamily({ environmentId, input: { threadId } });
  appAtomRegistry.refresh(query);
  const family = await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, query, { suspendOnWaiting: true }),
    { signal },
  );
  const pending = family.threads.find((item) => item.id === threadId)?.pendingRuntimeRequest;
  if (!pending) return false;
  // Only the thread itself knows whether a question is about a page.
  if (pending.id === requestId && pending.kind !== "user_input") return true;
  return pendingRequest(environmentId, threadId, requestId, signal);
}

/** A cold start knows the saved computers once the profile is read, before Connect answers. */
function profileRead(signal: AbortSignal) {
  void session.initialize().catch(() => {});
  return sessionLeaves("idle", signal);
}

export const encryptedNavigation = {
  async foreground(notification: Notification, path: string | null) {
    if (!path) return SHOW;
    const target = await notificationTarget(notification);
    if (!target) return SHOW;
    if (target.kind.startsWith("tet-"))
      return path === "/tet" && tet.isTetContactThread(target.environmentId, target.threadId)
        ? SUPPRESS
        : SHOW;
    return path === encodeThreadDeepLink(target) ? SUPPRESS : SHOW;
  },

  /**
   * Opens the conversation at once. Its screen checks access and says when a computer cannot be
   * reached. Whether the request still waits is known only after the connection returns. One that
   * needs the person on a page then leads on to it, unless they have left the conversation.
   */
  async open(
    notification: Notification,
    navigate: (href: string) => void,
    signal: AbortSignal,
    onScreen: () => string | null,
  ) {
    try {
      const target = await notificationTarget(notification);
      if (!target) return;
      const inTet = target.kind.startsWith("tet-");
      const path = inTet ? "/tet" : encodeThreadDeepLink(target);
      if (!path) return;
      await profileRead(signal);
      if (signal.aborted) return;
      appAtomRegistry.set(notificationRequestAtom, target);
      navigate(path);
      const { requestId } = target;
      if (!requestId || !(await resume(signal))) return;
      const waits = await (inTet ? waitsInTet : waitsInThread)(target, requestId, signal);
      if (signal.aborted || appAtomRegistry.get(notificationRequestAtom) !== target) return;
      if (!waits) appAtomRegistry.set(notificationRequestAtom, { ...target, settled: true });
      else if (waits !== true && onScreen() === path && !isOver(pagesState(), waits.asked))
        rootNavigationRef.navigate(
          "ThreadBrowserPreview",
          followPage(EnvironmentId.make(waits.environmentId), waits.threadId, waits.asked),
        );
    } catch {
      // Without an answer nothing is claimed about the request. The screen shows the connection.
    } finally {
      showLatestThreadRows();
    }
  },
};
