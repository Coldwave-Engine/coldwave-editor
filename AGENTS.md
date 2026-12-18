# Coldwave: the editor's guide for agents

This repository is the editor of the Coldwave game engine: a desktop app (Rust, Tauri 2,
TypeScript) in which a person makes a game, plays it, steps it and talks to an agent about it.
It is built on an upstream workbench that we keep importing, so most files here are upstream's
and stay as upstream wrote them. What makes it Coldwave lives in files of our own and reaches
upstream's through a short list of recorded seams.

The rule the editor is built on: the editor is the engine for the person using it. It shows
what the engine answers and never a number the engine did not give.

## What is ours

- `src/features/studio` (the game's window), `src/features/start` (the start screen),
  `src/features/engine` (settings and the feature list), `src/workbench/chromeFilter.ts`
  (what a layout of ours hides or rewords in upstream's chrome), `src/styles/kit.css` and
  `src/ui/kit` (the look).
- `crates/ide-engine` and `crates/ide-host/src/ops/engine.rs`: the one door to the engine.
  Every command to the engine goes through it, with its entry of allowed reads and writes.
- `src-tauri/src/coldwave_menu.rs`, `window_fit.rs`, `full_screen_paint.rs`: the native menu and the window.
- `scripts/fork_*.py` and `./coldwave`: the fork tool (branding, imports, install).
  `scripts/verify`: the gate. `docs/fork/`: how each of these works. `FORK.md`: the record of
  what differs from upstream and why.
- The game on a phone (`src/features/studio/phone*.ts`, `crates/ide-engine/src/phone*.rs`,
  `crates/ide-host/src/ops/engine/phone.rs`) and its agent tools `phone_*` (`crates/ide-host/src/mcp/phone.rs`):
  `docs/fork/phone.md` says what a person and an agent can do and the rule for an agent's touch.
- `.github/workflows/`, this guide, `.agents/skills/` and everything under `docs/` are ours
  too: an import keeps them as they are (`KEPT_OURS` in `scripts/fork_seams.py`). Upstream's
  community files and its documentation site are not in this repository, and the same list
  keeps them out.

Everything else is upstream's: `crates/ide-*` (one domain each, shared types in `ide-core`),
`src-tauri/` (glue only), `src/platform/`, `src/workbench/`, `src/ui/`, `src/features/<name>/`,
`languages/`, `plugins/`, `wit/` and `e2e/`.

## Setting up a worktree

    ./coldwave install --offline      the packages the lockfile pins, from the machine's store
    git config core.hooksPath .githooks
    git config verify.frost <path to the pinned engine's tool>

- Install with `./coldwave install`, never with pnpm directly. Upstream writes the lockfile
  with pnpm 11, and pnpm 10 refuses a frozen install of it with
  a mismatch that reads like a broken lockfile. The tool runs the same frozen install
  against the file as the older pnpm reads it and puts the file back byte for byte.
  Never a non-frozen install: it would rewrite the lockfile.
- `pnpm tauri dev` runs the app from a worktree; `pnpm dev:status` names its ports.

## Upstream's files, seams and frozen files

- Do not edit an upstream file to get something done. Put the work in a file of ours and
  reach in through the smallest seam: one read of `chromeFilter`, one call into our file.
  A layout of ours is active in every folder: a game has its own, and a folder that is not a
  game is the plain editor, our filter over upstream's chrome (`PLAIN` in
  `src/features/studio/layout.ts`: the project, the branch, a short list of windows, the
  editor's own status). Upstream's whole chrome is drawn there only for a person who ticked "Show every tool of
  the editor underneath" in the engine's settings; the whole browser run's second project sets that
  same setting. Never change an upstream test to make room.
- A new seam is recorded in the same commit, in `SHARED_CONTRACTS` (`scripts/fork_seams.py`)
  and as a row of `docs/fork/seams.md`, with the check that proves it still holds.
  The gate holds it: an upstream file whose text differs from upstream's after the branding
  step, with no seam row, fails `scripts/test_fork_differs.py` (`python3 scripts/fork_differs.py`
  names the file). The list of older such files, `.coldwave/differs.txt`, only shrinks; never add to it.
- Wording in upstream's files is changed by a branding rule (`scripts/fork_branding.py`; its
  tables of words are `scripts/fork_words.py`), never by hand. `./coldwave branding --check` says whether the tree is current.
- Generated files are regenerated, never edited or merged by hand: `src/bindings.ts`
  (`pnpm gen:bindings`) and `src-tauri/tests/commands.snap`.
- Some upstream files are frozen while an import lands through them. A maintainer names them;
  if your work needs one, stop and ask.
- Do not edit `.github/workflows/`. Install nothing new and download nothing unless a
  maintainer said so.

## The code's own rules

- Positions between the app and its backend are lines from 0 and UTF-16 columns.
- A command is declared once, on its implementation; adapters and bindings are derived.
  It returns `IdeResult<T>`. Long work never blocks the UI thread or a command thread and
  honours cancellation.
- Features do not import each other: they meet through actions, contributions and services.
  Everything a person can do is an action with a stable id, so menu, key and palette run the
  same thing (`src/features/studio/actionParity.test.ts` holds this for ours).
- Styles are CSS Modules and tokens, no colour literals in components. Icons are inline SVG,
  never emoji. Real buttons and inputs, an `aria-label` on a button that is only an icon.
- Every string a person reads goes through the text catalog, in both
  `src/platform/locales/text/en.json` and `zh.json`.
- A source file of ours has fewer than 1,000 lines; the fast gate checks it and
  `docs/fork/verify.md` says which files are ours. A file listed in `scripts/lengths.py` with
  a ceiling may only shrink: a new test goes in a new file, and a long file is split by what
  its parts are for, not at a line number. Leave the numbers alone when your file shrinks:
  whoever lands runs `python3 scripts/lengths.py --lower` afterwards.

## Words

The product is Coldwave. In anything a person reads say "the editor" (never IDE), "the
engine" (never the name of its command, except a command line shown as one), "thing" (never
entity) and "part" (never component). No other product's or company's name, and no earlier
name of this one, in files, tests, comments or commit messages: write "upstream". Upstream's
identifiers stay where code needs them.

## Checking a change

    scripts/verify --fast     before every commit: format, lint, types, branding, our unit tests
    scripts/verify            the gate; scripts/verify --all adds the whole unit suite
    scripts/verify --whole    every browser test against e2e/known-red.json (at an import; nothing runs it by itself)

`docs/fork/verify.md` lists what the gate checks, what it does not, and the tests of
upstream's that are known to fail. The engine the tests run against is the pinned build
r556 (`0.5.0 r556 (commit 72e3d52d8764, source c6147a1ccfceb6c5)`) that `git config verify.frost` names.

- A change comes with its tests: unit tests for the model and, for something a person sees,
  one browser test in `e2e/` that fails without the change. No retry to hide a race.
- Run one unit file with `pnpm exec vitest run <path>` (`pnpm test -- <path>` runs them all).
- Run browser tests on a port of your own (the variable is named in `docs/fork/verify.md`)
  with `--retries 0`. A run starts its own server, stops if the port is taken, and has two
  workers: more make every test start slower; `COLDWAVE_E2E_WORKERS` asks for another number.
- Pass `CARGO_INCREMENTAL=0` to every cargo command. A build's output is large: keep one
  profile, one target directory per worktree, and delete what you no longer need.
- Look at the real thing. What a person sees is checked by running it and looking at it,
  dark and light.

## Skills

Shared skills live in `.agents/skills/` (`.claude/skills/` links to them): `verify` drives
the running app and captures screenshot evidence, `issue-fix` takes an issue from
reproduction to one change, `eval` takes a failing code-intelligence eval to a fix with
numbers before and after. Do not use Impeccable or its related skills in this repository,
including globally installed copies.

## Handing a tip to a maintainer

Work in a worktree of your own, never in another agent's. Never push: a maintainer runs the
gate in a clean checkout and pushes.

1. Commit in small whole steps. The message says in plain sentences what a person can now
   do, and its numbers are counted, not remembered: it cannot be changed once it has landed.
2. Do not run the full gate yourself. Run `scripts/verify --fast`, lint, the type check and
   the focused tests of what you touched.
3. Rebase on `origin/main` just before you send; rebase, never reset. Read
   `git diff --stat origin/main...TIP`: every file in it is one you meant to change.
4. If a person sees the change, it needs a fidelity line first (below).
5. Send a maintainer the branch and tip, what a person can now do, exactly what you ran and
   what you did not verify, the file list, the files you share with other agents, and the
   fidelity line.

## Fidelity before landing

Nothing a person sees lands without a verdict on pictures shot from the tip itself: the
window at 1442 by 862, dark and light, in each state the design's frame shows. The reviewer
answers "exact" or lists the differences; fix them or have each one accepted with its reason.
The tip's message carries the line, and a line belongs to the tip it was given for: after a
rebase that moves what a person sees, the pictures are shot again. An import of upstream
brings nothing a person sees; its pictures before and after are the same, or it says which
are not.

## On a shared machine

When several agents share a machine, long commands run in the background, one heavy job at a
time. Stop only processes you started, by pid, never by a process
name. Never use a bare `git stash`. Ask before anything that needs more than a few gigabytes.

A running app's bridge port is its own and changes: read it from `pnpm dev:status` in the
same command that uses it, and never send to a port you did not read from your own instance.
Never run the `dogfood:*` package scripts: they build a second app that shares the installed
app's identifier and settings.
