import { describe, expect, it } from "vite-plus/test";

import { backgroundCommandName } from "./backgroundCommandName";

describe("backgroundCommandName", () => {
  it.each([
    ["node --private argument", "node"],
    ["npm run dev -- --port 5173 --token ghp_exampleExampleExample0123456789", "npm"],
    ["/Users/me/private/bin/python3 serve.py", "python3"],
    ["/bin/zsh -lc 'pnpm dev --api-key sk-example'", "pnpm"],
    ["sleep", "sleep"],
  ])("shows only the program of %j", (command, name) => {
    expect(backgroundCommandName(command)).toBe(name);
  });

  it.each([
    "API_TOKEN=ghp_example node server.js",
    "deploy-with-secret --now",
    "nodejs-private",
    "node\u001b[31m --private",
    "",
  ])("does not name %j", (command) => {
    expect(backgroundCommandName(command)).toBeUndefined();
  });
});
