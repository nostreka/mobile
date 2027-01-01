import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { FetchHttpClient } from "effect/http";

import {
  buildAgentDeviceOpenArgs,
  buildAgentDeviceTargetArgs,
  NativeClientError,
  nativeBuildMode,
  resolveArtifact,
} from "./mobile-native-client.ts";

const fingerprint = "b".repeat(40);
// No PATH and no shared cache: a build or Blacksmith dispatch that slips through fails fast.
const isolatedHome = (environment: Record<string, string> = {}, marker = false) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "native-client-home-" });
    if (marker) {
      yield* fs.makeDirectory(path.join(home, ".config/t3-task-cache"), { recursive: true });
      yield* fs.writeFileString(path.join(home, ".config/t3-task-cache/remote-only"), "");
    }
    const env = { HOME: home, PATH: "", T3_NATIVE_CLIENT_CACHE: "off", ...environment };
    return { fs, path, home, env };
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer))(
  "remote-only builds",
  (it) => {
    it.effect("the marker wins over T3_NATIVE_CLIENT_BUILD=local", () =>
      Effect.gen(function* () {
        const mode = (environment: Record<string, string>, marker: boolean) =>
          isolatedHome(environment, marker).pipe(
            Effect.flatMap(({ home, env }) =>
              nativeBuildMode(home).pipe(Effect.provideService(HostProcess.Environment, env)),
            ),
            Effect.map((result) => result.mode),
          );
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "local" }, true), "remote");
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "remote" }, false), "remote");
        assert.strictEqual(yield* mode({ T3_NATIVE_CLIENT_BUILD: "local" }, false), "local");
        assert.strictEqual(yield* mode({}, false), "default");
      }),
    );

    it.effect("keeps local builds off if the marker cannot be checked", () =>
      Effect.gen(function* () {
        const { home, env, fs, path } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "local" });
        yield* fs.writeFileString(path.join(home, ".config"), "not a directory");
        const result = yield* nativeBuildMode(home).pipe(
          Effect.provideService(HostProcess.Environment, env),
        );
        assert.strictEqual(result.mode, "remote");
      }),
    );

    it.effect("fails with next steps instead of building after a miss", () =>
      Effect.gen(function* () {
        const { env, home } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "local" }, true);
        const error = yield* resolveArtifact(home, "android", "arm64-v8a", fingerprint).pipe(
          Effect.provideService(HostProcess.Environment, env),
          Effect.flip,
        );
        assert.instanceOf(error, NativeClientError);
        assert.include(error.message, "never builds one (~/.config/t3-task-cache/remote-only");
        assert.include(error.message, "bash infra/task-cache/install.sh");
        assert.include(error.message, "vp run mobile:install android --prepare --abi arm64-v8a");
      }),
    );

    it.effect("still uses a client that is already cached here", () =>
      Effect.gen(function* () {
        const { fs, path, env, home } = yield* isolatedHome({ T3_NATIVE_CLIENT_BUILD: "remote" });
        const directory = path.join(
          home,
          ".cache/t3code/native-clients/artifacts/android/development-x86_64",
          fingerprint,
        );
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* fs.writeFileString(path.join(directory, "app-debug.apk"), "apk");
        const artifact = yield* resolveArtifact(home, "android", "x86_64", fingerprint).pipe(
          Effect.provideService(HostProcess.Environment, env),
        );
        assert.strictEqual(artifact.source, "local");
      }),
    );

    it.effect("copies a client from the build host's cache", () =>
      Effect.gen(function* () {
        const { fs, path, env, home } = yield* isolatedHome({
          T3_NATIVE_CLIENT_BUILD: "remote",
          T3_NATIVE_CLIENT_BUILD_HOST: "builder",
        });
        const key = `android/development-x86_64/${fingerprint}`;
        const host = path.join(home, "host");
        const cached = path.join(host, ".cache/t3code/native-clients/artifacts", key);
        yield* fs.makeDirectory(cached, { recursive: true });
        yield* fs.writeFileString(path.join(cached, "app-debug.apk"), "apk");
        const bin = path.join(home, "bin");
        yield* fs.makeDirectory(bin);
        const stub = (name: string, body: string) =>
          fs.writeFileString(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
        // Both stand-ins run on this machine: the last argument is the remote command or the target.
        yield* stub("ssh", `for last; do :; done; HOME="${host}" exec sh -c "$last"`);
        yield* stub(
          "scp",
          `for last; do from="$to"; to="$last"; done; cp "\${from#builder:}" "$to"`,
        );
        const artifact = yield* resolveArtifact(home, "android", "x86_64", fingerprint).pipe(
          Effect.provideService(HostProcess.Environment, { ...env, PATH: `${bin}:/usr/bin:/bin` }),
        );
        assert.strictEqual(artifact.source, "remote");
        assert.strictEqual(yield* fs.readFileString(artifact.file), "apk");
      }),
    );

    it.effect("fails before starting a local Android build when Android SDK is missing", () =>
      Effect.gen(function* () {
        const { fs, path, env, home } = yield* isolatedHome();
        const error = yield* resolveArtifact(home, "android", "x86_64", fingerprint).pipe(
          Effect.provideService(HostProcess.Environment, env),
          Effect.flip,
        );
        assert.instanceOf(error, NativeClientError);
        assert.include(error.message, "Android SDK was not found");
        assert.include(error.message, "vp run mobile:install android --prepare --abi x86_64");
        const parent = path.join(
          home,
          ".cache/t3code/native-clients/artifacts/android/development-x86_64",
        );
        const entries = yield* fs.readDirectory(parent);
        assert.deepStrictEqual(entries, []);
      }),
    );
  },
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer))(
  "agent-device target and open args",
  (it) => {
    it.effect("includes explicit platform and device selector for fresh sessions", () =>
      Effect.sync(() => {
        assert.deepStrictEqual(
          buildAgentDeviceTargetArgs({
            platform: "ios",
            device: "4EBFA151-7EAB-4D87-9493-89EEBC360917",
            session: "t3-session",
            config: "/tmp/host.json",
          }),
          [
            "--platform",
            "ios",
            "--udid",
            "4EBFA151-7EAB-4D87-9493-89EEBC360917",
            "--session",
            "t3-session",
            "--config",
            "/tmp/host.json",
          ],
        );
        assert.deepStrictEqual(
          buildAgentDeviceTargetArgs({
            platform: "android",
            device: "emulator-5554",
            session: "t3-android",
          }),
          ["--platform", "android", "--serial", "emulator-5554", "--session", "t3-android"],
        );
        assert.deepStrictEqual(buildAgentDeviceTargetArgs({ platform: "ios" }), [
          "--platform",
          "ios",
        ]);
      }),
    );

    it.effect("opens Expo dev client with --relaunch, Metro hints, and --launch-url", () =>
      Effect.gen(function* () {
        const args = yield* buildAgentDeviceOpenArgs({
          app: "expo",
          platform: "ios",
          bundleId: "com.nostreka.ai.dev",
          metro: "http://100.64.0.18:18081",
        });
        assert.deepStrictEqual(args, [
          "open",
          "com.nostreka.ai.dev",
          "--relaunch",
          "--metro-host",
          "100.64.0.18",
          "--metro-port",
          "18081",
          "--launch-url",
          "nostreka-dev://expo-development-client/?url=http%3A%2F%2F100.64.0.18%3A18081&disableOnboarding=1&disableFab=1&disableAutoLaunch=1",
        ]);
      }),
    );

    it.effect("rejects invalid --metro URLs before installing", () =>
      Effect.gen(function* () {
        const error = yield* buildAgentDeviceOpenArgs({
          app: "expo",
          platform: "ios",
          bundleId: "com.nostreka.ai.dev",
          metro: "not-a-url",
        }).pipe(Effect.flip);
        assert.instanceOf(error, NativeClientError);
        assert.include(error.message, "Invalid --metro URL");
      }),
    );
  },
);
