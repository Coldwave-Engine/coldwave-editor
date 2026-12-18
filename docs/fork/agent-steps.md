# An agent's edits as steps (design)

Status: design only. Nothing here is built.

## What a person should get

After an agent answers, the game's history gains one named step ("Add a double jump").
The step shows which files it changed. Two buttons: **Keep** (the step stays) and
**Not this one** (the files go back to how they were before the step). Older steps can be
taken back by name too. Nothing is ever deleted: what a step back removes is kept so it can
be put back.

## What the Agents view already offers

- **Changes pane** (`src/features/agents/session/ChangesPane.tsx`,
  `crates/ide-agent/src/worktree.rs`): the files a task changed, with a diff, **Rollback**
  of all or of picked files, and **Accept** for a task run in its own worktree.
- **Drop the latest turns** of the conversation (`agent_rollback`), where the agent
  supports it. This rewinds the talk, not the files.
- **Task worktrees**: a task can run in a separate checkout and be accepted into the
  project afterwards.

## What is missing for games

1. **It needs git.** Changes are computed against a commit. A game made from the start
   screen is a plain folder: no repository, so the pane is empty and nothing can be rolled
   back.
2. **One step per task, not per answer.** Rollback goes to where the task started. A task
   of ten answers cannot take back only the last one.
3. **No names.** A change is a file list, never "Add a double jump".
4. **No way back from a rollback.** Rolled-back work is gone.
5. **It is in the Agents view only.** The Studio layout, where the person watches the game,
   shows none of it.

## Smallest addition

A step store owned by `ide-engine`, used only for folders that are games.

- **When.** The Agents view already reports a turn's start and end for a task. At the start
  of a turn in a game project, copy the game's files to a checkpoint. At the end, if any
  file differs, record a step: the turn's first line as its name, the checkpoint as its
  "before", and the list of changed files.
- **Where.** Checkpoints live under the app data folder, keyed by the project path, never
  inside the game. The step list lives in the game at `.coldwave/steps.json`, which a
  checkpoint neither copies nor writes back.
- **What is copied.** Text and assets of the game. Left out: `.git` anywhere in a path,
  hidden folders, build output. A game is small (the Cinder template is under 1 MB), so a
  plain copy is enough; no content store is needed yet.
- **Not this one.** Copy the current files to a second checkpoint (the step's "after", so
  it can be put back), then write the "before" files back and remove files the step added.
  The engine reloads through the existing reload-on-save path.
- **Keep.** Marks the step kept. Nothing else happens; a kept step can still be taken back
  later by name.
- **Surface.** Two actions, `studio.step.keep` and `studio.step.undo` (argument: the step's
  id), so a button, the command search and an agent use the same way. One strip in the
  Display's head while the newest step is undecided; the full list is a later addition.
- **Protocol.** Four host commands: list, keep, undo, redo. No engine change.

## The `.git` file trap

A linked worktree's or a submodule's `.git` is a file that names the real repository's
store. A checkpoint that copies it is a live checkout of that repository: a `git reset` or
`git checkout` run inside the checkpoint moves the real checkout's branch and index. So:

- never copy a path that has `.git` in it, as a folder or as a file;
- never write one back and never delete one on a step back;
- put a `.git` file at the top of every checkpoint that names a store which cannot exist,
  so git stops there with "not a git repository" and does not walk up into whatever
  repository holds the app data folder.

Each of the three gets a test with a real linked worktree.

## Not in this design

- Steps for edits the person types. The editor's undo and local history cover those.
- Merging a step taken back with later edits. A step back restores whole files; if a later
  step touched the same file, the person is told which steps go with it.
- Games inside a git repository still get the Changes pane as it is; steps work beside it
  and do not commit, stage or reset anything.

## What is built

The first form of this is the change on trial (`crates/ide-engine/src/trial.rs`, the
`engine_trial_*` commands, `src/features/studio/trial.ts`):

- **The checkpoint is one kept copy per game**, under the app's data folder in
  `engine-kept/`, keyed by the game's folder. It is taken when the game first starts, moved
  forward by Keep and by each save the person makes in the editor, and it outlives a run of
  the app, so what an agent changed while the app was closed is on trial at the next open.
- **A step is whatever differs from the kept copy.** It is one step however many answers
  the agent gave since the last Keep; a step per answer needs a signal for the end of an
  answer that the game view can read without importing the Agents feature, and there is
  none yet.
- **Actions:** `studio.trial.compare` (before and after under one divider),
  `studio.trial.keep`, `studio.trial.discard` ("Not this one") and `studio.step.undo`, which
  brings back what the last Not this one threw out. Each decision is a mark on the rail.
- **Undo is one level deep.** The files a Not this one rejects are kept beside the kept
  copy until the next Keep or the next Not this one.
- **The `.git` rules hold:** a path whose name starts with a dot is never copied, written
  back or removed, and the kept copy carries a `.git` file that names no store.
- **Not built:** a step per answer, names for steps from the agent's own sentence, redo of
  a Keep, and a list of older steps.
