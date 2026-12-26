# Nostreka Mobile

The phone app for Nostreka AI and Seszat hosts, built with Expo and React Native in `apps/mobile`. This repository is a fork of the [T3 Code](https://github.com/pingdotgg/t3code) monorepo, so it also holds upstream apps that Nostreka does not ship.

## Respect user agency

When designing or reviewing a feature, ask what concrete harm each restriction or repeated prompt prevents and whether a simpler safeguard would work as well. Consider the hundredth use as well as the first.

Give people safe defaults. Explain meaningful risks briefly, then honor their informed choice about their own data and how much to trust an agent. Keep that choice within the scope and duration they chose, make it easy to revoke, and protect other people’s rights.

## Change every client together

Nostreka Mobile is one of three Nostreka clients, next to the desktop browser and the web app in [nostreka/nostreka](https://github.com/nostreka/nostreka). Build a feature or fix for all of them in the same task, wherever it makes sense on that client. When you change something here that people also do on a computer, change it there too. Link the pull requests to each other, and if a client is left out, say why.

Some files are adapted copies from `nostreka/nostreka` or `nostreka/remote-tabs`, mostly in `apps/mobile/src/nostreka/connect` and `apps/mobile/src/nostreka/remote-tabs`. Their headers name the source file and commit. Fix a shared defect in both places and update the commit in the header.

## Where code lives

- `apps/mobile`: the app people install. Nostreka's own screens and logic are in `apps/mobile/src/nostreka`.
- `apps/mobile-nitro`: upstream's second mobile client. It shares `packages/client-runtime` with `apps/mobile`, so check that a shared change still works there.
- `packages/client-runtime`: connection and domain state shared by the clients.
- `packages/contracts`: this app's copy of the wire contracts. The server people run is [nostreka/seszat](https://github.com/nostreka/seszat). A contract change starts there, and the app must keep decoding what older servers send.
- `apps/server`, `apps/web`, `apps/desktop`, `apps/marketing`: upstream code. `apps/server` is useful as a local test backend. Don't build product changes in any of them: the server belongs in `nostreka/seszat`, the desktop browser and the web app in `nostreka/nostreka`.
- `.repos/`: vendored read-only references. Never edit or import from them. New worktrees leave them out: read via `git show HEAD:.repos/<path>` and `git grep <pattern> HEAD -- .repos`.

Upstream names such as `T3CODE_*`, `.t3` and `@t3tools/*` are still in use in the code. Text people see says Nostreka, never T3 Code (see [TRADEMARK.md](TRADEMARK.md)).

Read the matching doc before changing code in that area:

| Area                                | Read first                                                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Domain terms                        | [00_glossary.md](docs/internals/00_glossary.md)                                                                              |
| Connection and sync                 | [09_connection-runtime.md](docs/internals/09_connection-runtime.md)                                                          |
| Layout and navigation               | [11_mobile-layout.md](docs/internals/11_mobile-layout.md), [12_mobile-navigation.md](docs/internals/12_mobile-navigation.md) |
| Native modules, HMR, React Compiler | [13_mobile-development.md](docs/internals/13_mobile-development.md)                                                          |
| Translations and UI copy            | [14_i18n.md](docs/internals/14_i18n.md)                                                                                      |
| Tests                               | [15_testing.md](docs/internals/15_testing.md)                                                                                |
| Builds, variants and signing        | [apps/mobile/README.md](apps/mobile/README.md)                                                                               |

## Working safely

- **Worktree setup.** Reading and editing source needs no install. Before running anything that does, wait while `.t3/setup-running` names a live PID. Then, unless `.t3/setup-done` exists and `node_modules` is still in place, run `node scripts/setup-worktree.ts`. It is safe to rerun and waits for a live setup; a bare `vp i` does not.
- **Processes.** Never kill a process you found by matching a name, path or worktree string: your own agent process has this path in its arguments, and other dev servers run on the same machine. Kill only a PID you captured at spawn, or the owner of your port after confirming that its working directory is your worktree. Start Metro, servers and builds from your own shell so they end with your session.
- **Live data.** Never start a server against a live data directory or write to it: `~/.local/share/seszat/userdata` (Seszat) or `~/.t3/userdata` (T3 Code). Copy test data out of it, never symlink.

## Verifying

- Pull requests and pushes to `main` run CI (format, lint, typecheck, mobile i18n catalog check, and unit/React tests for `apps/mobile` and its core packages). Keep running local checks while working to catch problems early.
- While working, run `vp test run <files>` and `vp run check <paths>` (format, lint, types and the Effect rules). Plain `vp lint` and `vp check` fail because they don't load the Effect build of Oxlint.
- Before you push, run `vp run check:changed`. Mobile-only changes should pass cleanly. Changes that touch `packages/contracts` or `apps/server` also pull in upstream `apps/server`, which is not checked by CI and has pre-existing type errors from Seszat contract divergence; compare with `main`, fix what your change caused and name any pre-existing `apps/server` failures in the pull request.
- Translate new text in every catalog in `apps/mobile/src/i18n/translations` (`vp run i18n:generate` in `apps/mobile`, then `vp run i18n:check apps/mobile` in the root).
- Try a visible change in the running app with the `test-t3-mobile` skill, on iOS and Android where it can differ. Walk the flow as a person using it and fix what feels rough. Install the dev client with `vp run mobile:install <ios|android> [device-id]` instead of building it from scratch.
- Proof of a fix is not automatically a permanent test. [15_testing.md](docs/internals/15_testing.md) says which tests to keep; none is a valid answer.

## Pull requests

- Use a plain conventional title, such as `fix(mobile): keep a draft after reconnecting`.
- Describe the problem in a sentence or two, then the change. Under Verification, list what you checked and what you could not.
- Show visible changes with before and after images, and motion with a short video. Upload them to GitHub, never commit them.
- Open them against `nostreka/mobile`. `gh` may pick the upstream repository when a checkout has an `upstream` remote, so pass `-R nostreka/mobile`.

## Documentation

Most changes need none. `docs/internals/` is for decisions, constraints and traps the code can't show. `docs/user/` helps people use the app, without implementation details. When a documented fact changes, rewrite it instead of adding a second account. Keep plans, research notes and scratch files out of the repository.

## Code

- Client mutations use `createEnvironmentRpcCommand`, declare protected methods in `CLIENT_GUARDED_RPC_SCOPES`, and gate UI with `permissionAtom`. The server stays authoritative.
- Prefer inferred types, and avoid `any`.
- Comment only a constraint, external quirk or invariant the code can't show, in one to four lines (`t3code/no-low-value-comments` enforces this).
- React effects are only for synchronizing with external systems. Derive in render and act in handlers. Any remaining effect states its reason via `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- <why>`.
- No continuously repainting animations. They drain the battery.
