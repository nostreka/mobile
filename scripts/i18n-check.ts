#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate --check` would write a
// different en.json, or a locale catalog's keys differ from en.json. Needs no GT credentials or network.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

const DEFAULT_APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const requested = process.argv.slice(2);
const apps = requested.length > 0 ? requested : DEFAULT_APPS;
const root = NodePath.resolve(import.meta.dirname, "..");
let failed = false;
let drifted = false;

const gtCliExists = (cwd: string) =>
  Effect.runPromise(
    FileSystem.FileSystem.use((fs) =>
      fs.exists(NodePath.join(cwd, "node_modules/gt/bin/main.js")),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

// The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
const check = (cwd: string) =>
  new Promise<{ problem: string | null; status: number | null; output: string }>((resolve) => {
    NodeChildProcess.execFile(
      process.execPath,
      ["node_modules/gt/bin/main.js", "generate", "--check"],
      { cwd, encoding: "utf8", maxBuffer: Infinity },
      (error, stdout, stderr) => {
        const status = error ? (typeof error.code === "number" ? error.code : null) : 0;
        resolve({
          problem: status === null ? (error?.signal ?? error?.message ?? "unknown error") : null,
          status,
          output: `${stdout}${stderr}`,
        });
      },
    );
  });

const results = await Promise.all(
  apps.map(async (app) => {
    const cwd = NodePath.join(root, app);
    return { app, result: (await gtCliExists(cwd)) ? await check(cwd) : null };
  }),
);
for (const { app, result } of results) {
  if (result === null) {
    failed = true;
    console.error(
      `${app}: GT CLI is missing. Install this app's dependencies before checking catalogs.`,
    );
  } else if (result.problem !== null) {
    failed = true;
    console.error(`${app}: GT check did not complete: ${result.problem}`);
  } else if (result.status !== 0) {
    failed = true;
    drifted = true;
    console.error(`${app}: catalog check failed\n${result.output}`);
  }
}

if (failed) {
  if (drifted) {
    console.error(
      "\nIf catalogs drifted, run `vp run i18n:generate` in the app and translate any new keys.",
    );
  }
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${apps.join(", ")}.`);
}
