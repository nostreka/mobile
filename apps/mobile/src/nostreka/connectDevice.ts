// SPDX-License-Identifier: MPL-2.0
// Device input adapted from nostreka/nostreka@be7588b (client/thread-media.mjs).
import { extractPng } from "@t3tools/shared/png";

import type { nostrekaHostRouter } from "./hostRouter";
import type { MediaDevice, MediaStream } from "./mediaChannel";
import { bytesToBase64 } from "./remoteClient";

export interface ConnectDeviceState {
  readonly image: { readonly uri: string; readonly width: number; readonly height: number } | null;
  readonly capturing: boolean;
  readonly failed: boolean;
  /** Whether the host lets this phone tap and type. Null while it has not answered. */
  readonly input: boolean | null;
}

export const CONNECT_DEVICE_IDLE: ConnectDeviceState = {
  image: null,
  capturing: true,
  failed: false,
  input: null,
};

// Long enough for a tap's transition to finish, so one screenshot shows its result.
const SETTLE_MS = 900;
const MOVE_MS = 40;
const ADMISSION_MS = 5_000;
// serve-emu refuses text packets over 300 UTF-8 bytes; a character takes at most 4.
const ANDROID_TEXT_CHARACTERS = 75;

const IOS_TOUCH = 3;
const IOS_BUTTON = 4;
const IOS_KEY = 6;
const IOS_SCREEN = 0x82;
const IOS_ADMITTED = 0x83;
const SHIFT_USAGE = 0xe1;
const KEYS = "abcdefghijklmnopqrstuvwxyz1234567890\n\u001b\b\t -=[]\\\u0000;'`,./";
const SHIFTED =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ!@#$%^&*()\u0000\u0000\u0000\u0000\u0000_+{}|\u0000:"~<>?';
const FIRST_USAGE = 4;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function iosPacket(tag: number, value: object) {
  const body = encoder.encode(JSON.stringify(value));
  const packet = new Uint8Array(1 + body.byteLength);
  packet[0] = tag;
  packet.set(body, 1);
  return packet;
}

/** The simulator takes key presses on a US keyboard, not text. */
function iosKeys(text: string) {
  const presses: Array<{ readonly usage: number; readonly shift: boolean }> = [];
  for (const character of text) {
    const shift = !KEYS.includes(character);
    const index = (shift ? SHIFTED : KEYS).indexOf(character);
    if (index < 0 || character === "\u0000") return null;
    presses.push({ usage: FIRST_USAGE + index, shift });
  }
  return presses;
}

export type DeviceTouch = "down" | "move" | "up";

/**
 * One device on screen. A screenshot is taken when it opens, after input settles and on refresh,
 * never on a timer: each is a full-size PNG that the relay has to carry.
 * `platform` picks the hub and its input format, so an Android device on a Simlock host is "ios".
 */
export function openConnectDevice(
  router: Pick<typeof nostrekaHostRouter, "openMedia" | "deviceScreenshot">,
  baseUrl: string,
  device: MediaDevice,
  onState: (state: ConnectDeviceState) => void,
) {
  const life = new AbortController();
  const ios = device.platform === "ios";
  let state = CONNECT_DEVICE_IDLE;
  let stream: MediaStream | null = null;
  let screen: {
    readonly width: number;
    readonly height: number;
    readonly orientation?: string;
  } | null = null;
  let attempt = 0;
  let capturing = false;
  let stale = false;
  let lastMove = 0;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let admission: ReturnType<typeof setTimeout> | undefined;

  const update = (change: Partial<ConnectDeviceState>) => {
    if (life.signal.aborted) return;
    state = { ...state, ...change };
    onState(state);
  };

  const capture = async () => {
    if (capturing) {
      stale = true;
      return;
    }
    capturing = true;
    update({ capturing: true });
    do {
      stale = false;
      try {
        const bytes = await router.deviceScreenshot(baseUrl, device, life.signal);
        const png = extractPng(bytes);
        if (!png) throw new Error("Incomplete screenshot.");
        const header = new DataView(png.buffer, png.byteOffset);
        update({
          failed: false,
          image: {
            uri: `data:image/png;base64,${bytesToBase64(png)}`,
            width: header.getUint32(16),
            height: header.getUint32(20),
          },
        });
      } catch {
        update({ failed: true });
      }
    } while (stale && !life.signal.aborted);
    capturing = false;
    update({ capturing: false });
  };

  const captureSoon = () => {
    clearTimeout(settle);
    settle = setTimeout(() => void capture(), SETTLE_MS);
  };

  const disconnect = () => {
    attempt++;
    clearTimeout(admission);
    stream?.close();
    stream = null;
  };

  const connect = () => {
    disconnect();
    const own = attempt;
    const inputLost = () => {
      if (own !== attempt) return;
      disconnect();
      update({ input: false });
    };
    let admitted = !ios;
    let unavailable = false;
    update({ input: null });
    stream = router.openMedia(baseUrl, device, {
      open: () => {
        if (own !== attempt) return;
        if (ios) admission = setTimeout(inputLost, ADMISSION_MS);
        else update({ input: true });
      },
      message: (data) => {
        if (own !== attempt || !ios || typeof data === "string") return;
        if (data[0] === IOS_ADMITTED) {
          clearTimeout(admission);
          admitted = true;
        } else if (data[0] === IOS_SCREEN) {
          try {
            const next = JSON.parse(decoder.decode(data.subarray(1)));
            screen = next;
            unavailable = next.inputUnavailable === true;
          } catch {
            return inputLost();
          }
        } else return;
        if (admitted) update({ input: !unavailable });
      },
      close: inputLost,
    });
  };

  const send = (data: string | Uint8Array) => {
    if (state.input !== true || stream === null) return;
    stream.send(data);
    captureSoon();
  };

  connect();
  void capture();

  return {
    refresh() {
      if (state.input === false) connect();
      void capture();
    },
    /** `x` and `y` run from 0 to 1 across the screenshot. */
    touch(action: DeviceTouch, x: number, y: number) {
      if (action === "move") {
        const now = performance.now();
        if (now - lastMove < MOVE_MS) return;
        lastMove = now;
      }
      if (!ios) return send(JSON.stringify({ type: "touch", action, x, y }));
      let [rawX, rawY] = [x, y];
      if (screen && screen.width <= screen.height) {
        if (screen.orientation === "landscape_left") [rawX, rawY] = [y, 1 - x];
        if (screen.orientation === "landscape_right") [rawX, rawY] = [1 - y, x];
        if (screen.orientation === "portrait_upside_down") [rawX, rawY] = [1 - x, 1 - y];
      }
      const type = { down: "begin", move: "move", up: "end" }[action];
      send(iosPacket(IOS_TOUCH, { type, x: rawX, y: rawY }));
    },
    button(button: "home" | "back" | "recents") {
      if (!ios) return send(JSON.stringify({ type: button }));
      send(iosPacket(IOS_BUTTON, { button: button === "recents" ? "app_switcher" : button }));
    },
    /** False when the device's keyboard cannot type this text; nothing is sent then. */
    text(text: string) {
      if (!ios) {
        const characters = Array.from(text);
        for (let i = 0; i < characters.length; i += ANDROID_TEXT_CHARACTERS) {
          const part = characters.slice(i, i + ANDROID_TEXT_CHARACTERS).join("");
          send(JSON.stringify({ type: "text", text: part }));
        }
        return true;
      }
      const presses = iosKeys(text);
      if (presses === null) return false;
      const key = (type: "down" | "up", usage: number) => send(iosPacket(IOS_KEY, { type, usage }));
      for (const { usage, shift } of presses) {
        if (shift) key("down", SHIFT_USAGE);
        key("down", usage);
        key("up", usage);
        if (shift) key("up", SHIFT_USAGE);
      }
      return true;
    },
    close() {
      life.abort();
      clearTimeout(settle);
      disconnect();
    },
  };
}
