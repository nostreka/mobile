import { expect, it, vi } from "vite-plus/test";

import {
  initialFields,
  signInIntegration,
  submittedFields,
  type IntegrationCall,
  type IntegrationField,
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

it("passes on only the answer to its own sign-in, after the person accepts another host", async () => {
  const requests: unknown[] = [];
  const call = (async (params) => {
    requests.push(params.op);
    return params.op === "signIn"
      ? {
          authorizationUrl: "https://login.example.org/authorize?state=mine",
          issuerHost: "login.example.org",
        }
      : {};
  }) as IntegrationCall;
  const entry = {
    id: "i-1",
    revision: "r1",
    source: "url",
    url: "https://mcp.example.com/mcp",
  } as const;
  const confirmHosts = vi.fn(async () => true);
  const answer = (state: string) => async () => `nostreka://oauth/callback?code=c&state=${state}`;

  await expect(
    signInIntegration(entry, { call, confirmHosts: async () => false, openSignIn: answer("mine") }),
  ).resolves.toBe("declined");
  await expect(
    signInIntegration(entry, { call, confirmHosts, openSignIn: answer("someone-else") }),
  ).resolves.toBe("not-returned");
  expect(requests).toEqual(["signIn", "signIn"]);

  await expect(
    signInIntegration(entry, { call, confirmHosts, openSignIn: answer("mine") }),
  ).resolves.toBe("finished");
  expect(confirmHosts).toHaveBeenCalledWith("login.example.org", "mcp.example.com");
  expect(requests).toEqual(["signIn", "signIn", "signIn", "completeSignIn"]);
});
