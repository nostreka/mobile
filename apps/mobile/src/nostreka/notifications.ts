import { requireOptionalNativeModule } from "expo";
import { fetch as expoFetch } from "expo/fetch";
import { applicationId } from "expo-application";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { AsyncResult } from "effect/reactivity";
import { Platform } from "react-native";
import { subscribeAppActive } from "../lib/appState";
import { appAtomRegistry } from "../state/atom-registry";
import { mobilePreferencesAtom } from "../state/preferences";
import { nostrekaConnectSession } from "./connectSession";
import { nostrekaHostRouter } from "./hostRouter";
import { PushRegistration } from "./pushRegistration";
import { createSandboxJsonStore } from "./sandboxStore";

export interface NotificationTarget {
  readonly environmentId: string;
  readonly threadId: string;
  readonly requestId?: string;
  readonly kind: string;
}

const native = requireOptionalNativeModule<{
  notificationPublicKey(): Promise<string>;
  removeNotificationKey(): Promise<void>;
  notificationTarget(
    payload: Record<string, unknown>,
    identifier: string,
  ): Promise<NotificationTarget>;
}>("NostrekaCrypto");
const environment = Constants.expoConfig?.extra?.notificationEnvironment;

export async function notificationTarget(notification: Notifications.Notification) {
  const { trigger, identifier } = notification.request;
  const payload =
    trigger && "type" in trigger && trigger.type === "push" ? trigger.payload : undefined;
  if (!native || !payload?.box) return null;
  return native.notificationTarget(payload, identifier).catch(() => null);
}

export const push =
  Platform.OS === "ios" &&
  native &&
  applicationId &&
  (environment === "production" || environment === "development")
    ? new PushRegistration({
        environment,
        bundleId: applicationId,
        fetch: expoFetch,
        keyOwner: createSandboxJsonStore("nostreka-notification-key-owner.v1.json"),
        publicKey: () => native.notificationPublicKey(),
        removeKey: () => native.removeNotificationKey(),
        publish: (key) => nostrekaHostRouter.setNotificationKey(key),
        async readToken() {
          let permission = await Notifications.getPermissionsAsync();
          if (!permission.granted && permission.canAskAgain)
            permission = await Notifications.requestPermissionsAsync({
              ios: { allowAlert: true, allowSound: true },
            });
          if (!permission.granted) return null;
          const token = await Notifications.getDevicePushTokenAsync();
          return token.type === "ios" && typeof token.data === "string" ? token.data : null;
        },
      })
    : null;

export function installPushNotifications() {
  if (!push) return () => {};
  const dispose = appAtomRegistry.subscribe(
    mobilePreferencesAtom,
    (result) => {
      if (AsyncResult.isSuccess(result))
        push.setFinished(result.value.notificationsOnlyWhenNeeded !== true);
    },
    { immediate: true },
  );
  const subscription = Notifications.addPushTokenListener((token) => {
    if (token.type === "ios" && typeof token.data === "string") void push.refresh(token.data);
  });
  const unsubscribe = subscribeAppActive(() => void push.refresh());
  nostrekaConnectSession.installPush(push);
  return () => {
    dispose();
    subscription.remove();
    unsubscribe();
  };
}
