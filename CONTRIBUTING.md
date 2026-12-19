# Contributing to Nostreka Mobile

Nostreka Mobile is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code) maintained as part of the [Nostreka](https://github.com/nostreka) ecosystem.

## Before opening a pull request

- **Keep changes focused.** One PR should solve one problem (bug fix, Seszat/Connect compatibility improvement, or focused polish).
- **Discuss larger ideas first.** Open a thread in [Nostreka Discussions](https://github.com/nostreka/nostreka/discussions) before implementing new features or architecture changes.
- **Respect licenses and trademarks.** Keep upstream MIT copyright notices intact and never add or distribute T3 Tools branding in Nostreka builds. See [TRADEMARK.md](./TRADEMARK.md).

## Local workflow

See [`apps/mobile/README.md`](./apps/mobile/README.md) to build and run the Expo / React Native client locally.

Before pushing changes:

1. Run focused unit tests for the files you changed (for example `vp test run <file>` or `vp run test` inside `apps/mobile`).
2. Run `vp run check:changed` from the repository root when modifying TypeScript code.
3. For UI changes, verify the rendered flow on an iOS simulator, Android emulator, or device and describe what you tested in the PR body.
