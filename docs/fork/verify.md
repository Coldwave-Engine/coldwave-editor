# The gate: how a change is verified

There is no hosted run of our checks (a cost decision by the maintainers). A change is verified
on the contributor's machine by one script, and a maintainer runs the same script again
before pushing.

    scripts/verify            the gate (about two minutes)
    scripts/verify --fast     the part that fits before a commit (under 20 seconds)
    scripts/verify --all      the gate with the whole unit suite (about four minutes)
    scripts/verify --whole    every browser test, upstream's and ours (most of an hour)

Turn the hooks on once per clone:

    git config core.hooksPath .githooks

`.githooks/pre-commit` runs upstream's own staged-file fixes (`pnpm lint-staged`, which
upstream wires through simple-git-hooks) and then the fast part; `.githooks/pre-push`
runs the gate. The hooks are versioned files, so everyone runs the same ones.

Nothing may write them. simple-git-hooks' own install step writes git's hooks, and here those
are `.githooks/`: on 7 Dec 2026 a full gate's first `pnpm` command, finding the packages not
as the lockfile says, installed them first (pnpm does that before a script), the step ran,
`pre-commit` became upstream's and `pre-push` was gone, so the next push would have run no
gate. `pnpm-workspace.yaml` now allows that package no install step (a seam row), and every
mode of the gate ends with "git hooks as committed": it fails when `.githooks/` is not as the
commit has it (as the index has it, for `--fast` before a commit), naming each file.

## What it checks

| Check                                                                                                                                                                         | Fast | Gate |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---- |
| Format, lint, typecheck, unused code                                                                                                                                          | yes  | yes  |
| The branding check of the fork tool                                                                                                                                           | yes  | yes  |
| Public: no machine path, private address, issue of the tracker or name on the local list (`~/.config/coldwave/private-names`), `scripts/public`                               | yes  | yes  |
| Lengths: no source file of ours at 1,000 lines or more (below)                                                                                                                | yes  | yes  |
| Browser specs: every spec file of ours is in the gate's list or named beside it with a reason (below)                                                                         | yes  | yes  |
| Unit tests of our folders (the game view, the start screen, the text catalogs, the keymap presets, the style rules)                                                           | yes  | yes  |
| The fork tool's own tests, and the gate's (`scripts/test_verify.py`)                                                                                                          |      | yes  |
| Rust format; clippy on the engine and host crates, warnings as errors                                                                                                         |      | yes  |
| The engine crate's tests, and the host's of what a conversation's agent joins the game by, against the real engine when its tool is found (`FROST_BIN`, or `frost` on `PATH`) |      | yes  |
| The language crate's tests (Luau's entry: its own mode, no Lua grammar, no Lua server)                                                                                        |      | yes  |
| The host's settings defaults the branding step writes (Sync with OS on in a fresh profile)                                                                                    |      | yes  |
| The app crate: its tests, and a check of it built as the app builds it (a test build hides a module the app lacks)                                                            |      | yes  |
| The production frontend build (`pnpm build`), with its check that the bundle runs on the oldest WebKit the app claims                                                         |      | yes  |
| Browser tests of the game view and the start screen                                                                                                                           |      | yes  |

The tests against the real engine need the engine's tool. The gate looks for it in
`FROST_BIN`, then in `git config verify.frost` (set it once per clone, so the hooks find it
too), then as `frost` on `PATH`. With none of them the gate fails. `FROST_BIN=none` skips those
tests on purpose, and the last lines of the run say they were skipped.

The browser tests answer as the pinned engine does: `PINNED_ENGINE` in `e2e/studioFixture.ts` is
what the pinned tool's `frost --version` says without the leading `frost `, and the dock names that release.
The pin is r556: `0.5.0 r556 (commit 72e3d52d8764, source c6147a1ccfceb6c5)`.
When the pin moves, set it to the new tool's `frost --version` in the same commit.
`python3 scripts/engine_pin.py --engine <engine checkout> --commit <commit>` moves it in one
command: it builds the engine's release with C# from that commit (or takes one already built,
`--release <folder>`), points `verify.frost` at it, makes the six recordings again, names the new
build wherever the old one was named, and runs the unit tests that read the recordings and the
engine crate's tests. It commits nothing; the gate is still the gate. `verify.frost` is shared by
every worktree of the clone, so run it when no gate of another branch is running.
The pinned tool is the engine's release with C# (its `scripts/release`, the folder whose name
ends in `-csharp`), with its `players/` folder beside `frost`, so an export copies the players
that came with it and builds nothing, and a game in C# plays as a Luau one does. Its
`frost --version` is the line of the release without C# followed by ` +csharp +dotnet`
(`PINNED_ENGINE` is the line without them); the app carries this one
(`pnpm release:build` takes the engine the gate names). A `frost`
built in a checkout builds its players from that checkout and refuses (E0517) once the
checkout moves on; `real_export` then fails with the pin named, as it must: it never passes
without exporting.

## Lengths

A source file of ours has fewer than 1,000 lines (`scripts/lengths.py`). Ours means tracked
and not in upstream's tree: the import tool writes upstream's paths into
`.coldwave/upstream-paths.txt` when a baseline is accepted, and `scripts/fork_ours.py` reads
them, so nobody keeps a list of our folders and a new file is checked wherever it is put.
Upstream's files are not checked: splitting one would meet every import. Source is code and
style sheets; fixtures, lockfiles, catalogs and prose are not counted.

The files that were at or over the limit when the rule came (25 Nov 2026) are listed in
`CEILINGS` with the size they had and who splits them. A listed file may shrink and may not
grow; when it is under 1,000 lines it comes off the list in the same commit, and the check
says so. Nothing is added to the list. The gate's line for the check says how many files are
still over and by how many lines in all, so the number is seen going down.

A ceiling stays where it was when its file shrinks, so the room the file left could be
filled again. `python3 scripts/lengths.py --lower` closes it: it rewrites every ceiling above
its file down to the file's lines, takes off the entries whose file is under the limit or
gone, and prints each change. Whoever lands runs it after a landing and commits the result
alone; a tip does not touch the numbers, so two tips that shrink one file never meet on one.
A file over its ceiling is left as it is and named: the check fails on it. Without the word,
`python3 scripts/lengths.py` prints the check's line.

When the check names your file it says what to do instead: a new test goes in a new file
beside the long one, and code moves out to a new module by what its parts are for, not at a
line number. "Carried, no owner" in the list marks code that came with the tree `main` began
from: upstream does not have it and nobody here works on it.

## Which browser specs the gate runs

The gate's browser stage runs the spec files named in `BROWSER` in `scripts/verify`; the list is
written by hand. So that a spec of ours cannot stay outside it unnoticed (two did until 25 Nov
2026), the fast gate checks that every spec file in `e2e/` that is not upstream's is either in
`BROWSER` or in `NOT_IN_THE_GATE` beside it, where each file has its reason. A new spec in
neither fails the check with a sentence saying where to add it. Today the second list holds the
twelve spec files carried with the tree `main` began from; the whole browser set runs them.

## Which unit tests the gate runs

The same holds for unit tests. The gate's unit stage runs the folders and files named in `OURS`;
`--all` runs every test there is. The fast gate checks that every test file under `src/` that is
not upstream's is under an entry of `OURS` or named in `UNITS_NOT_IN_THE_GATE`. Fifteen test files
our own commits had added, among them the engine's settings and the list of tools Coldwave does
not start, were run by `--all` alone until 26 Nov 2026. The second list holds the 132 test files
carried with the tree `main` began from, and only shrinks.

## From a hook, and with other checkouts on the machine

Git points a hook at its repository through variables (`GIT_DIR`, `GIT_INDEX_FILE` and
the rest of `git rev-parse --local-env-vars`). A check that runs git somewhere else, such
as the fork tool's tests with their throwaway repositories, then works on the real
repository instead: before this was closed it committed test fixtures onto a branch and set
`core.bare` on a checkout. So the hooks and `scripts/verify` drop those variables before
anything runs, the fork tool's tests refuse to start while one is set, and
`scripts/test_verify.py` calls the gate from a real hook of a throwaway repository to hold
that in place. Do not export `GIT_DIR` or `GIT_WORK_TREE` to run the gate.

Left as upstream has it, Playwright reuses a server it finds on its port, so two checkouts
testing on one port test each other's code. Here a run does not: `playwright.config.ts`
starts its own server and stops when the port is taken (`COLDWAVE_E2E_REUSE=1` reuses a
server you started yourself). The gate gives the browser tests a port that follows from the
checkout's path and, if something already listens there, the next free one; the server is
always the one this run started. The variable that carries it, `OPENIDEA_E2E_PORT`, is
upstream's name in upstream's `playwright.config.ts`; the gate sets it, nobody has to.

A browser run has two workers, with or without `CI`. Every test loads the page in a fresh
browser, and a page asks the one dev server for about 3,000 modules: measured on a loaded
machine, a test's start took 1.4 s with one worker and 5 to 7 s with seven, and on a server
that had just started the first seven tests of a run all ran out of their 30 s.
`COLDWAVE_E2E_WORKERS` asks for another number. The gate's own browser stage asks for two
under `CI`; else for half the cores while the machine's load over the last minute is under its
core count, and for three when it is not (a maintainer's decision of 11 Dec 2026). With seven
on a crowded machine the pages starved each other: on 11 Dec a run of the stage at seven
workers passed whole at loads of 38 to 102 (15.5 minutes), and the next, as the load rose to
156, lost 28 tests in one stretch, most of them out of their 30 s while the workbench was
still loading, with the dev server answering in 0.1 s. At three workers the same stage passed
whole twice, at loads of 52 to 171 and of 34 to 131, in 19.6 and 16.8 minutes. Before the first test `e2e/warmStart.ts` loads one page and opens one stubbed game
with a long wait of its own, so the server's first compile is charged to no test. No test's
wait is lengthened for load: a test that needs longer than its 30 s on a warm server is
slow, and that is what its failure should say.

A spec that waits on time rather than on a signal passes on a quiet machine and fails in the
gate, where the load is often 60 to 80. Before sending a spec, run it as a busy machine runs it:
`COLDWAVE_E2E_THROTTLE=6` slows the workbench page's CPU six times once the workbench is up
(`e2e/throttle.ts`, Chrome's own throttle), for example
`COLDWAVE_E2E_THROTTLE=6 OPENIDEA_E2E_PORT=4796 CI=1 pnpm exec playwright test e2e/x.spec.ts --repeat-each 6 --workers 1`.
It is off by default and the gate never sets it. A spec that fails only so waits for the wrong
thing: make it wait for the signal (or fix the product), never lengthen its time.

## What it does not check

- **Windows, Linux and Intel Macs.** The gate runs on one kind of machine, macOS on Apple
  silicon. Nobody verifies the others.
- **Upstream's own suites in full**: the workspace's Rust tests beyond the two crates, the
  language smoke tests, the performance and code-intelligence runs. Run them by hand when
  a change reaches into those parts.
- **The real desktop app.** What a person sees is checked by driving the app and looking.

## The whole browser set, and the list of known red tests

The gate runs the browser tests of our own specs. Upstream's are some 330 files more, and the
whole set takes half an hour and more, so they are not part of the gate: `scripts/verify --whole` runs every
spec file and judges the result against `e2e/known-red.json`.

It is run at an import (FORK.md), and by hand when the list is to be checked; nothing runs it
by itself.

The set runs in two projects (`playwright.whole.config.ts`), and every spec file is in exactly
one of them:

- `chromium`: the editor as a person gets it.
- `every-tool`: the spec files named under `everyTool` in the list's file. They are upstream's
  tests of the tools Coldwave does not start (`LEFT_OUT` in `src/features/engine/features.ts`)
  and of the chrome a folder that is not a game does not draw. Their pages start with one
  thing in storage: the setting a person ticks in the engine's settings, "Show every tool of the
  editor underneath". It starts those tools, and a folder that is not a game then has upstream's
  whole chrome (`src/features/studio/layout.ts`). The run has no switch of its own, and a test
  holds that. So these tests keep testing code we carry and sync; listed as red they would
  test nothing.

Every other red test is an entry of the list, with its kind and its reason:

| Kind                               | What it means                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `ours, not explained`              | Red here, green on upstream's tree, cause not found. The work owed; these come first.                           |
| `ours, meant`                      | Red because of something we decided: a size of the frame, our themes' names, the start screen. The reason says. |
| `carried, a maintainer's decision` | The test, or the behaviour that fails it, came with the tree `main` began from.                                 |
| `upstream's own`                   | Red on upstream's own tree too. The entry names the commit it was seen red at.                                  |
| `unsteady`                         | Passes and fails without a change. It fails nobody; the reason gives the numbers when known.                    |

The list only shrinks. The judge (`scripts/known_red.py`) fails the run on a red test that is
not listed, on a listed test that passes (take it off), and on a listed test its spec file no
longer has. `scripts/test_known_red.py`, part of the gate, holds the number of entries of each
kind, so an entry cannot be added to make a red run pass. A number goes up in two cases only:
at an import, for a test the run on upstream's own tree shows red there (FORK.md, "Rules for
every import"); and for an unsteady test, one that is red in the whole run and green when its
file runs again alone on one worker, listed with both runs as its reason.
An entry whose cause is found moves to the kind its cause says, with the cause as its reason; the
sum of the numbers stays, and the same file holds it.
A new spec file that needs every tool is added to `everyTool`; a test that needs it only in
part stays in `chromium` with the rest of its file.

Two workers and no retry: the list was measured that way. More workers turn tests red that are
green alone, and a retry would hide a test that fails once.

## Known failures in upstream's unit suite

Four of upstream's tests fail in the state we imported: one in a file the fork has never
changed, three that read something the fork keeps its own (a workflow, the app's identifier).
(The spacing test was on this list; its gaps were ours, now tokens, and it runs in the gate's
style tests.) `scripts/verify --all` names them
and fails on any other failure; it also says when one of them starts to pass, so it can
come off the list.

| Test                                                                                                                                | What it says                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/features/plugins/views/frameDocumentBridge.test.ts`: cancels the iframe callback at the document deadline before resuming      | The test runs into its own five-second limit.                                                                                                                                                                 |
| `scripts/smoke-paths.test.ts`: runs every language when a file the frontend smoke loads changes                                     | The test reads the step of upstream's Language smoke workflow that picks the languages to run from the paths a change touches. Our workflow is started by hand and has no such step.                          |
| `scripts/smoke-paths.test.ts`: runs every language when a crate the smoke runs changes                                              | The same step is missing.                                                                                                                                                                                     |
| `scripts/dogfood.test.ts`: keeps the vanilla app identifier so settings, MCP, Skills and agent sessions are shared, without updates | The test expects upstream's identifier in the app's manifest. Ours is our own, and no test or script may name it (`src/features/studio/automation.test.ts`), so the expectation is left as upstream wrote it. |

Why the second and third fail has not been looked into. They are left failing and listed rather
than switched off: switching off a test of upstream's would hide it from the next import.
