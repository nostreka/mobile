import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AtomRegistry } from "effect/reactivity";
import type { Notification } from "expo-notifications";
import { SHOW, SUPPRESS } from "../features/agent-awareness/foregroundNotificationBehavior";
import { encodeThreadDeepLink } from "../features/agent-awareness/notificationPayload";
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
  await session.handleAppForeground();
  await sessionLeaves("connecting", signal);
  return !signal.aborted && session.getSnapshot().phase === "connected";
}

async function hasPendingRequest(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  requestId: string,
  signal: AbortSignal,
) {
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
  return (
    Option.isSome(snapshot) &&
    snapshot.value.status === "live" &&
    Option.isSome(snapshot.value.data) &&
    snapshot.value.data.value.runtimeRequests.some(
      (request) => request.id === requestId && request.status === "pending",
    )
  );
}

async function waitsInTet(target: NotificationTarget, requestId: string, signal: AbortSignal) {
  const page = await tet.call<TetContactPage>("contact", "personal", {}, signal);
  if (page.requests.some((request) => request.id === requestId)) return true;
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
  return matters.some((matter) => matter.request?.id === requestId);
}

async function waitsInThread(target: NotificationTarget, requestId: string, signal: AbortSignal) {
  const environmentId = EnvironmentId.make(target.environmentId);
  const threadId = ThreadId.make(target.threadId);
  const query = orchestrationEnvironment.threadFamily({ environmentId, input: { threadId } });
  appAtomRegistry.refresh(query);
  const family = await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, query, { suspendOnWaiting: true }),
    { signal },
  );
  const pending = family.threads.find((item) => item.id === threadId)?.pendingRuntimeRequest;
  return (
    !!pending &&
    (pending.id === requestId ||
      (await hasPendingRequest(environmentId, threadId, requestId, signal)))
  );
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
   * reached. Whether the request still waits is known only after the connection returns.
   */
  async open(notification: Notification, navigate: (href: string) => void, signal: AbortSignal) {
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
      if (!waits && !signal.aborted && appAtomRegistry.get(notificationRequestAtom) === target)
        appAtomRegistry.set(notificationRequestAtom, { ...target, settled: true });
    } catch {
      // Without an answer nothing is claimed about the request. The screen shows the connection.
    } finally {
      showLatestThreadRows();
    }
  },
};
