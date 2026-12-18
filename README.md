<!-- coldwave-brand -->
<p align="center">
  <img src="public/coldwave-mark.svg" alt="" width="64" height="64">
</p>
<!-- /coldwave-brand -->

<!-- coldwave:fork:start -->

# Coldwave: the editor

The editor for [Coldwave](https://coldwave.sh), a game engine for 2D and 3D where every run
replays. Open a game, play it inside the window, step it, read and change its things and their
parts while it runs, edit its Luau or C# scripts, and work on it with a coding agent that sees
the same game you do. It is a modified version of [OpenIDEA](https://github.com/l0ng-ai/openidea),
under the same Apache-2.0 licence.
<!-- coldwave:fork:end -->

<!-- coldwave:upstream:start -->

**Synced to upstream:** [OpenIDEA](https://github.com/l0ng-ai/openidea) at commit
[`ba880dac0`](https://github.com/l0ng-ai/openidea/commit/ba880dac06a921162ae71c0f402c3655096bb1c2) of 2026-11-28. What upstream has changed
since: [ba880dac0...main](https://github.com/l0ng-ai/openidea/compare/ba880dac06a921162ae71c0f402c3655096bb1c2...main), or
`git fetch https://github.com/l0ng-ai/openidea main && git log --oneline ba880dac06a921162ae71c0f402c3655096bb1c2..FETCH_HEAD`.
`./coldwave import-accept` writes this paragraph from `.coldwave/upstream-import.json` when it
records a new baseline.
<!-- coldwave:upstream:end -->

## What works today, and what does not

Works, on macOS on Apple silicon, built from source:

- **A start screen** with the engine's finished games to begin from, and the games already on
  your computer. Pick one, name it, and it plays.
- **The game in the window**, played by the engine itself: pause, step, a timeline you scrub
  through the recorded run, and the game's test and its replay checksum.
- **The inspector**: the things in the game and their parts, read from the running engine and
  changed live, with the reason a value is what it is.
- **Code**: Luau and C# scripts with the editor's navigation and debugger; a saved script is
  swapped into the running game.
- **Agents**: a coding agent you already use joins the same running game through the engine's
  tools, and its changes are shown and tested like yours.
- **Export** to the desktop, the web and phones, through the engine.

Not yet:

- **No download.** There is no signed release yet: you build the app yourself, with one command
  (below). It updates nothing by itself.
- **Only macOS on Apple silicon has been run.** Linux and Windows are unproven: the editor
  has never been built or tested there. If you try one, please
  [open an issue](https://github.com/Coldwave-Engine/coldwave-editor/issues) saying what happened.
- **It follows the engine.** The editor is tested against one pinned engine build, older than
  the engine's main line; what the engine added since may not show here yet.
- Many of upstream's general tools (the data tool, notebooks, the browser and others) are in
  the tree but not started in a game's window.

## Install

You need Git, Node 22.18 or later with pnpm, Rust with Tauri's
[prerequisites](https://v2.tauri.app/start/prerequisites/), Python 3.9 or later, and the
engine's `frost` command ([install the engine](https://coldwave.sh/start/install)).

```sh
git clone https://github.com/Coldwave-Engine/coldwave-editor
cd coldwave-editor
./coldwave install
pnpm tauri dev
```

Use `./coldwave install`, not `pnpm install`: it installs exactly what the lockfile pins with
the pnpm you have. The first build takes a while; later starts are quick. If the editor finds
no engine, it says so and lets you choose the `frost` file.

To make the app itself, with an engine release inside it (its `frost`, its players and its
templates), give the build the engine's release archive, `coldwave-VERSION-macos-arm64.tar.gz`
with its `.sha256` beside it:

```sh
pnpm release:build --engine coldwave-VERSION-macos-arm64.tar.gz --bundles app,dmg
```

It writes `Coldwave.app` and a disk image under `target/release/bundle/`, signed for the Mac
that built it; it needs nothing else installed to make, play and export a game. Building it
takes 20 to 45 minutes the first time. How a release for other people is signed and
notarised is in [docs/fork/release.md](docs/fork/release.md).

## Your first game in five minutes

1. Start the editor. Skip the short setup window, or tick the tools you use.
2. On the start screen, pick a finished game (the two-player paddle game, say), name it and
   press **Make it and play**. It plays in the middle of the window.
3. Open its script from the game's files, change a number (a speed, a size) and save: the game
   takes the change without restarting.
4. Scrub the timeline back and play again: the recorded run replays to the same checksum, so
   you see exactly what your change did.

The engine's guides go further: [your first game](https://coldwave.sh/start/first-game),
[the editor](https://coldwave.sh/editor/), [opening and starting a game](https://coldwave.sh/editor/open),
[playing and stepping](https://coldwave.sh/editor/play) and [working with an
agent](https://coldwave.sh/editor/agents).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md). `scripts/verify --fast`
is what a commit must pass and `scripts/verify` what a push must; there is no hosted run.
[FORK.md](FORK.md) explains how upstream's changes are taken in, and
[docs/fork/](docs/fork/) how each part of ours works.

## Attribution and licence

Coldwave's editor is based on [OpenIDEA](https://github.com/l0ng-ai/openidea). We keep the
original authors' copyright, [licence](LICENSE) (Apache-2.0) and required notices. It is a
modified version: [NOTICE](NOTICE) says what we changed, and
[docs/fork/seams.md](docs/fork/seams.md) lists each of upstream's files we changed and why.
Upstream's benchmarks, releases and community resources belong to that project. Internal
protocol identifiers and compatibility names may keep the upstream name.

Bundled third-party assets are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
The engine has its own licence, in its repository.
