# Contributing to Coldwave's editor

These rules apply to everyone, and to any coding agent working on their behalf. How the
repository is laid out and how we work in it is in [AGENTS.md](AGENTS.md); how upstream's
changes are taken in is in [FORK.md](FORK.md).

## Issues

- One problem or request per issue. Use the issue forms.
- Bugs: the steps that show the problem from a fresh start, your macOS version, and the
  engine's `frost --version`. A small game that shows it is the fastest way to a fix.
- Features: the problem, and what would show it is solved.
- A problem in the engine itself (a game plays wrongly, `frost` fails) belongs in the
  [engine's repository](https://github.com/Coldwave-Engine/coldwave).

## Building it

The [README](README.md) has the steps: Git, Node 22.18 or later with pnpm, Rust with
Tauri's prerequisites, Python 3.9 or later, and the engine's `frost`. Then:

    ./coldwave install                     # what the lockfile pins
    pnpm tauri dev                         # the editor, built and started
    git config core.hooksPath .githooks    # once per checkout: the gate runs from git

## The gate

There is no hosted run. A change is checked on the machine it was made on, by one script:

    scripts/verify --fast    what a commit must pass: lint, types, unused code, branding,
                             the public check and our unit tests (a few minutes)
    scripts/verify           what a push must pass: the above, Rust formatting and lints,
                             the crates' tests, the app built, the production frontend build
                             and the browser tests (twenty minutes and more)

The hooks run them for you: `pre-commit` the fast part, `pre-push` everything. The tests
against the real engine need `frost`: `FROST_BIN`, else `git config verify.frost`, else
`frost` on `PATH`. The gate has only ever run on macOS on Apple silicon: Linux and Windows
have not been tried, so say what you ran where if you use one of those.

The `public` stage fails on a path of your own machine, a link to something private, or a
name on a private list kept outside the repository. Without that list it checks paths and
links.

## Pull requests

- One problem per pull request. Link the issue it resolves.
- Reproduce the problem first, or write a test that fails before the fix.
- Fix the cause, and check whether the same cause breaks anything nearby.
- Keep the diff focused. Unrelated changes go in their own pull request.
- A change to one of upstream's files needs a row in [docs/fork/seams.md](docs/fork/seams.md)
  saying why; the fork checks in the gate say which.
- **How it was verified** is required: the commands you ran and their results. A change
  people see needs before and after screenshots.
- If a change needs a product decision you cannot make, ask in the issue and stop.

### How a pull request comes in

This public repository is not where the editor is developed day to day. The maintainers work
in a private repository, which stays the main line, and this one receives a squashed export of
it from time to time: each export is one new commit made by `tools/public_tree`. So a pull
request here is never merged as it stands. When it is accepted, a maintainer applies it to the
private main line with your name kept as its author and your sign-off kept in the message
(`git am` of your commits, or `git commit --author`), it passes the same gate there, and it
comes back here in the next export. That export's commit credits you with a
`Co-authored-by:` line, and the pull request is closed with a link to it.

## Licence

The editor is under the Apache License 2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)). There is
no contributor licence agreement: what you contribute comes in under that licence, as its
section 5 says. Sign off each commit with `git commit -s`. The engine has its own licence, in
its own repository.
