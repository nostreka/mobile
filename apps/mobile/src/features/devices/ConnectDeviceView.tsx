import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import {
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Image, TextInput, View, type GestureResponderEvent } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ControlPill } from "../../components/ui/ControlPill";
import * as Dialog from "../../components/ui/Dialog";
import {
  CONNECT_DEVICE_IDLE,
  openConnectDevice,
  type DeviceTouch,
} from "../../nostreka/connectDevice";
import { nostrekaHostRouter } from "../../nostreka/hostRouter";
import { RelayLimitNotice, useRelayLimit } from "../../nostreka/RelayLimit";
import type { DeviceStreamRef } from "./DeviceStreamWebView";
import type { ThreadDevicePreview } from "./threadDevicePreviews";

interface ConnectDeviceProps {
  readonly baseUrl: string;
  readonly preview: ThreadDevicePreview;
  readonly streamRef: RefObject<DeviceStreamRef | null>;
  readonly onInputConnected: (connected: boolean) => void;
}

/** A device on a computer reached through Connect: a screenshot at a time instead of live video. */
export function ConnectDeviceView({
  environmentId,
  ...props
}: ConnectDeviceProps & { readonly environmentId: EnvironmentId }) {
  const relayLimit = useRelayLimit(environmentId);
  return relayLimit ? <RelayLimitNotice {...relayLimit} /> : <OpenConnectDevice {...props} />;
}

function OpenConnectDevice({ baseUrl, preview, streamRef, onInputConnected }: ConnectDeviceProps) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { hostId, deviceId, platform } = preview.session;
  const protocol = preview.serveSimOnly ? "ios" : platform;
  const device = useRef<ReturnType<typeof openConnectDevice> | null>(null);
  const [state, setState] = useState(CONNECT_DEVICE_IDLE);
  const [area, setArea] = useState<{ width: number; height: number } | null>(null);
  const [text, setText] = useState("");
  const reportInput = useEffectEvent((connected: boolean) => onInputConnected(connected));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the device's stream and screenshots live exactly as long as this view
  useLayoutEffect(() => {
    let connected = false;
    const opened = openConnectDevice(
      nostrekaHostRouter,
      baseUrl,
      { hostId, deviceId, platform: protocol },
      (next) => {
        setState(next);
        if (connected === (next.input === true)) return;
        connected = next.input === true;
        reportInput(connected);
      },
    );
    device.current = opened;
    return () => {
      device.current = null;
      opened.close();
      reportInput(false);
    };
  }, [baseUrl, hostId, deviceId, protocol]);
  useImperativeHandle(streamRef, () => ({
    home: () => device.current?.button("home"),
    back: () => device.current?.button("back"),
    appSwitcher: () => device.current?.button("recents"),
    rotate: () => undefined,
  }));

  const { image, capturing, failed, input } = state;
  const scale =
    image && area ? Math.min(area.width / image.width, area.height / image.height) : null;
  const size =
    image && scale !== null ? { width: image.width * scale, height: image.height * scale } : null;
  const touch = (action: DeviceTouch, { nativeEvent }: GestureResponderEvent) => {
    if (!size) return;
    const within = (value: number) => Math.min(Math.max(value, 0), 1);
    device.current?.touch(
      action,
      within(nativeEvent.locationX / size.width),
      within(nativeEvent.locationY / size.height),
    );
  };
  const refresh = () => device.current?.refresh();
  const submit = () => {
    if (!text) return;
    if (device.current?.text(text) === false) {
      Dialog.alert(
        m(msg("Could not type this text")),
        m(msg("The simulator accepts only characters from a US keyboard.")),
      );
      return;
    }
    setText("");
  };

  return (
    <View className="flex-1">
      <View
        className="flex-1 items-center justify-center"
        onLayout={({ nativeEvent: { layout } }) =>
          setArea({ width: layout.width, height: layout.height })
        }
      >
        {image && size ? (
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={
              platform === "ios" ? gt`iOS Simulator screen` : gt`Android Emulator screen`
            }
            style={size}
            onStartShouldSetResponder={() => input === true}
            onResponderTerminationRequest={() => false}
            onResponderGrant={(event) => touch("down", event)}
            onResponderMove={(event) => touch("move", event)}
            onResponderRelease={(event) => touch("up", event)}
            onResponderTerminate={(event) => touch("up", event)}
          >
            <Image
              source={{ uri: image.uri }}
              style={size}
              // The responder above needs touch positions relative to itself, not to the image.
              pointerEvents="none"
              fadeDuration={0}
            />
          </View>
        ) : failed ? (
          <View className="items-center gap-4 px-6">
            <AppText className="text-center text-sm text-foreground-muted">
              {gt`The device screen is unavailable.`}
            </AppText>
            <Button label={gt`Retry`} tone="secondary" loading={capturing} onPress={refresh} />
          </View>
        ) : (
          <View className="items-center gap-4">
            <AppActivityIndicator colorClassName="accent-icon" />
            <AppText className="text-sm text-foreground-muted">
              {gt`Connecting to device...`}
            </AppText>
          </View>
        )}
      </View>
      {image ? (
        <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }}>
          <View
            className="gap-1 bg-sheet px-3 pt-2"
            style={{ paddingBottom: Math.max(insets.bottom, 12) }}
          >
            {failed ? (
              <AppText
                accessibilityLiveRegion="polite"
                className="px-1 text-xs text-foreground-muted"
              >
                {gt`Could not refresh the screen. This is the last screenshot.`}
              </AppText>
            ) : null}
            {input === false ? (
              <AppText className="px-1 text-xs text-foreground-muted">
                {gt`View only. This computer does not accept taps or text for this device.`}
              </AppText>
            ) : null}
            <View className="flex-row items-center gap-2">
              {input === true ? (
                <TextInput
                  accessibilityLabel={gt`Text for the device`}
                  autoCapitalize="none"
                  autoCorrect={false}
                  className="min-h-[44px] flex-1 rounded-full border border-input-border bg-input px-4 py-2 text-foreground android:min-h-[48px]"
                  placeholder={gt`Type into the selected field`}
                  placeholderTextColorClassName="accent-placeholder"
                  selectionColorClassName="accent-focus/32"
                  returnKeyType="send"
                  submitBehavior="submit"
                  maxLength={4000}
                  value={text}
                  onChangeText={setText}
                  onSubmitEditing={submit}
                />
              ) : (
                <View className="flex-1" />
              )}
              {input === true ? (
                <ControlPill
                  icon="arrow.up"
                  accessibilityLabel={gt`Type text on the device`}
                  disabled={!text}
                  onPress={submit}
                />
              ) : null}
              {capturing ? (
                <View
                  accessible
                  accessibilityLabel={gt`Refreshing the screen`}
                  className="h-[44px] w-[44px] items-center justify-center android:h-[48px] android:w-[48px]"
                >
                  <AppActivityIndicator colorClassName="accent-icon" />
                </View>
              ) : (
                <ControlPill
                  icon="arrow.clockwise"
                  accessibilityLabel={gt`Refresh the screen`}
                  onPress={refresh}
                />
              )}
            </View>
          </View>
        </KeyboardStickyView>
      ) : null}
    </View>
  );
}
