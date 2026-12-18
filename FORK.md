# Maintaining Coldwave

<!-- coldwave:upstream:start -->

**Synced to upstream:** [OpenIDEA](https://github.com/l0ng-ai/openidea) at commit
[`ba880dac0`](https://github.com/l0ng-ai/openidea/commit/ba880dac06a921162ae71c0f402c3655096bb1c2) of 2026-11-28. What upstream has changed
since: [ba880dac0...main](https://github.com/l0ng-ai/openidea/compare/ba880dac06a921162ae71c0f402c3655096bb1c2...main), or
`git fetch https://github.com/l0ng-ai/openidea main && git log --oneline ba880dac06a921162ae71c0f402c3655096bb1c2..FETCH_HEAD`.
`./coldwave import-accept` writes this paragraph from `.coldwave/upstream-import.json` when it
records a new baseline.
<!-- coldwave:upstream:end -->

Coldwave is a branded fork of OpenIDEA. The maintenance CLI needs **Python 3.9+
and Git**; Node, pnpm and Rust are needed only to build the editor. Run `./coldwave
--help` from the checkout, or use `python3 scripts/fork.py` in place of
`./coldwave` (on Windows, `py -3 scripts/fork.py`). It also works when invoked
by its absolute path from another directory.

The checkout command `./coldwave` maintains this fork. The installed shell
command `coldwave` opens the editor; install it from Coldwave’s Tools menu.
They have separate purposes and do not share command-line options.

## Commands

| Command                                              | What it does                                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `./coldwave branding --dry-run`                      | Lists files that need the Coldwave identity; writes nothing.                                                  |
| `./coldwave branding`                                | Applies the name, identity, app assets and theme; safe to repeat.                                             |
| `./coldwave branding --check`                        | Exits with code 1 if branding has drifted; useful in CI.                                                      |
| `./coldwave status`                                  | Shows the current branch, remotes, branding and pending sync.                                                 |
| `./coldwave doctor`                                  | Adds a report of the installed build prerequisites.                                                           |
| `./coldwave sync --dry-run`                          | Previews the sync using cached refs; no network or writes.                                                    |
| `./coldwave sync`                                    | Fetches `upstream/main` and prepares a branded merge on a review branch when the histories share an ancestor. |
| `./coldwave continue`                                | Reapplies branding after you resolve and stage merge conflicts.                                               |
| `./coldwave abort`                                   | Aborts the pending merge and returns to the starting branch.                                                  |
| `./coldwave source-import ...`                       | Prepares an isolated source import with explicit base/company/target SHAs; see the workflow below.            |
| `./coldwave import-autofix ...`                      | Deterministically resolves generated/lockfile, pure-branding, locale, capability and manifest conflicts.      |
| `./coldwave import-status/continue/abort/accept ...` | Inspects, resumes, abandons or explicitly accepts a source-import candidate.                                  |
| `./coldwave install [--offline]`                     | Installs what `pnpm-lock.yaml` pins, with pnpm 10 or 11; the lockfile stays upstream's.                       |
| `./coldwave drift [--markdown\|--json]`              | Measures what importing upstream now costs: commits, conflicts, our differences they touch, missing crates.   |

Upstream writes `pnpm-lock.yaml` with pnpm 11. With pnpm 10, `pnpm install --frozen-lockfile`
refuses it (`ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`: the two versions lay the patched packages
out differently), so install with `./coldwave install`: it runs the same frozen install
against the same file in the layout the machine's pnpm reads, and puts the file back.

`AGENTS.md`, `CLAUDE.md` (a link to it), the shared skills under `.agents/skills/` and their
links under `.claude/skills/` are this repository's own. Upstream took its copies out of its
repository after v0.1.51 and names the paths in its ignore file; an import neither removes ours
nor takes that part of the ignore file, because the four paths are in `KEPT_OURS`
(`scripts/fork_seams.py`) and a test of the tool reads the tree for them. They are edited
here like any file of ours.

`Cargo.lock` is upstream's with one crate held back, and an advisory open because of it:
upstream's v0.1.51 pins `cookie` 0.18.3 for RUSTSEC-2026-0594, and this lock keeps `cookie`
0.18.2 (two lines differ: the version and its checksum), because 0.18.3 is not in the
maintainers' crate cache and fetching a crate is a maintainer's decision. `tauri`, `tauri-runtime`
and `wry` use the crate, for the webview's cookies. When 0.18.3 may be fetched, take
upstream's two lines and delete this paragraph.

Upstream's own community files are not in this repository and an import leaves them out:
`.github/FUNDING.yml` and `.github/assets/` (its sponsor link and pictures),
`.github/ISSUE_TEMPLATE/` and `.github/pull_request_template.md`, `README.zh-CN.md` and
`README.tr.md`. They are listed in `KEPT_OURS` (`scripts/fork_seams.py`) beside the workflows.
Under `.github` there is nothing else but `tool-versions.env`, which the Language smoke
workflow reads; a test of the tool fails on any other file there, so a person decides what a
new one is.

Upstream's documentation site is not in this repository either: its pages in two languages
(`docs/en`, `docs/zh`), the site's `docs.json`, its pictures, style sheet and snippets. The
pages describe upstream's product under upstream's name and send a reader to upstream's
repository, nothing here builds or publishes them, and the app opens none of them. The whole
`docs/` folder is in `KEPT_OURS`: what is there is ours (`docs/fork`, how this repository's
tools work, and two working plans the public tree leaves out), and what upstream adds or
changes under it stays out.
A test of the tool fails on any other file under `docs/`. Three places of upstream's still
name the site and are left as upstream wrote them: `scripts/gen-plugin-catalog.ts` and the
package script `gen:plugin-catalog` that runs it, which read upstream's published plugin
list from the network and write one of the site's snippets; and that snippet's line in
`.oxfmtrc.json`. No workflow, hook or other script here runs it. Do not run it by hand: it
calls out, and with the folder gone it ends in an error at the write.

`rename` is an alias for `branding`. Package shortcuts: `pnpm fork:rename`,
`pnpm fork:sync`, `pnpm fork:test`. Run `python3 scripts/test_fork.py` to test
the maintenance workflow without installing JavaScript dependencies.

## First use

A clone needs the upstream remote once:

```sh
git remote add upstream https://github.com/l0ng-ai/openidea.git
```

Coldwave's `main` has its own history: it began as a source import of a tested
tree, not as a descendant of upstream commits. Upstream copyright and license
notices remain intact. The accepted upstream baseline is recorded in
`.coldwave/upstream-import.json`; bring in upstream changes with the explicit
source-import workflow below and do not force an unrelated-history merge.

Run `./coldwave branding`, review `git diff`, then commit the maintenance files
and branding together. Sync requires a clean working tree, including untracked
files. The CLI never stashes work, chooses conflict winners, commits, or pushes.

## The routine: one sync with upstream

Upstream lands about 150 commits a day. Take them in small steps, as often as the cadence
below says, and each one stays a morning's work. Everything here runs from a worktree of
`origin/main` of your own (`git worktree add --detach ../coldwave-editor-wt/<name> origin/main`),
never in the main checkout.

1. **Measure.** `./coldwave drift` fetches upstream's main and prints how many commits behind
   the accepted baseline is, how many files an import would conflict in, how many the tool
   settles, which ones a person resolves (by area, each named as a seam, a line of
   `.coldwave/differs.txt`, or nothing), and the crates the new `Cargo.lock` wants that this
   machine's cache lacks. `--markdown` prints the same as an issue's body; `--json` all of it;
   `--target SHA` measures one commit. It writes nothing but the fetched ref and takes about
   two minutes.
2. **Choose the target.** Upstream's main, unless drift names crates not in the cache: then the
   furthest commit it names that needs none (fetching a crate is a maintainer's decision; say
   which ones in the report). Above about 300 commits, step through upstream's release tags.
3. **Import.** With BASE the manifest's `acceptedUpstream`, COMPANY `origin/main`'s commit and
   TARGET the chosen one: `./coldwave source-import ... --dry-run`, then into
   `../coldwave-editor-wt/upstream-<target's 7>`, then `./coldwave import-autofix`. For each file
   left, `git checkout --conflict=diff3 -- <path>` shows the base between the two sides; keep
   what the seam row or the differs cause says is ours and take upstream's everything else.
   Where upstream moved code that carries a difference of ours, move the difference with it
   and give the new file a seam row in the same commit. Stage, `./coldwave import-continue`.
4. **Settle the tree.** `./coldwave branding`; the `postContinueCommands` the ledger names (the
   bindings with `cargo test --offline --manifest-path src-tauri/Cargo.toml --test
   export_bindings`, the JSON formatter); `./coldwave install` (it refuses an install that
   writes `.githooks/`); `cargo check --offline --workspace --all-targets`; `pnpm typecheck`;
   `pnpm lint`. Write `.coldwave/upstream-paths.txt` for the target (what import-accept will
   write) so the gate tells upstream's new files from ours, then commit the import through
   the hooks.
5. **Check.** `scripts/verify --all`, then upstream's browser tests on upstream's own tree at
   the target ("Rules for every import") and `scripts/verify --whole`; the registered surface
   and the gate's pictures before and after.
6. **Accept.** `./coldwave import-accept` with a receipt that names exactly what ran; commit the
   manifest; `python3 scripts/fork_differs.py` against the new baseline (upstream's own
   staged-file step in the commit hook can reformat a file of upstream's: give it a seam row or
   its text back); push the branch through the gate (`git push -u origin <branch>`). A maintainer
   lands it.

How often: measured from the baseline 521e00d07 on 7 Dec 2026, 150 commits of upstream (about a
day) conflict in 100 files of which a person resolves 32 (65 hunks); 1,000 commits (a week) in 302,
127 by hand (322 hunks); the 366 commits of the last import cost 76 by hand (175 hunks). The work
grows slower than the commits, but past a few hundred it is no longer a morning. Run `drift`
every working day and import when it names more than about 40 files by hand, or twice a week,
whichever comes first.

## Independent source-import baseline

`sync` requires a shared ancestor. With a cached upstream ref, `sync --dry-run`
refuses unrelated histories without fetching or writing. Actual `sync` checks the
fetched commit before creating a review branch, recovery ref or sync state. A
failed ancestry check is not a pending merge and cannot be resumed with `continue`.

The explicit-base `source-import` mode prepares an independent **source delta**.
It does not merge upstream history, create synthetic parents, fetch from the
network, rewrite authors, or push. Fetch and choose full immutable commits first.
The company commit must be the current clean checkout's HEAD; the upstream base
must be an ancestor of the upstream target. The initial known upstream baseline
is `c5d319c298a74016e1dfe53d96b62bc92315ded2`.

```sh
# Set these to reviewed, locally available full commit SHAs.
BASE=c5d319c298a74016e1dfe53d96b62bc92315ded2
COMPANY=$(git rev-parse HEAD)
TARGET=58950229049338377964123f3c9c8b6d1eaae3bc
CANDIDATE=/absolute/new/path/Coldwave-upstream-candidate
./coldwave source-import --base "$BASE" --company "$COMPANY" --target "$TARGET" --candidate "$CANDIDATE" --dry-run
./coldwave source-import --base "$BASE" --company "$COMPANY" --target "$TARGET" --candidate "$CANDIDATE"
```

Dry-run calculates the real three-way result in temporary storage and prints JSON;
it leaves source refs, index, worktree and the requested candidate path unchanged.
Actual import requires a new path outside the source checkout. It copies the exact
input object closures into a standalone Git repository, then uses
`merge-tree --merge-base=BASE COMPANY TARGET`. Its branch starts at COMPANY and
has no upstream parent. It never imports stale analytical trees or prior conflict
resolutions. Source main, local edits and other worktrees remain untouched.

The candidate contains clean changes staged and conflicts as actual index stages
1/2/3 plus the merge's working-file markers. A nonzero result with `phase=conflicted`
is a retained review candidate, not lost work. Its durable ledger is
`.git/coldwave-import/state.json`: exact inputs, Git version, candidate tree,
raw-output hash, conflict messages/stages, changed-file provenance and a complete
company-added-file preservation inventory. Git input/tree refs keep its object
closure alive; it does not rely on temporary alternates or the source checkout.

```sh
./coldwave import-status --candidate "$CANDIDATE"
# In the candidate, resolve conflicts individually and git add each resolution.
./coldwave import-continue --candidate "$CANDIDATE"
# In the candidate, run branding explicitly, review and stage its changes.
# Run the applicable checks in AGENTS.md, then make an ordinary company commit.
```

`import-continue` refuses unresolved or unstaged work and retains resolved edits.
Changed input refs, a moved branch or incompatible state fail closed. If initial
materialization was interrupted, inspect the retained files and ledger; abandon
that candidate and calculate into a fresh path rather than overwriting edits.
`import-abort --candidate "$CANDIDATE"` marks it abandoned and preserves all files,
resolutions, untracked notes, refs and objects. It does **not** reset or delete
anything; remove an abandoned candidate manually only after saving needed work.

Baseline acceptance is separate from merge preparation. After the reviewed
candidate has been committed and checked, supply a JSON verification receipt
with `status: "passed"`, `commit` equal to that exact candidate HEAD, and a
nonempty `checks` array naming the checks and results. The command cannot attest
that those checks ran; the reviewer owns the receipt and its evidence.

```sh
./coldwave import-accept --candidate "$CANDIDATE" --verification /absolute/verification.json
```

Acceptance requires a clean candidate and ordinary single-parent company commits.
If any company-added path was changed, moved or removed, it also requires
`--review-preservation /absolute/reviewed-paths.json`, a JSON array listing exactly
those paths after deliberate review. No conflict winner or deletion is silently
accepted. Acceptance stages two files and nothing else: the manifest
`.coldwave/upstream-import.json` and upstream's paths at the accepted baseline,
`.coldwave/upstream-paths.txt`. Review and commit them separately from the
candidate. The manifest records B/U/C, the reviewed company result
and tree, verification contents/hash and preservation acknowledgements. The path
list is one path a line: a tracked file that is not on it is ours
(`scripts/fork_ours.py`), which is how the gate's length check knows a file of ours
from one of upstream's between imports. It is generated and its first line says
so: never edit it, and the check stops when that line is gone. The next
import requires its committed `acceptedUpstream` as BASE and a company descendant
of its recorded result. Repeating an already accepted target is a no-op. The
baseline is never advanced just because merge-tree or tests happened to succeed.

Fetch the reviewed candidate branch back into the company checkout and integrate
using normal Git review/fast-forward rules. If company main moved during review,
reconcile that change explicitly; never reset shared main or force-push. Preserve
upstream copyright and license notices. Ordinary ancestry-based `sync` still
refuses unrelated histories; source import does not manufacture shared ancestry.

The `python3 scripts/test_fork.py` / `pnpm fork:test` entrypoint runs every fork tool
test. They are one file a subject: `test_fork.py` (the ancestry-based sync),
`test_fork_branding.py`, `test_fork_rules.py` (what this checkout must hold) and
`test_fork_import.py` (the source-import fixtures); `fixture_fork.py` builds the
repositories the first two work in. Run one file alone while working on its subject,
and put a new test in the file of its subject.

## Rules for every import

The committed `.coldwave/upstream-import.json` is the source of truth for the last
accepted upstream baseline. Advance it only with `import-accept` after exact-commit
validation and explicit preservation review; a successful merge or build alone is
not acceptance.

- Our tests assert our seams and behaviour, never upstream's look: a check of what upstream
  draws breaks at the next import that redraws it, as v0.1.55's dialogs without window dots did.
- Main has independent history: use the recorded base/company/target source import;
  do not merge unrelated histories or invent an upstream parent.
- Conflict resolution can preserve file names but change behavior. Inventory the
  fork-added files and IPC commands, then exercise their workflows. Review even
  text-clean changes at shared extension points.
- When upstream extracts a module, transfer fork behavior into the extracted files
  and keep the upstream split; record moved-file mappings before editing and never
  accept all of either side.
- Regenerate `src/bindings.ts` and the command snapshot from the combined backend;
  never choose a conflict side or edit generated types manually.
- When the plugin API version moves, root, SDK and released WIT snapshots must
  match, and older packaged components must still load against the new host. A
  matching version string proves nothing.
- Coalesce only identical text-catalog values. Different values and duplicates
  outside text catalogs remain errors.
- Keep protocol markers separate from display branding: a control marker renamed on
  one side only breaks the host/terminal agreement.
- New visible labels in upstream files need a branding rule and a
  failing-before/passing-after regression in `scripts/test_fork_branding.py`.
- Do not restore release paths upstream removed to make a textual merge easier.
- Run one heavy Rust job at a time and bound frontend workers. Native development,
  browser acceptance and unit tests use separate Vite caches.
- Run acceptance against a frozen candidate: source edits during a browser or
  native run can trigger hot reload and invalidate the result.
- When the candidate touches `ide-agent`, `ide-web` or shared agent entry types,
  also run `cargo test -p ide-tui -p ide-web -p ide-agent`, even when
  `crates/ide-tui` is text-clean in the import.
- One version, the editor's own. The app (`package.json`, `src-tauri/tauri.conf.json`), the
  Rust workspace and the terminal client carry Coldwave's version (0.5.0 from 10 Dec 2026;
  upstream's was 0.1.55), and only a release of ours moves it: `pnpm release:prepare
  <version>` sets all three places. An import keeps it (`import-autofix` keeps our `version`
  in the manifests; in `Cargo.toml` a conflict on the workspace's `version` line keeps ours).
  The terminal client reads the package's version, and a test in `crates/ide-tui` fails when
  the manifests disagree.
- Before anything of ours is judged, run upstream's browser tests on upstream's own tree at
  the commit being imported: a worktree of that commit with nothing of ours in it (when its
  `pnpm-lock.yaml` equals ours, a copy of our `node_modules` serves and nothing is installed).
  Ten minutes for the spec files our list names:

  ```sh
  # in the worktree of upstream's commit, on a port of its own
  CI=1 OPENIDEA_E2E_PORT=<port> PLAYWRIGHT_JSON_OUTPUT_NAME=<result.json> \
    pnpm exec playwright test $(python3 <our checkout>/scripts/known_red.py --specs) --retries 0 --reporter=list,json
  # in our checkout
  python3 scripts/known_red.py --upstream <result.json>
  ```

  Its first line is the number "red before anything of ours". It fails when an entry of
  `e2e/known-red.json` has the wrong kind for what that tree shows: called upstream's own and
  green there, called ours and red there. A test newly red on upstream's tree may then be
  listed as upstream's own, with that commit in its `upstream` field; at an import that
  is the only way the list grows. Then `scripts/verify --whole` on the candidate (docs/fork/verify.md).

- Record the exact tested commit and check results, then accept the baseline
  separately. Never reset shared main or force-push.

The importer automates preparation and validates acceptance inputs. It deliberately
does not auto-resolve semantic conflicts or claim that a supplied verification
receipt is proof that tests ran.

## Bringing in upstream changes

For forks with shared upstream ancestry, start on the branch you want to update, usually `main`:

```sh
git switch main
./coldwave status
./coldwave sync --dry-run
./coldwave sync
```

The CLI fetches only the requested branch, without importing upstream release
tags. It creates a `codex/sync-upstream-...` review branch and a recovery ref,
then runs a normal merge with `--no-ff --no-commit`. After a clean merge it
reapplies Coldwave branding and stages those changes. The starting branch
remains unchanged. A normal merge preserves both histories and allows future
syncs to use Git's merge ancestry.

Review and test before committing:

```sh
git diff --cached --stat
git diff --cached
./coldwave branding --check
python3 scripts/test_fork.py
# Run the applicable frontend / Rust / runtime checks from AGENTS.md.
git commit -m "chore: sync upstream and retain Coldwave branding"
```

Integrate the printed review branch yourself, or open a PR from it:

```sh
git switch main
git merge --ff-only codex/sync-upstream-<printed-suffix>
git push origin main
```

If `main` has moved, the fast-forward refuses safely. Merge or review the
divergence normally; do not force-push. Custom upstream targets are supported:
`./coldwave sync --remote upstream --branch release/example`.

## Conflicts and recovery

If Git reports conflicts, the CLI stops with a nonzero exit code and keeps the
merge open on its review branch. Resolve each file, stage it with `git add`,
then run `./coldwave continue`. That reapplies the branding and stages only
the files changed by the branding plan. Commit after reviewing and testing.

`./coldwave abort` runs `git merge --abort` and returns to the starting branch.
As with Git's abort, this discards conflict resolutions within that merge.
It retains the review branch and recovery ref, and never deletes untracked
files. If unrelated work prevents returning cleanly, save it and retry.

Sync metadata lives in this worktree's Git directory, not in tracked files.
Recovery refs remain available after a sync:

```sh
git for-each-ref refs/coldwave/backups
git switch -c recovered-work refs/coldwave/backups/<printed-suffix>
```

An unrelated merge, rebase, cherry-pick or detached HEAD must be resolved before
syncing. `status` and `doctor` do not fetch; their output is local evidence only.

## Branding boundaries

The branding plan lives in `scripts/fork_branding.py` and
`scripts/fork_visuals.py`; source artwork lives in `scripts/branding/`. The words it
changes are tables in `scripts/fork_words.py` (a new phrase is a row there), and
`scripts/fork_json.py` is how it sets a value in a JSON file without reformatting it.
Keep custom branding there so an upstream merge can reapply it consistently.
Only tracked source files in the defined scope are renamed. Review new upstream
entry points, schema changes and assets during every sync; conflicts still need
human decisions. A changed configuration shape fails before the rename writes
anything.

Coldwave has its own display name, bundle identity, V-mark artwork, and
orange and charcoal palette. macOS display metadata lives in
`src-tauri/Info.plist`; the branding plan reapplies it during upstream syncs. The original license and contributor credits remain intact.
The GUI Cargo target is `ColdwaveStudio`, so unbundled development runs use
`target/debug/ColdwaveStudio`; the name differs from the terminal client's `coldwave` binary by more than letter case, because both land in one target directory.
The Cargo package remains `openidea` and its library remains `openidea_lib`.
Tauri's packaged `mainBinaryName` stays `openidea`: `tauri build` renames the GUI
artifact for the existing bundled launcher and release packaging.
Internal backend executables, crate names, plugin/WIT namespaces, environment
variables, protocol headers, configuration formats and font names remain for
compatibility. The user-facing shell launcher and help use `coldwave`; its
wrapper still locates the existing internal executable. A debug build's identifier is `com.joydle.dev.coldwave.w<hash of the worktree path>` (upstream's hash, our prefix; the branding plan writes it in `src-tauri/src/dev.rs` and `scripts/dev-session.ts`). It deliberately does not start with the release identifier: `src/features/studio/automation.test.ts` holds that.
The identifiers began `com.bugthesystem.` until 8 Dec 2026; at the first start under `com.joydle.` the app carries over what the old one kept, folders and login keychain entries, once (`src-tauri/src/carry_over.rs`).
The README describes Coldwave and links to the original project, license and notices. Its small SVG mark works on light and dark backgrounds; the heading follows the viewer theme.

About (`src/features/app/ColdwaveAbout.tsx`, registered by one import line the branding plan
writes in `src/features/app/index.ts`; upstream's `AboutDialog.tsx` stays as it is, not
drawn) names Coldwave alone: what it is, the
editor's version and the engine's (asked of the `frost` in use), the platform and the
configuration folder. What the editor is built on is one link away, under
Acknowledgements: upstream's copyright and licence lines, the icon set's notice with its
non-affiliation sentence, and `NOTICE`, `THIRD_PARTY_LICENSES.md` and `LICENSE` whole,
read from this repository at build time. Keep those three files; the window has nothing
else to show. The branding plan also writes what the system shows of the bundle (the
description in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`,
and a copyright line that names the Coldwave contributors), the line under the name in
every catalog (`app.about.tagline`), and the four menu labels that called the app an IDE.
None of this is edited by hand: an import brings upstream's wording back, `./coldwave
branding` rewrites it, and `./coldwave branding --check` fails on any of these strings a
rule did not reach (a catalog upstream adds later, for one, until it has its line).

Automatic packaged updates and updater artifact creation are disabled until
Coldwave has its own signing key and release feed. Merely replacing the URL is
insufficient: the upstream Rust updater also appends its CNB mirror. Before
enabling fork releases, configure your own key/feed and remove that fallback.
Do not set `OPENIDEA_UPDATE_ENDPOINT` to an upstream feed for a Coldwave build.

The plugin marketplace is not asked by default either. Upstream gives the plugin host its
own published index, read a minute after start and then daily; the branding plan writes
`host.set_default_market_url(None)` in `src-tauri/src/commands/plugin.rs`, so nothing is
listed or fetched until the person sets an index of their own (Plugins, the gear menu,
Plugin Repository…), and it adds one row to `src/features/plugins/PluginsPage.tsx` so the
list says "No plugin marketplace is set" (upstream says it only where a plugin's details
would be, which a local package always fills). An index a build read before this stays in
its plugins folder as `market-index.json`: it is not fetched again, and only its
revocations and publisher keys are still read. `./coldwave branding --check` refuses a
default marketplace given anywhere in `src-tauri/src/` or `crates/`;
`src/features/plugins/__tests__/noMarketplace.test.tsx` holds the rest.

What a game maker reads about agents and the editor's own tools says "the editor", not
"the IDE": the MCP server's settings page and its hints, the MCP pickers, the Agents
settings line and the Crew chat buttons, with their Chinese entries. The same check
refuses those phrases, and any `<T>` text naming an IDE under `src/features/agents/`.
Upstream's other uses of the word (settings for code, remote development, the JetBrains
import) are left as they are. The built-in MCP server is still named `openidea`
(`crates/ide-agent/src/mcp.rs`, `src/features/agents/mcpModel.ts`): agents keep their
permissions for a tool under the server's name, so a rename is a decision of its own.

Upstream release workflows and the plugin registry are not fork release
infrastructure. Audit these before distributing releases. The remote
`openidea-server` is downloaded from the `RELEASES` constant in
`crates/ide-tools/src/server.rs`, which the branding plan points at
`https://github.com/Coldwave-Engine/coldwave-editor/releases/download`.
Run branding again after any release preparation and check the resulting diff
before building.
An existing OpenIDEA installation's settings are not migrated into Coldwave's
separate release bundle identity.

New projects store configuration in `.coldwave/`. A project with only an existing
`.openidea/` folder keeps reading and writing there, preserving its settings and
connections. If both folders exist, `.coldwave/` takes precedence; no files are
merged or deleted automatically. Both names are excluded from generated code
scans and remote source synchronization.

Nothing a person reads names the old folder. Branding rewrites the app's own text
(`.coldwave/settings.toml` in the MCP settings page, `~/.coldwavevimrc`), the folder
for agent worktrees in the home folder (`~/.coldwave/worktrees`), the log file names
(`coldwave.<date>.log`) and the user-agent the HTTP client and the database drivers
send. `./coldwave branding --check` also fails on any line of code under `src/` that
names `.openidea/` (comments and tests excepted), so a string a later upstream
version adds is found without a rule for it.

The upstream name still reaches a person in these places, none of them on a game
maker's path, and each a rename of its own:

- remote development: the server binary `openidea-server`, its folder
  `~/.openidea/server` and `~/.openidea/{config,data}` on the remote machine, and the
  `OPENIDEA_SERVER_HOME`, `OPENIDEA_SERVER_BINARY` and `OPENIDEA_LOG` variables;
- plugin authors: `engines.openidea` in `plugin.toml`, the `openidea-plugin` tool, the
  `window.openidea` object of a web view, and `<project>/.openidea/plugins` for
  plugins under development;
- a process list: the marker `__OPENIDEA_ENV__` in the one login-shell command the app
  runs at launch to read the person's environment.

## Plugin host requirements

Plugins that depend on Coldwave's additive host behavior must declare required
features at the top level of `plugin.toml`, alongside `engines.openidea`:

```toml
engines.openidea = "^1.6"
host-features = ["http.no-redirect", "agent-context"]
```

`http.no-redirect` enables the SDK's `HttpRequest::no_redirects()` contract: the
host consumes its control header and rejects HTTP redirects before contacting
the destination. `agent-context` provides the generic native composer context
and execution-route contribution points. Unsupported requirements fail manifest
validation. Older hosts reject the unknown top-level `host-features` field, so
a required security policy cannot silently become an ordinary HTTP header.
This gate does not change the WIT component version or grant permissions.

Context providers resolve explicit IDs into bounded, project-scoped draft
snapshots. Selection never sends a task. The native composer sends these as
untrusted reference data in ordinary prompt text; they are not ACP metadata,
credentials, or execution authority. Execution routes select an already
installed native agent provider and do not attach a remote filesystem. A route
with `supportsWorktree = false` stays in the existing project and hides native
worktree creation; omitted values preserve native worktree support.
A route with `supportsLocalAttachments = false` hides local files/images and
rejects them at send time. `supportsLocalChanges = false` hides local Git review
and terminal controls and blocks local change operations for coordinator sessions.
Draft text and reference metadata are restored per project and remote target;
image bytes remain in memory only.

## Bundled plugins

Seven packages live in `plugins/company` and are offered by the Setup wizard:

| Package             | Id                  | What it does                                                | Needs a server | Core integration                                                                                |
| ------------------- | ------------------- | ----------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------- |
| `coldwave-crew`     | `coldwave.crew`     | Agent members, issues and tasks                             | Yes            | `crates/ide-web/src/crew*`, `src-tauri/src/crew_surface`, `src/features/crew`, `crates/ide-tui` |
| `coldwave-atelier`  | `coldwave.atelier`  | Drawings and scene sketches                                 | No             | Packaged document lifecycle and document view requests in `src/features/plugins`                |
| `coldwave-brief`    | `coldwave.brief`    | A ticket draft, reviewed and handed to an agent             | Yes            | Agent context provider and conversation contributions                                           |
| `coldwave-ledger`   | `coldwave.ledger`   | Data workspace for PostgreSQL, Redis, Couchbase, ClickHouse | No             | `src/features/database` (`database.workspace` native view), `crates/ide-db`                     |
| `coldwave-notebook` | `coldwave.notebook` | Notebooks with the selected Python environment              | No             | `src/features/notebook` (`notebook.workspace` native view), `crates/ide-notebook`               |
| `coldwave-browser`  | `coldwave.browser`  | Websites and local web apps                                 | No             | `crates/ide-web/src/browser`, `src/features/browser`                                            |
| `coldwave-preview`  | `coldwave.preview`  | Apps, simulators and emulators (Device Preview)             | No             | `crates/ide-display`, `src/features/preview`                                                    |

Rules that hold for all of them:

- No package has a built-in sign-in, token exchange or fixed server address.
- Crew and Brief read their server URL from a plugin setting that is empty by default,
  and their token from a plugin secret. Until a server is set they show
  "Not connected: set a server in Settings" and make no network calls.
- Atelier, Ledger and Notebooks are local and work without any account.
- Installing a package that asks for capabilities goes through the usual consent
  dialog, also from the Setup wizard. Nothing is granted silently.
- On startup the host refreshes already-installed `coldwave.*` packages from the
  bundled copies when their contents changed and no new required capability is asked
  (`crates/ide-host/src/plugins/company_bundled.rs`). It never installs a package the
  user did not install.
- Crew, Brief and Ledger are checked in built (`dist/plugin.wasm`, and `web/` where
  they have one). Rebuild them with `plugins/company/build.sh`, which builds each with the
  machine's paths taken out of what the compiler embeds and writes each one's receipt
  (Brief's `build-package.mjs`, Ledger's fingerprint, Crew's `build-manifest.json`).
- Atelier is the exception: its component and its 22 MB renderer are generated, not
  checked in, so a clean checkout cannot install it until it is built. It needs the
  `wasm32-wasip2` Rust target. From `plugins/company/coldwave-atelier`:

  ```
  pnpm --dir web-src install --frozen-lockfile --ignore-workspace --ignore-scripts
  node build-package.mjs
  node build-package.mjs --check
  ```

  Run this before a packaged build as well, or the bundle ships Atelier without its
  component.

- Packaged builds carry the packages as `<resources>/plugins`. `src-tauri/build.rs`
  stages `plugins/company` into `target/bundled-plugins` without sources, dependency
  folders or build output, and `bundle.resources` in `src-tauri/tauri.conf.json`
  points there. Debug builds read `plugins/company` directly.

Do not add a second SQL grid, runner, chat composer or private MCP server for these
packages. Shared contracts belong to their existing domain or workbench layer;
product-specific data and rendering stay in the feature or the package. The built-in
Agents view is the one agent chat: Crew and Brief hand work to it through execution
routes and agent context providers, and routine provider changes must not require
edits to `HomeEditor`, `Composer` or the task store.

## Browser and Device Preview boundaries

The Browser lives in `crates/ide-web/src/browser` and `src/features/browser`; the
Device Preview in `crates/ide-display` and `src/features/preview`. Both are host-owned
native workspace views declared by the view-only packages in `plugins/company`.
Shared contracts belong to their existing domain or workbench layer; Tauri
coordinates native surfaces and typed IPC, while domain state remains outside the
shell. Review host-owned targets and artifacts, the native engine adapter, the Run
receipt hooks and the typed commands during every upstream sync.

Embedded Browser pages have no injected IDE command bridge. On macOS 12 or later,
the native adapter owns a separate WKWebView sibling, preserving Tauri's primary
window identity, event routing and command injection. Native views use
`browser-surface-*` identifiers. Default and debug capabilities select trusted primary
webview labels; the custom app handler also rejects child callers before owner routing.
The initial engine supports local preview URLs only. Other engines and remote previews
require separate qualification. WebKit navigation policy does not restrict all network
requests made by page scripts.

The development automation bridge is loopback-only and excluded from release builds.
Its pinned vendor patch in `vendor/tauri-plugin-mcp-bridge` rejects every WebSocket
Origin header before upgrade, including local and opaque origins. Native tools without
Origin remain compatible. This prevents page-origin access, not access by other native
processes. Preserve its provenance and handshake regression tests during upstream
updates; remove the override when a reviewed upstream release has equivalent protection.

The preview's public WebKit delegates reject popups, camera/microphone requests, file
upload dialogs, downloads and credential challenges. TLS uses normal OS trust validation.
Clipboard and display capture retain WebKit/OS rules; this is not a blanket permission
deny policy. Keep permission and origin checks with the native adapter. Native diagnostics
count both registered targets and actual attached views/monitors to detect orphaned UI.

### Browser test dependencies

Keep native, browser-test and unit-test Vite caches separate. Browser fixtures
must import dependency adapters from `e2e/browser-modules/`, letting Vite resolve
the same React and CodeMirror instances as the app. Hardcoded
`node_modules/.vite/deps` URLs can load stale copies after a cache change and
produce invalid-hook failures that are unrelated to the tested component.

## Pre-launch Coldwave Setup installer

First-run onboarding (`src/features/onboarding/`, backed by `src-tauri/src/commands/onboarding.rs`)
runs once as a full-window pre-launch surface before `reopenLastProject()` or the Welcome view,
and is intentionally absent from application menus afterwards. Completion or dismissal is persisted
in WebKit `localStorage` under `coldwave.onboarding.v2`.

To re-open **Coldwave Setup** on a machine that has already completed or skipped it (without
manually deleting WebKit origin databases), pass `COLDWAVE_RESET_SETUP=1` (`1`, `true`, `yes`, or
`on`) for a single launch:

```sh
# Local development worktree
COLDWAVE_RESET_SETUP=1 pnpm dev:app

# Packaged macOS app bundle
COLDWAVE_RESET_SETUP=1 /Applications/Coldwave.app/Contents/MacOS/Coldwave
```

`onboarding_consume_reset` consumes the environment flag atomically once per process so Vite HMR or
in-session WebView reloads do not clear onboarding again after setup finishes.

## Upstream-safe extensibility boundaries

New Coldwave capabilities plug into existing workbench/host extension points and keep
fork logic in fork-owned files, so upstream syncs gain no new conflict paths:

| Capability                                 | Fork-owned module                                                             | Narrow shared hook                                                                                           | Automated sync protection               |
| ------------------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Remote `openidea-server` release downloads | —                                                                             | `RELEASES` in `crates/ide-tools/src/server.rs`                                                               | Rewritten by `scripts/fork_branding.py` |
| Release notes ("What's New") URL           | —                                                                             | `RELEASES_URL` in `src/features/whats-new/WhatsNew.tsx`                                                      | Rewritten by `scripts/fork_branding.py` |
| Pre-launch Setup & SDK probe               | `src/features/onboarding/*`, `src-tauri/src/commands/onboarding.rs`           | `registerOverlay("coldwave.setupWizard")`, `provideStartupLaunch(...)`, one domain line in `commands/mod.rs` | `export_bindings`                       |
| Browser and Device Preview views           | `plugins/company/coldwave-*`, `src/features/browser`, `src/features/preview`  | `registerNativePluginView`, the `native-workspace-views` host feature                                        | `cargo test -p ide-host`                |
| Bundled plugins                            | `plugins/company/coldwave-*`, `src/features/crew`, `crates/ide-web/src/crew*` | `registerAgentContextProvider`, execution routes, `registerOverlay`, one `mod company_bundled;` line         | `cargo test -p ide-host -p ide-web`     |

Before merging, verify:

```sh
python3 scripts/fork.py branding --check
python3 scripts/test_fork.py
# Confirm conflict count against acceptedUpstream has not increased:
BASE=$(python3 -c 'import json; print(json.load(open(".coldwave/upstream-import.json"))["acceptedUpstream"])')
git merge-tree --write-tree --merge-base="$BASE" HEAD upstream/main | grep -c "^CONFLICT"
```

### Automated sync conflict reduction (`import-autofix`)

Conflicts fall into repeatable categories reported in `conflictTaxonomy` by
`source-import --dry-run`:

1. **Generated files and lockfiles (`Cargo.lock`, `src/bindings.ts`, `src-tauri/tests/commands.snap`):**
   resolved by `./coldwave import-autofix --candidate "$CANDIDATE"`, which stages the target blobs and prints the
   regeneration commands to run after `import-continue`.
2. **Pure branding conflicts:** `import-autofix` proves the fork only applied branding to the path, stages upstream's
   target (or upstream's deletion), and lets `./coldwave branding` reapply the identity after `import-continue`.
3. **Locale catalogs and capability permissions (`src/platform/locales/text/*.json`, `src-tauri/capabilities/*.json`):**
   `import-autofix` runs a lossless three-way union that keeps fork-added keys alongside new upstream entries and fails
   closed if both sides changed the same key to different values.
   A catalog key both sides added takes upstream's translation, unless ours names something of ours (`LOCALE_TERMS`:
   Coldwave, Studio, Crew, Atelier, Brief, Ledger, Device Preview); then the tool decides nothing. We scope a
   capability by `"webviews"` where upstream writes `"windows"`; what upstream adds to its list is merged into ours.
4. **Tests appended at the end of upstream test files:** these collide whenever upstream adds tests. Place fork
   regression suites in dedicated sidecar files so they never conflict.
5. **Lazy wrapper splits (`src/editor/core/model/document.ts` → `docModel.ts`, `src/editor/navigation/index.ts` →
   `commands.ts`):** keep the thin lazy wrapper in the original path and apply `git diff BASE..TARGET -- <wrapper>` to
   the extracted implementation file listed in `LAZY_SPLIT_TARGETS`.
   The pairs are the wrappers as they are spelled in this checkout; a test holds every pair to files that exist.
   A wrapper that holds nothing of ours is not worth its pair: upstream's file is taken whole instead, as the two in
   `src/features/vcs` and the two log editors (a plugin's and a container's) were (the start-up bundle measured the
   same with and without them).
6. **Manifests (`package.json`, `src-tauri/tauri.conf.json`, `crates/ide-extension/src/manifest.rs`):** a three-way
   merge takes upstream's scripts and dependencies and keeps our `version`, `name`, `productName`, `identifier` and
   every key only we changed; where both sides changed one value differently it decides nothing. In `manifest.rs` it
   moves `ENGINE_VERSION` when that is all upstream changed there.
7. **What to run afterwards:** `postContinueCommands` in the tool's answer and in the ledger. Besides the
   regeneration of generated files it lists the formatter for the JSON files a merge rewrote and, when upstream moved
   the plugin interface (`wit/`, `sdk/rust/openidea-plugin/`), `plugins/build.sh` for every bundled plugin with a
   component. Atelier and Brief also have their own `build-package.mjs` for web assets.
8. **Built plugin components (`plugins/official/*/dist`, `crates/ide-plugin/tests/fixtures/*/dist`):** ours differ
   from upstream's only because they are built from branded sources, so every upstream rebuild collides with every
   one of them. The tool stages upstream's build, keeps a plugin we removed removed, and lists `plugins/build.sh`,
   which builds them again from our sources (it needs the `wasm32-wasip2` Rust target).
9. **A conflict in a seam:** each item of `conflictTaxonomy` that falls in a row of `docs/fork/seams.md` carries
   that row as `seam`: what must keep holding and the check to run.
   A file of upstream's that differs here with no seam row is one line of `.coldwave/differs.txt` with its cause
   (`scripts/fork_differs.py`; the causes are a table at the end of `docs/fork/seams.md`). A conflict in such a
   file is carried by hand, and the list is checked against the new baseline once the import is accepted.
10. **Inline feature arms:** never add multi-line fork logic inline in shared switch statements; delegate through a
    one-line call into a fork-owned module placed away from the end of the file.
