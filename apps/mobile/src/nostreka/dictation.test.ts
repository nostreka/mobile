import { beforeEach, expect, it, vi } from "vite-plus/test";
import { resetVoiceInputGlobalsForTests } from "../../../../packages/client-runtime/src/voice-input/controller";
import {
  createVoiceInputTarget,
  VoiceInputSession,
} from "../features/voice-input/voiceInputSession";
import { createComputerTranscriber } from "./dictation";

const host = { state: vi.fn(), transcribe: vi.fn() };
const URI = "file:///voice.m4a";
function dictate(phoneCanTranscribe = false) {
  const openSetup = vi.fn();
  const phoneTranscribe = vi.fn(async () => "Heard by the phone");
  const rememberNotice = vi.fn();
  const requestPermission = vi.fn(async () => ({ granted: true, canAskAgain: true }));
  const deleteRecording = vi.fn();
  const session = new VoiceInputSession({
    recorder: {
      uri: URI,
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    canStart: (destination) => destination !== "phone" || phoneCanTranscribe,
    getTranscriber: () => ({
      prepare: async () => ({ locale: "en", transcribe: phoneTranscribe }),
    }),
    noticeSeen: () => false,
    rememberNotice,
    requestPermission,
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording,
    sampleRecording: () => null,
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
  });
  let draft = "";
  const transcriber = createComputerTranscriber({
    connect: async () => host,
    decode: async () => new Uint8Array([1, 2, 3, 4]),
  });
  const target = {
    ...createVoiceInputTarget(
      "thread",
      () => draft,
      (text) => {
        draft = text;
      },
      () => ({ start: draft.length, end: draft.length }),
    ),
    label: "Thread",
    computer: {
      hostId: "laptop",
      name: "Laptop",
      transcriber,
      readEngine: transcriber.readEngine,
      openSetup,
      maxSeconds: 300,
    },
  };
  return {
    session,
    start: () => session.start(target),
    draft: () => draft,
    openSetup,
    phoneTranscribe,
    rememberNotice,
    requestPermission,
    deleteRecording,
  };
}

beforeEach(() => {
  resetVoiceInputGlobalsForTests();
  host.state.mockReset().mockResolvedValue({ engine: "openai", ready: true });
  host.transcribe.mockReset();
});

it("opens the computer's settings before asking for the microphone when neither it nor the phone can transcribe", async () => {
  host.state.mockResolvedValue({ engine: null, ready: false });
  const test = dictate();
  await test.start();
  expect(test.openSetup).toHaveBeenCalledOnce();
  expect(test.requestPermission).not.toHaveBeenCalled();
  expect(test.session.getSnapshot().state.phase).toBe("idle");
});

it.each([
  ["nothing is set up there", () => host.state.mockResolvedValue({ engine: null, ready: false })],
  ["it can't be reached", () => host.state.mockRejectedValue(new Error("closed"))],
])("lets the phone transcribe without a detour when %s", async (_case, arrange) => {
  arrange();
  const test = dictate(true);
  await test.start();
  expect(test.session.getSnapshot()).toMatchObject({ usesComputer: false, notice: null });
  await test.session.controller.stop();
  expect(test.draft()).toBe("Heard by the phone");
  expect(test.openSetup).not.toHaveBeenCalled();
  expect(host.transcribe).not.toHaveBeenCalled();
});

it("keeps a refused recording for another try, sends it nowhere else and then deletes it", async () => {
  host.transcribe.mockResolvedValueOnce({ problem: "rejected-key" });
  const test = dictate();
  await test.start();
  expect(test.session.getSnapshot().notice).toMatchObject({ computer: "Laptop", engine: "openai" });
  expect(test.rememberNotice).not.toHaveBeenCalled();
  await test.session.appMovedToBackground();
  expect(test.session.getSnapshot()).toMatchObject({
    keepsRecording: true,
    state: { phase: "error", error: "OpenAI rejected the API key." },
  });
  expect(test.rememberNotice).toHaveBeenCalledWith("laptop:openai");
  expect(test.deleteRecording).not.toHaveBeenCalled();

  host.transcribe.mockResolvedValueOnce({ text: "Hello there" });
  await test.start();
  expect(test.draft()).toBe("Hello there");
  expect(host.transcribe.mock.calls.map(([samples]) => [...samples])).toEqual([
    [1, 2, 3, 4],
    [1, 2, 3, 4],
  ]);
  expect(test.requestPermission).toHaveBeenCalledOnce();
  expect(test.phoneTranscribe).not.toHaveBeenCalled();
  expect(test.deleteRecording).toHaveBeenCalledWith(URI);
});
