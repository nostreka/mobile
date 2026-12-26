import * as Schema from "effect/Schema";
import { createSandboxJsonStore, type SandboxJsonStore } from "./sandboxStore";
import { nostrekaTetClient as tet } from "./tetClient";

/** Registered with every provider; the person's own OAuth client must allow it too. */
export const OAUTH_REDIRECT_URI = "https://nostreka.com/oauth/callback";
// The callback page passes the answer on here. The system sign-in window waits for this address.
const APP_RETURN_URL = "nostreka://oauth/callback";
// The home forgets an unfinished sign-in after the same time.
const SIGN_IN_MS = 10 * 60_000;
const RECONNECT_MS = 60_000;

export interface IntegrationField {
  readonly name: string;
  readonly label: { readonly en: string; readonly pl: string };
  readonly type: "text" | "url" | "number" | "select" | "boolean" | "secret";
  readonly options?: ReadonlyArray<string>;
  readonly required?: boolean;
}

export type IntegrationState =
  | "not_connected"
  | "needs_client"
  | "needs_sign_in"
  | "connected"
  | "listed"
  | "working"
  | "failed";
export type IntegrationSource = "builtin" | "catalog" | "url" | "registry" | "managed";

export interface Integration {
  readonly id: string;
  readonly name: string;
  readonly source: IntegrationSource;
  readonly readOnly?: boolean;
  /** Built into the home; the others are remote servers with a `url`. */
  readonly kind?: string;
  readonly settings?: Readonly<Record<string, string | number | boolean>>;
  readonly url?: string;
  readonly catalogId?: string;
  /** Says only whether each secret is stored, never its value. */
  readonly secrets: Readonly<Record<string, "set" | "missing">>;
  readonly account?: string;
  readonly spaces: ReadonlyArray<string>;
  /** Proposed by Tet and off until the person reviews it. */
  readonly setup?: boolean;
  readonly status: { readonly state: IntegrationState; readonly detail?: string };
  readonly revision: string;
  /** What the person always allows. Theirs also on a managed integration; an older home sends none. */
  readonly rules?: ReadonlyArray<{ readonly tool: string; readonly recipient: string }>;
  /** Whether sending mail asks first, or always, which leaves the rules without effect. */
  readonly asks?: { readonly send_mail?: "first" | "always" };
  /** The part of `revision` that ignores permissions. An older home has only `revision`. */
  readonly connection?: string;
}

/** What an update answers. `conflicts` names permissions another client changed first; those stay. */
export interface UpdatedIntegration extends Integration {
  readonly conflicts?: ReadonlyArray<{ readonly field: string; readonly name?: string }>;
}

/**
 * What disconnecting or removing answers when a credential was stored; an older home sends no
 * `revocation`. `kept` is a token or password the person entered, which only they can end.
 */
export interface DisconnectedIntegration {
  readonly revocation?: {
    readonly state: "revoked" | "failed" | "unsupported" | "kept";
    readonly provider: string;
    readonly url?: string;
  };
}

export interface IntegrationList {
  readonly entries: ReadonlyArray<Integration>;
  readonly catalog: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly url: string;
    readonly auth?: { readonly token?: boolean };
  }>;
  readonly builtins: ReadonlyArray<{
    readonly kind: string;
    readonly name: string;
    readonly signIn?: boolean;
    readonly fields: ReadonlyArray<IntegrationField>;
  }>;
}

export interface RegistryServer {
  readonly registryName: string;
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly host: string;
  readonly publisher: string;
  readonly needsToken: boolean;
}

export type IntegrationCall = <T>(
  params: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
) => Promise<T>;
export const callIntegrations: IntegrationCall = (params, signal) =>
  tet.call("integrations", "personal", { ...params }, signal);

export type FieldValues = Readonly<Record<string, string | boolean>>;

export function initialFields(
  fields: ReadonlyArray<IntegrationField>,
  settings: Integration["settings"] = {},
): FieldValues {
  return Object.fromEntries(
    fields.map(({ name, type, options }) => {
      const value = settings[name];
      if (type === "boolean") return [name, value === true];
      if (type === "secret") return [name, ""];
      return [name, value === undefined ? (options?.[0] ?? "") : String(value)];
    }),
  );
}

/** Settings are shown again later, so a secret must never end up among them. A blank one is kept. */
export function submittedFields(fields: ReadonlyArray<IntegrationField>, values: FieldValues) {
  const settings: Record<string, string | number | boolean> = {};
  const secrets: Record<string, string> = {};
  for (const { name, type } of fields) {
    const value = values[name];
    if (typeof value === "boolean") settings[name] = value;
    else if (!value) continue;
    else if (type === "secret") secrets[name] = value;
    else settings[name] = type === "number" ? Number(value.trim().replace(",", ".")) : value.trim();
  }
  return { settings, secrets };
}

export const fieldsComplete = (
  fields: ReadonlyArray<IntegrationField>,
  values: FieldValues,
  stored: Integration["secrets"] = {},
) =>
  fields.every(
    ({ name, type, required }) =>
      !required ||
      type === "boolean" ||
      (type === "secret" && stored[name] === "set") ||
      !!String(values[name] ?? "").trim(),
  );

/**
 * The person's own changes to an integration's Spaces, on top of what the home says now. Without
 * one, `update` is empty: sending the shown Spaces back could restore access removed elsewhere.
 * `base` lets the home tell the change from a copy when its Spaces have moved on since.
 */
export function editedSpaces(
  current: ReadonlyArray<string>,
  edits: Readonly<Record<string, boolean>>,
) {
  const chosen = new Set(current);
  let changed = false;
  for (const [id, on] of Object.entries(edits)) {
    if (chosen.has(id) === on) continue;
    changed = true;
    if (on) chosen.add(id);
    else chosen.delete(id);
  }
  const spaces = Array.from(chosen);
  return { chosen: spaces, update: changed ? { spaces, base: { spaces: current } } : {} };
}

/** Switching a Space back to what the home says is no change, so it must not outlive a later removal. */
export function toggledSpace(
  current: ReadonlyArray<string>,
  edits: Readonly<Record<string, boolean>>,
  id: string,
  on: boolean,
) {
  const { [id]: _, ...rest } = edits;
  return current.includes(id) === on ? rest : { ...rest, [id]: on };
}

/** Lets a sign-in finish after the system closed the app. Never holds a code or a token. */
const PendingSignIn = Schema.Struct({
  state: Schema.String,
  id: Schema.String,
  expiresAt: Schema.Number,
});
const isPendingSignIn = Schema.is(PendingSignIn);

export interface SignInServices {
  readonly call: IntegrationCall;
  readonly store: SandboxJsonStore;
  /** Resolves once the home can be reached; the app often returns before it reconnects. */
  readonly online: () => Promise<void>;
  readonly openSignIn: (url: string) => Promise<string | null>;
}

function tetOnline() {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const check = () => {
    if (tet.getSnapshot().grant === "online") resolve();
  };
  const stop = tet.subscribe(check);
  const timer = setTimeout(() => reject(new Error("Tet is offline.")), RECONNECT_MS);
  check();
  return promise.finally(() => {
    clearTimeout(timer);
    stop();
  });
}

const signInServices: SignInServices = {
  call: callIntegrations,
  store: createSandboxJsonStore("nostreka-integration-sign-in.v1.json"),
  online: tetOnline,
  openSignIn: openSystemSignIn,
};

const taken = new Set<string>();
let sessionOpen = false;
/** The sign-in window delivers its own answer, so the app's link handler leaves it alone. */
export const isSignInOpen = () => sessionOpen;

/**
 * Finishes the pending sign-in this address answers, once. Null when it answers none: another
 * address, another state, an expired one or one already used.
 */
export async function finishSignIn(
  url: string,
  { call, store, online }: Pick<SignInServices, "call" | "store" | "online"> = signInServices,
): Promise<{ readonly id: string } | null> {
  if (!url.startsWith(`${APP_RETURN_URL}?`)) return null;
  const answer = new URLSearchParams(url.slice(APP_RETURN_URL.length + 1).split("#", 1)[0]);
  const state = answer.get("state");
  const pending = await store.load().catch(() => null);
  if (!state || !isPendingSignIn(pending) || pending.state !== state || taken.has(state))
    return null;
  if (pending.expiresAt <= Date.now()) {
    await store.delete().catch(() => undefined);
    return null;
  }
  taken.add(state);
  try {
    await online();
  } catch (error) {
    // Not used yet, so the link on the page still works.
    taken.delete(state);
    throw error;
  }
  await store.delete().catch(() => undefined);
  await call({
    op: "completeSignIn",
    state,
    code: answer.get("code") ?? undefined,
    iss: answer.get("iss") ?? undefined,
    error: answer.get("error") ?? undefined,
  });
  return { id: pending.id };
}

async function openSystemSignIn(url: string) {
  const [{ openAuthSessionAsync }, { beginForegroundHandoff }] = await Promise.all([
    import("expo-web-browser"),
    import("../lib/foreground-handoff"),
  ]);
  const endHandoff = beginForegroundHandoff();
  try {
    const result = await openAuthSessionAsync(url, APP_RETURN_URL);
    return result.type === "success" ? result.url : null;
  } finally {
    endHandoff();
  }
}

export type SignInOutcome = "finished" | "needs-client" | "declined" | "not-returned";

/** The home keeps the verifier and the tokens. Only the one-use code passes through the phone. */
export async function signInIntegration(
  { id, revision, source, url }: Pick<Integration, "id" | "revision" | "source" | "url">,
  options: {
    /** The person's own OAuth client, for a provider that registers none itself. */
    readonly ownClient?: { readonly clientId: string; readonly clientSecret?: string } | undefined;
    /** Asked when another host than the integration's own takes the sign-in. */
    readonly confirmHosts: (issuerHost: string, host: string) => Promise<boolean>;
    readonly services?: SignInServices;
  },
): Promise<SignInOutcome> {
  const { ownClient, confirmHosts, services = signInServices } = options;
  const { call, store, openSignIn } = services;
  if (ownClient) await call({ op: "update", id, revision, client: ownClient });
  const start = await call<{ authorizationUrl?: string; issuerHost?: string }>({
    op: "signIn",
    id,
    redirectUri: OAUTH_REDIRECT_URI,
  });
  if (!start.authorizationUrl) return "needs-client";
  const target = new URL(start.authorizationUrl);
  const state = target.searchParams.get("state");
  if (
    !state ||
    !["https:", "http:"].includes(target.protocol) ||
    target.username ||
    target.password ||
    target.host !== start.issuerHost
  )
    throw new Error("Invalid sign-in URL.");
  const host = url ? new URL(url).host : target.host;
  if (source !== "catalog" && target.host !== host && !(await confirmHosts(target.host, host)))
    return "declined";
  await store.save({ state, id, expiresAt: Date.now() + SIGN_IN_MS });
  let returned: string | null;
  sessionOpen = true;
  try {
    returned = await openSignIn(target.href);
  } finally {
    sessionOpen = false;
  }
  return returned !== null && (await finishSignIn(returned, services))
    ? "finished"
    : "not-returned";
}
