import { expect, it, vi } from "vite-plus/test";

import {
  editedSpaces,
  finishSignIn,
  initialFields,
  signInIntegration,
  submittedFields,
  toggledSpace,
  type IntegrationCall,
  type IntegrationField,
  type SignInServices,
} from "./integrations";

it("keeps secrets apart from settings and never replaces a stored one with a blank", () => {
  const fields: IntegrationField[] = [
    { name: "username", label: { en: "User", pl: "Użytkownik" }, type: "text", required: true },
    { name: "port", label: { en: "Port", pl: "Port" }, type: "number" },
    { name: "passwordEnv", label: { en: "Password", pl: "Hasło" }, type: "secret" },
    { name: "tokenEnv", label: { en: "Token", pl: "Token" }, type: "secret" },
  ];
  // A home that ever echoed a secret must not prefill it into the form.
  const values = initialFields(fields, { username: "ada", port: 993, tokenEnv: "leaked" });
  expect(values).toEqual({ username: "ada", port: "993", passwordEnv: "", tokenEnv: "" });
  expect(submittedFields(fields, { ...values, passwordEnv: " pass word " })).toEqual({
    settings: { username: "ada", port: 993 },
    secrets: { passwordEnv: " pass word " },
  });
});

it("does not send back a Space removed on the computer when the person never touched Spaces", () => {
  // The phone listed both Spaces; the computer has since removed "work".
  expect(editedSpaces(["personal"], {})).toEqual({ chosen: ["personal"], update: {} });
  expect(editedSpaces(["personal"], { home: true })).toEqual({
    chosen: ["personal", "home"],
    update: { spaces: ["personal", "home"], base: { spaces: ["personal"] } },
  });
  expect(editedSpaces(["personal"], { work: false }).update).toEqual({});
  // Switched off and on again before the computer removed it.
  const both = ["personal", "work"];
  const edits = toggledSpace(both, toggledSpace(both, {}, "work", false), "work", true);
  expect(editedSpaces(["personal"], edits).update).toEqual({});
});

it("finishes its own sign-in once, also after a restart, and only at the exact address", async () => {
  let saved: unknown = null;
  const completed: unknown[] = [];
  const answer = (state: string) => `nostreka://oauth/callback?code=c&state=${state}`;
  const services = (state: string, openSignIn: SignInServices["openSignIn"]): SignInServices => ({
    call: (async (params) => {
      if (params.op === "completeSignIn") completed.push(params);
      return params.op === "signIn"
        ? {
            authorizationUrl: `https://login.example.org/authorize?state=${state}`,
            issuerHost: "login.example.org",
          }
        : {};
    }) as IntegrationCall,
    store: {
      load: async () => saved,
      save: async (value) => void (saved = structuredClone(value)),
      delete: async () => void (saved = null),
    },
    online: async () => {},
    openSignIn,
  });
  const entry = {
    id: "i-1",
    revision: "r1",
    source: "url",
    url: "https://mcp.example.com/mcp",
  } as const;
  const confirmHosts = vi.fn(async () => true);

  const declined = services("a", async () => answer("a"));
  await expect(
    signInIntegration(entry, { services: declined, confirmHosts: async () => false }),
  ).resolves.toBe("declined");
  await expect(signInIntegration(entry, { services: declined, confirmHosts })).resolves.toBe(
    "finished",
  );
  expect(confirmHosts).toHaveBeenCalledWith("login.example.org", "mcp.example.com");
  expect(completed).toHaveLength(1);
  expect(saved).toBeNull();

  // The window closed, or the app did, before the answer came.
  const lost = services("b", async () => null);
  await expect(signInIntegration(entry, { services: lost, confirmHosts })).resolves.toBe(
    "not-returned",
  );
  expect(Object.keys(saved as object).sort()).toEqual(["expiresAt", "id", "state"]);
  const record = saved;
  for (const url of [
    answer("someone-else"),
    answer("b").replace("callback", "callback/x"),
    answer("b").replace("nostreka:", "https:"),
  ])
    await expect(finishSignIn(url, lost)).resolves.toBeNull();
  await expect(finishSignIn(answer("b"), lost)).resolves.toEqual({ id: "i-1" });
  saved = record;
  await expect(finishSignIn(answer("b"), lost)).resolves.toBeNull();
  expect(completed).toHaveLength(2);
  saved = { state: "c", id: "i-1", expiresAt: 0 };
  await expect(finishSignIn(answer("c"), lost)).resolves.toBeNull();
  expect(completed).toHaveLength(2);
});
