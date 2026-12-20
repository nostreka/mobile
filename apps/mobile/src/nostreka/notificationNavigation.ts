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
  threadFamilies,
} from "../state/threads";
import { nostrekaConnectSession as session } from "./connectSession";
import { notificationTarget, type NotificationTarget } from "./notifications";
import { nostrekaTetClient as tet, type TetContactPage, type TetMatter } from "./tetClient";

async function resume(signal: AbortSignal) {
  await session.initialize();
  signal.throwIfAborted();
  await session.handleAppForeground();
  if (session.getSnapshot().phase === "connecting") {
    await new Promise<void>((resolve) => {
      const done = () => {
        unsubscribe();
        signal.removeEventListener("abort", done);
        resolve();
      };
      const unsubscribe = session.subscribe((snapshot) => {
        if (snapshot.phase !== "connecting") done();
      });
      signal.addEventListener("abort", done, { once: true });
      if (signal.aborted) done();
    });
  }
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

async function currentTetRequest(target: NotificationTarget, signal: AbortSignal) {
  const page = await tet.call<TetContactPage>("contact", "personal", {}, signal);
  if (
    page.archived ||
    page.ref?.environmentId !== target.environmentId ||
    page.ref.threadId !== target.threadId
  )
    return false;
  if (!target.requestId || page.requests.some((request) => request.id === target.requestId))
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
  return matters.some((matter) => matter.request?.id === target.requestId);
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

  async open(notification: Notification, navigate: (href: string) => void, signal: AbortSignal) {
    try {
      if (!(await resume(signal))) return;
      const target = await notificationTarget(notification);
      if (!target || signal.aborted) return;
      if (target.kind.startsWith("tet-")) {
        const grant = session.getSnapshot().tetGrant;
        if (
          grant?.online &&
          (await currentTetRequest(target, signal)) &&
          !signal.aborted &&
          session.getSnapshot().tetGrant?.online &&
          session.getSnapshot().tetGrant?.routeId === grant.routeId
        ) {
          appAtomRegistry.set(notificationRequestAtom, target);
          navigate("/tet");
        }
        return;
      }
      const path = encodeThreadDeepLink(target);
      if (!path) return;
      const environmentId = EnvironmentId.make(target.environmentId);
      const threadId = ThreadId.make(target.threadId);
      const route = () =>
        session
          .getSnapshot()
          .authorizedHosts.find((host) => host.online && host.environmentId === environmentId);
      const host = route();
      if (!host) return;
      const query = orchestrationEnvironment.threadFamily({ environmentId, input: { threadId } });
      appAtomRegistry.refresh(query);
      const family = await Effect.runPromise(
        AtomRegistry.getResult(appAtomRegistry, query, { suspendOnWaiting: true }),
        { signal },
      );
      const thread = family.threads.find((item) => item.id === threadId);
      if (signal.aborted || route()?.routeId !== host.routeId) return;
      if (
        !thread ||
        thread.archivedAt ||
        thread.deletedAt ||
        (target.requestId &&
          thread.pendingRuntimeRequest?.id !== target.requestId &&
          !(await hasPendingRequest(environmentId, threadId, target.requestId, signal)))
      ) {
        threadFamilies.refresh(appAtomRegistry, environmentId, threadId);
        return;
      }
      if (signal.aborted || route()?.routeId !== host.routeId) return;
      appAtomRegistry.set(notificationRequestAtom, target);
      navigate(path);
    } catch {
      // A stale or inaccessible reference leaves the current screen in place.
    } finally {
      showLatestThreadRows();
    }
  },
};
