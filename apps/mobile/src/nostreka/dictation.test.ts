import type { EnvironmentId } from "@t3tools/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { resetVoiceInputGlobalsForTests } from "../../../../packages/client-runtime/src/voice-input/controller";
import {
  createVoiceInputTarget,
  VoiceInputSession,
} from "../features/voice-input/voiceInputSession";
import { appAtomRegistry } from "../state/atom-registry";
import { createComputerVoice, lastTetHostAtom, tetDictationHosts } from "./dictation";

const host = { state: vi.fn(), transcribe: vi.fn() };
const URI = "file:///voice.m4a";
function dictate(
  phoneCanTranscribe = false,
  others: ReadonlyArray<string> = [],
  connect: (hostId: string) => Promise<typeof host> = async () => host,
) {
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
    computer: createComputerVoice({
      hosts: [
        { hostId: "laptop", name: "Laptop", environmentId: null, online: true },
        ...others.map((hostId) => ({ hostId, name: hostId, environmentId: null, online: true })),
      ],
      connect,
      decode: async () => new Uint8Array([1, 2, 3, 4]),
      openSetup,
    }),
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

it("sends what is said to Tet to the next computer when the first can't, and says which one", async () => {
  const gone = {
    state: vi.fn(async () => ({ engine: "local", ready: false })),
    transcribe: vi.fn(),
  };
  host.transcribe.mockResolvedValue({ text: "Hello Tet" });
  const test = dictate(true, ["desk"], async (hostId) => (hostId === "desk" ? host : gone));
  await test.start();
  expect(test.session.getSnapshot().notice).toMatchObject({ computer: "desk", engine: "openai" });
  await test.session.controller.stop();
  expect(test.draft()).toBe("Hello Tet");
  expect(gone.transcribe).not.toHaveBeenCalled();
  expect(test.phoneTranscribe).not.toHaveBeenCalled();
});

it("stays with the computer that took over for Tet when the first one returns, whatever threads use", async () => {
  const computer = (id: string, online: boolean) => ({
    hostId: id,
    environmentId: id as EnvironmentId,
    name: id,
    online,
    dictation: true,
  });
  const tetHosts = (studioOnline: boolean) =>
    tetDictationHosts(
      [computer("studio", studioOnline), computer("laptop", true)],
      ["studio", "laptop"],
      "home",
      appAtomRegistry.get(lastTetHostAtom),
    );
  const speak = async (hosts: ReturnType<typeof tetHosts>, onChosen?: (id: string) => void) => {
    const [first, ...others] = hosts;
    const voice = createComputerVoice({
      hosts: [first!, ...others],
      connect: async () => host,
      decode: async () => new Uint8Array(2),
      openSetup: () => {},
      onChosen,
    });
    return (await voice.choose({ signal: new AbortController().signal }))?.hostId;
  };
  const toTet = (id: string) => appAtomRegistry.set(lastTetHostAtom, id);

  expect(await speak(tetHosts(true), toTet)).toBe("studio");
  expect(await speak(tetHosts(false), toTet)).toBe("laptop");
  expect(await speak([computer("studio", true)])).toBe("studio");
  expect(await speak(tetHosts(true), toTet)).toBe("laptop");
});

it("offers Tet only the person's own online computers with dictation set up, and keeps the last one", () => {
  const computer = (id: string, fields = {}) => ({
    hostId: id,
    environmentId: id as EnvironmentId,
    name: id,
    online: true,
    dictation: true,
    ...fields,
  });
  const hosts = [
    computer("shared", { dictation: false }),
    computer("asleep", { online: false }),
    computer("not-set-up"),
    computer("server"),
    computer("desk"),
    computer("home"),
  ];
  const pick = (setUp: ReadonlyArray<string>, last: string | null) =>
    tetDictationHosts(hosts, setUp, "home", last).map((row) => row.hostId);
  const setUp = ["shared", "asleep", "server", "desk"];
  expect(pick(setUp, null)).toEqual(["server", "desk"]);
  expect(pick(setUp, "desk")).toEqual(["desk", "server"]);
  expect(pick([...setUp, "home"], "desk")).toEqual(["home", "desk", "server"]);
  expect(pick([], "desk")).toEqual([]);
});
