<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./apps/mobile/assets/splash/welcome-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./apps/mobile/assets/splash/welcome-light.png" />
    <img src="./apps/mobile/assets/splash/welcome-light.png" height="44" alt="Nostreka AI" />
  </picture>
</p>

<h1 align="center">Nostreka Mobile</h1>

<p align="center">Mobile client for Nostreka AI and Seszat hosts (Expo / React Native).</p>

<p align="center">
  <a href="https://nostreka.com/">nostreka.com</a> ·
  <a href="https://github.com/nostreka/nostreka">Desktop browser</a> ·
  <a href="./apps/mobile/README.md">Build from source</a> ·
  <a href="https://github.com/nostreka/nostreka/discussions">Discussions</a> ·
  <a href="./LICENSE">MIT</a>
</p>

> **Unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code).** Nostreka Mobile is developed independently by Nostreka under the [MIT License](./LICENSE). T3 Tools, Inc. is not affiliated with Nostreka and does not endorse, sponsor or maintain this fork.
>
> If you are looking for the official T3 Code mobile apps, visit [t3.codes](https://t3.codes).

## What it does

Nostreka Mobile connects your phone to your [Nostreka AI](https://github.com/nostreka/nostreka) and [Seszat](https://github.com/nostreka/seszat) hosts so you can follow running agents, answer approvals and talk to Tet away from your desk.

- **Nostreka Connect and direct pairing.** Pair hosts through an end-to-end encrypted [Nostreka Connect](https://github.com/nostreka/connect) server with Keychain-backed credentials, or connect directly to a Seszat host.
- **Tet and project-less threads.** Open your personal Tet conversation or start new agent threads without attaching a repository first.
- **Chat and Pro views.** Switch between a clean conversation view and detailed work logs, diffs and locations on the same thread.
- **Offline reading window.** Browse recent conversation state while disconnected.

## Build from source

This repository is a fork of the T3 Code monorepo focused on the Expo / React Native client in [`apps/mobile`](./apps/mobile).

See [`apps/mobile/README.md`](./apps/mobile/README.md) for prerequisites, app variants (`Nostreka Dev`, `Nostreka Preview`, `Nostreka`), local iOS/Android builds and tests.

To set up the desktop browser or a local/remote host, see [nostreka/nostreka](https://github.com/nostreka/nostreka) and [HOST.md](https://github.com/nostreka/nostreka/blob/main/HOST.md).

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request. General ideas and questions belong in [Nostreka Discussions](https://github.com/nostreka/nostreka/discussions).

## License and trademarks

- **Source code:** Licensed under the [MIT License](./LICENSE), Copyright (c) 2026 T3 Tools Inc., with modifications by Nostreka contributors. Keep [`LICENSE`](./LICENSE) with redistributions.
- **Trademarks:** The MIT license applies only to source code. **T3 Code**, **T3 Connect** and **T3 Tools** are trademarks of T3 Tools, Inc. **Nostreka** and the Nostreka diamond mark are trademarks of Kacper Bąk. See [TRADEMARK.md](./TRADEMARK.md).
