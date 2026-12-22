import { nostrekaTetClient as tet } from "./tetClient";

/** Registered with every provider; the person's own OAuth client must allow it too. */
export const OAUTH_REDIRECT_URI = "https://nostreka.com/oauth/callback";
// The callback page passes the answer on here. The system sign-in window waits for this address.
const APP_RETURN_URL = "nostreka://oauth/callback";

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
    readonly call?: IntegrationCall;
    readonly openSignIn?: (url: string) => Promise<string | null>;
  },
): Promise<SignInOutcome> {
  const {
    ownClient,
    confirmHosts,
    call = callIntegrations,
    openSignIn = openSystemSignIn,
  } = options;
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
  const returned = await openSignIn(target.href);
  const answer = returned === null ? null : new URL(returned).searchParams;
  if (answer?.get("state") !== state) return "not-returned";
  await call({
    op: "completeSignIn",
    state,
    code: answer.get("code") ?? undefined,
    iss: answer.get("iss") ?? undefined,
    error: answer.get("error") ?? undefined,
  });
  return "finished";
}
