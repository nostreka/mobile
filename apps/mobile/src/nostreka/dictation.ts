import { translatableMessage } from "@t3tools/client-runtime/errors";
import {
  VoiceTranscriptionError,
  type VoiceTranscriptionErrorCode,
} from "@t3tools/client-runtime/voice-input";
import { CLOUD_SPEECH_PROVIDER_NAMES } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { msg, type Msg } from "gt-react-native";

import type { ComputerVoice } from "../features/voice-input/voiceInputSession";
import { nostrekaConnectSession, type AuthorizedConnectHost } from "./connectSession";
import { nostrekaHostRouter } from "./hostRouter";
import type { RemoteHostClient } from "./remoteClient";

/** The computer refuses more than five minutes of 16 kHz mono 16-bit samples. */
const MAX_DICTATION_SECONDS = 5 * 60;
const BYTES_PER_SECOND = 32_000;
const MAX_BYTES = MAX_DICTATION_SECONDS * BYTES_PER_SECOND;
const STATE_TIMEOUT_MS = 10_000;
// Longer than the computer's own limit, so its answer wins.
const TRANSCRIBE_TIMEOUT_MS = 200_000;

const isTranscriptionError = Schema.is(VoiceTranscriptionError);
const decodeState = Schema.decodeUnknownSync(
  Schema.Struct({ engine: Schema.NullOr(Schema.String), ready: Schema.Boolean }),
);
const decodeReply = Schema.decodeUnknownSync(
  Schema.Struct({
    text: Schema.optionalKey(Schema.String),
    problem: Schema.optionalKey(Schema.String),
  }),
);

function failure(code: VoiceTranscriptionErrorCode, message: string | Msg) {
  return new VoiceTranscriptionError({ code, ...translatableMessage(message) });
}

/** The online service behind an engine, or null for the local model. */
export function serviceName(engine: string | null) {
  return engine !== null && Object.hasOwn(CLOUD_SPEECH_PROVIDER_NAMES, engine)
    ? CLOUD_SPEECH_PROVIDER_NAMES[engine as keyof typeof CLOUD_SPEECH_PROVIDER_NAMES]
    : null;
}

function explain(problem: string | undefined, engine: string | null) {
  const name = serviceName(engine);
  switch (problem) {
    case "setup":
      return msg("Dictation isn’t set up on this computer.");
    case "missing-key":
      return msg("Dictation has no API key. Add one in the computer’s settings.");
    case "unreadable-key":
      return msg("The saved API key can’t be read. Enter it again in the computer’s settings.");
    case "key-changed":
      return msg("The API key has just changed. Try again.");
    case "busy":
      return msg("This computer is transcribing something else.");
    case "rejected-key":
      if (name) return msg`${{ provider: name }} rejected the API key.`;
      break;
    case "rate-limit":
      if (name) return msg`${{ provider: name }} reached its usage limit.`;
      break;
    case "model-unavailable":
      if (name) return msg`${{ provider: name }} can’t transcribe right now.`;
      break;
  }
  return msg("Couldn’t transcribe the recording.");
}

type Dictation = NonNullable<RemoteHostClient["dictation"]>;

/** Reaches the computer's dictation over Connect, reopening a channel that closed. */
async function connectDictation(hostId: string, signal: AbortSignal): Promise<Dictation> {
  const online = nostrekaConnectSession
    .getSnapshot()
    .authorizedHosts.some((host) => host.hostId === hostId && host.online);
  if (!online)
    throw failure("unavailable", msg("This computer is offline. Try again when it’s connected."));
  const { dictation } = await nostrekaHostRouter.ensureHostClient(hostId, signal);
  if (!dictation) throw failure("unavailable", msg("This computer doesn’t offer dictation."));
  return dictation;
}

async function limited<T>(
  timeoutMs: number,
  signal: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, timeoutMs);
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await work(controller.signal);
  } catch (error) {
    if (signal.aborted) throw failure("cancelled", msg("Voice transcription was cancelled."));
    if (isTranscriptionError(error)) throw error;
    throw failure(
      "unavailable",
      msg("Couldn’t reach this computer. Check the connection and try again."),
    );
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

type DictationHost = Pick<AuthorizedConnectHost, "hostId" | "name" | "environmentId" | "online">;

/**
 * Tet's home may run no speech engine. Another of the person's computers then transcribes: the home
 * itself if it can, then the one that did it last, so the choice doesn't jump around.
 */
export function tetDictationHosts<Host extends DictationHost & { readonly dictation: boolean }>(
  hosts: ReadonlyArray<Host>,
  /** Environments whose owner chose what they transcribe with. */
  setUp: ReadonlyArray<string>,
  home: string | null,
  last: string | null,
): ReadonlyArray<Host> {
  const rank = (host: Host) => (host.environmentId === home ? 0 : host.hostId === last ? 1 : 2);
  return hosts
    .filter(
      (host) =>
        host.online &&
        host.dictation &&
        host.environmentId !== null &&
        setUp.includes(host.environmentId),
    )
    .sort((a, b) => rank(a) - rank(b));
}

/** The computer that last transcribed for Tet. Only Tet's message box sets it. */
export const lastTetHostAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);

/**
 * Transcribes on the first of these computers that can, with the engine its owner chose there. The
 * phone sends a recording and never names a service. A recording, also when sent again, goes only
 * to the computer chosen before it started.
 */
export function createComputerVoice(input: {
  readonly hosts: readonly [DictationHost, ...DictationHost[]];
  readonly connect?: (hostId: string, signal: AbortSignal) => Promise<Dictation>;
  readonly decode: (uri: string) => Promise<Uint8Array>;
  readonly openSetup: (hostId: string) => void;
  /** Hears which computer transcribes, also when it was the only one left. */
  readonly onChosen?: ((hostId: string) => void) | undefined;
}): ComputerVoice {
  const connect = input.connect ?? connectDictation;
  let [chosen] = input.hosts;
  let engine: string | null = null;
  return {
    maxSeconds: MAX_DICTATION_SECONDS,
    openSetup: () => input.openSetup(chosen.hostId),
    async choose({ signal }) {
      let answered: DictationHost | null = null;
      let unreachable: unknown;
      for (const host of input.hosts) {
        try {
          const state = decodeState(
            await limited(STATE_TIMEOUT_MS, signal, async (stop) =>
              (await connect(host.hostId, stop)).state(stop),
            ),
          );
          if (state.ready && state.engine !== null) {
            chosen = host;
            engine = state.engine;
            input.onChosen?.(host.hostId);
            return { hostId: host.hostId, name: host.name, engine };
          }
          answered ??= host;
        } catch (error) {
          if (signal.aborted) throw error;
          unreachable ??= error;
        }
      }
      if (answered === null) throw unreachable;
      chosen = answered;
      return null;
    },
    transcriber: {
      prepare: async () => ({
        locale: "auto",
        async transcribe(uri, { signal }) {
          const decoded = await input.decode(uri);
          // A recorder stopped at the limit runs over by a moment.
          if (decoded.length > MAX_BYTES + 2 * BYTES_PER_SECOND)
            throw failure(
              "transcription-failed",
              msg("This recording is too long. You can dictate up to 5 minutes at a time."),
            );
          const samples = new Uint8Array(decoded.subarray(0, MAX_BYTES));
          if (samples.length === 0 || samples.length % 2 !== 0)
            throw failure(
              "transcription-failed",
              msg("This recording couldn’t be read. Try recording again."),
            );
          const { text, problem } = decodeReply(
            await limited(TRANSCRIBE_TIMEOUT_MS, signal, async (stop) =>
              (await connect(chosen.hostId, stop)).transcribe(samples, stop),
            ),
          );
          if (text === undefined) throw failure("transcription-failed", explain(problem, engine));
          return text;
        },
      }),
    },
  };
}
