import * as Notifications from "expo-notifications";

import { whenRootNavigationReady } from "../../lib/rootNavigation";
import { consumeAndroidLaunchIntent } from "../../native/androidLaunchIntent";
import { setAndroidThreadOnScreen } from "./androidNotifications";
import { foregroundNotificationBehavior } from "./foregroundNotificationBehavior";
import { routeAgentNotificationResponseOnce, threadDeepLinkOnScreen } from "./notificationPayload";
import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";

let deepLinkOnScreen: string | null = null;

/** Called with the workspace pathname on every root navigation state change. */
export function setAgentNotificationPathname(pathname: string): void {
  deepLinkOnScreen = pathname === "/tet" ? pathname : threadDeepLinkOnScreen(pathname);
  setAndroidThreadOnScreen(deepLinkOnScreen);
}

/**
 * App-lifetime notification routing: foreground presentation suppresses the
 * thread already on screen, and taps (including the cold-start tap) open the
 * notification's deep link through `navigate`.
 */
export function installAgentNotificationNavigation(
  navigate: (href: string) => void,
  encrypted?: {
    foreground: (
      notification: Notifications.Notification,
      path: string | null,
    ) => Promise<Notifications.NotificationBehavior>;
    open: (
      notification: Notifications.Notification,
      navigate: (href: string) => void,
      signal: AbortSignal,
      /** The conversation on screen, as a deep link. */
      onScreen: () => string | null,
    ) => Promise<void>;
  },
): () => void {
  let tap: AbortController | undefined;
  let disposed = false;
  const handledResponseIds = new Set<string>();
  Notifications.setNotificationHandler({
    handleNotification: (notification) =>
      encrypted
        ? encrypted.foreground(notification, deepLinkOnScreen)
        : Promise.resolve(foregroundNotificationBehavior(notification, deepLinkOnScreen)),
  });

  const handleResponse = (response: Notifications.NotificationResponse): void => {
    if (encrypted) {
      const { identifier } = response.notification.request;
      if (handledResponseIds.has(identifier)) return;
      handledResponseIds.add(identifier);
      tap?.abort();
      const controller = new AbortController();
      tap = controller;
      whenRootNavigationReady(() => {
        if (controller.signal.aborted) return;
        const timer = setTimeout(() => controller.abort(), 20_000);
        void encrypted
          .open(response.notification, navigate, controller.signal, () => deepLinkOnScreen)
          .finally(() => clearTimeout(timer));
      });
      return;
    }
    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate });
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
  void consumeLastAgentNotificationResponse({
    getLastResponse: () => Notifications.getLastNotificationResponseAsync(),
    clearLastResponse: async () => {
      await Notifications.clearLastNotificationResponseAsync();
      if (disposed) return;
      // Wait for root navigation readiness so Android's ReactContext has an attached currentActivity.
      whenRootNavigationReady(() => {
        if (disposed) return;
        void consumeAndroidLaunchIntent("notification").catch((error: unknown) => {
          console.warn("[notifications] failed to consume launch notification intent", error);
        });
      });
    },
    handleResponse,
  });

  return () => {
    disposed = true;
    tap?.abort();
    subscription.remove();
    Notifications.setNotificationHandler(null);
  };
}
