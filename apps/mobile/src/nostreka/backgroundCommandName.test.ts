import { splitPendingBackgroundWork } from "@t3tools/client-runtime/state/thread-execution";
import { describe, expect, it } from "vite-plus/test";

import { backgroundCommandName, withCommandNames } from "./backgroundCommandName";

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

describe("withCommandNames", () => {
  it("keeps a command out of the thread's status line", () => {
    const line = (description: string, needsUserAction?: true) =>
      splitPendingBackgroundWork(
        withCommandNames(
          [
            {
              kind: "command",
              taskId: "a",
              description,
              ...(needsUserAction && { needsUserAction }),
            },
          ],
          "Command",
        ),
      );
    const token = "ghp_exampleExampleExample0123456789";
    expect(line(`npm run dev -- --token ${token}`).background).toMatchObject({
      title: "Running · npm",
      items: [{ label: "npm" }],
    });
    expect(line(`API_TOKEN=${token} deploy`).background?.title).toBe("Running · Command");
    expect(line(`node login.js ${token}`, true).userAction?.title).toBe("Waiting on you · node");
  });

  it("keeps the names of subagents and watched pull requests", () => {
    const tasks = [
      { kind: "subagent", taskId: "a", description: "Review the parser" },
      {
        kind: "monitor",
        taskId: "pull-request-watch:nostreka/mobile#79",
        description: "Watch #79",
      },
    ] as const;
    expect(withCommandNames(tasks, "Command")).toEqual(tasks);
  });
});
