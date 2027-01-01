---
name: test-t3-mobile
description: Test T3 Code's native iOS and Android app through its Device panel and returned AgentDevice command. Use for mobile verification, native-client builds, Metro launch, and mobile pairing against isolated development state.
---

# Test T3 Mobile

## Open the device

Call `device_list`, then `device_open` with the selected host and device IDs.
T3 boots the device and shows its live stream in the Device panel. Follow its
returned `quickStart`, using the exact `agentDevice.command` and all `targetArgs`
on every operation. Use `device_screenshot` to inspect the screen.

If T3 device tools or the selected device are unavailable, report the blocker
and stop verification. Do not install or switch to another automation system.

## Use an isolated backend

Reuse this task's healthy backend. Otherwise run `vp run dev` from the
repository root, retain its terminal session, and read the actual backend port
from the dev-runner output. Use the worktree's ignored `.t3` state. Never run
against `~/.t3/userdata`. The Browser panel is not required for this workflow.

Test with meaningful project and thread data. Read the shared
[SQLite fixture reference](../test-t3-app/references/sqlite-fixtures.md) only
when inspecting or seeding SQLite. Stop the test server before fixture writes.

## Launch T3 Code Dev

From the checkout being tested on the selected device host, run:

```bash
vp run mobile:install <ios|android> <device-id>
```

This installs the dev client for the checkout's native fingerprint: from the
device, the local cache, or the shared cache (needs its login) in seconds. When
none has it and this machine cannot build (no Xcode or Android SDK), it copies
the client over SSH from the cache of the host in `T3_NATIVE_CLIENT_BUILD_HOST`
(about a minute), and builds it there from this checkout, local edits included,
only when that cache misses too. Otherwise it builds here (5-15 minutes, logged
to the file it names). The device id may be omitted when exactly one device is booted. It
prints one JSON line; on failure it names the next command. Mobile verification
includes that step unless the user prohibits it.

For a device you opened through `device_open` (a remote host, device pool, or
cloud), pass its bound `agent-device` command:

```bash
vp run mobile:install <ios|android> --agent-device "$agent_device_command" \
  [--metro <url>] [--abi arm64-v8a]
```

`device_open` boots the device without starting an app session, so the bound
launcher supplies the explicit device selector (`--platform`, `--udid`/`--serial`,
`--config`, `--session`) that `agent-device install` needs on a fresh device. If
you invoke without `--agent-device`, pass the device ID alongside `--session`
and `--config`: `vp run mobile:install <ios|android> <device-id> --session <s>
--config <file>` from the directory you opened the session in. Without
`--config`, a device pool's gateway refuses the install, wrongly saying
agent-device is too old. It installs the cached build into that target
(`--abi arm64-v8a` for an ARM Android device; pool Android emulators are x86_64,
the default; `--metro <url>` also opens it against Metro). Without a cached
build for this checkout it copies or builds one first, as above (or fails fast
if this machine lacks the platform SDK and has no build host), which can outlast
a lease, so run
`vp run mobile:install <ios|android> --prepare` (with the same `--abi`) before
you open the device.

For the Nitro UI client (`apps/mobile-nitro`), add `--app nitro` to the same
commands instead of building it with Xcode or Gradle. It installs
`com.t3tools.nitrotrial.dev` (Android: `com.t3tools.nitrotrial`); run
`vp run start` in `apps/mobile-nitro` and pass the dev server as launch
arguments: `-NitroUIDevServerURL <url>` on iOS, `--es NitroUIDevServerURL <url>`
on Android (`--metro <url>` does this for a session).

Start `vp run dev:client` from `apps/mobile`, or reuse a healthy Metro belonging
to this checkout (on a remote host, set `REACT_NATIVE_PACKAGER_HOSTNAME` to a
host address reachable from the device, such as this machine's Tailscale IP).
Pass `--metro http://<host>:<port>` to `vp run mobile:install`, or open the dev
client directly with the bound launcher:

```bash
"$agent_device_command" open com.nostreka.ai.dev --relaunch \
  --metro-host <host> --metro-port <port> \
  --launch-url "nostreka-dev://expo-development-client/?url=http%3A%2F%2F<host>%3A<port>&disableOnboarding=1&disableFab=1&disableAutoLaunch=1"
```

Using `--launch-url` instead of a positional URL lets `agent-device` accept
iOS's "Open in 'Nostreka Dev'?" confirmation prompt automatically on a fresh
simulator, and the SDK 58 dev-client query flags keep developer chrome out of
screenshots and taps. The device must be able to reach both Metro and the
isolated backend.

## Pair and verify

Use the helper from the repository root, with the returned executable and target
arguments stored in `agent_device_command` and the Bash array
`agent_device_target_args`:

```bash
.agents/skills/test-t3-mobile/scripts/pair-client.sh \
  <server-port> <base-dir> <device-reachable-backend-origin> \
  "$agent_device_command" "${agent_device_target_args[@]}"
```

It issues a fresh credential and opens T3 Code Dev's existing pairing route
through AgentDevice. For a backend on the device host, use
`http://127.0.0.1:<server-port>` on iOS or `http://10.0.2.2:<server-port>`
on Android. For a remote backend, use its reachable origin.

Confirm the intended projects appear, exercise the affected flow, and capture
evidence. Actually inspect the screenshots (`device_screenshot`) as a user using
the feature—check layout, visual hierarchy, touch ergonomics, and flow—and
iterate on anything that feels off until you are satisfied before handing back.
Retain the app and environment while iterating. At teardown, remove
the disposable connection, close the AgentDevice session, call `device_close`,
and stop only your backend and Metro processes.

## Accessibility audit

For mobile UI changes, run the local `mobile:audit` CLI on the touched screens
with the session's AgentDevice launcher:

```bash
vp run mobile:audit capture --platform <ios|android> --screen <name> \
  --out /tmp/mobile-audit/after --agent-device "$agent_device_command" \
  -- "${agent_device_target_args[@]}"

# Compare against a base capture (exits non-zero on regressions):
vp run mobile:audit compare --before /tmp/mobile-audit/before \
  --after /tmp/mobile-audit/after --out /tmp/mobile-audit/diff \
  --fail-on-regression

# Or annotate a single capture when there is no baseline:
vp run mobile:audit report --dir /tmp/mobile-audit/after \
  --out /tmp/mobile-audit/report
```

Summarize any regressions and what you could not verify. Keep generated audit
files out of the repository.
