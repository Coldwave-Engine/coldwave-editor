# The agent in a terminal

`coldwave agent` runs the editor's coding agents (Codex, Claude Code, Cursor, OpenCode, Copilot,
Gemini) in a terminal, without the editor. It shows the same conversation the editor does, from
the same runtime (`ide-agent`). It is early: build it from source.

```sh
cargo run -p ide-tui -- agent PATH
```

Useful options:

| Option           | What it does                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `--agent claude` | Picks the agent                                                                           |
| `-c`, `-r`       | Opens the latest conversation, or lets you pick one                                       |
| `--worktree`     | Works in a Git worktree of its own                                                        |
| `-p "PROMPT"`    | Runs one prompt with no screen and prints the answer; it fails if the agent asks anything |
| `--list --json`  | Lists saved conversations and starts nothing                                              |

In the terminal, `/` lists the commands, `@` names a file, Enter sends, Ctrl+C stops the turn and
Ctrl+Q quits. `/doctor` says what is missing.

## What it keeps safe

- A permission is asked with the agent's own choices, and none is chosen for you.
- If an agent refuses a setting (its mode, model or reasoning), the turn fails; it does not go on
  with another.
- The settings are the agent's own. They are not a sandbox.
- Each project has a private folder under the system's data directory (`--data-dir DIR` moves it),
  locked while in use. The editor's own storage is never opened.
- Opening an old conversation starts no agent. A prompt that may have been sent is never sent again
  by itself.

## Working on it

The conversation follows the editor's. When one of these changes, change its twin in `src/ui.rs`
or `src/app.rs`: `conversationRows.ts`, `ProcessRows.tsx`, `toolEntries.tsx` (in
`src/features/agents/session/`) and `src/features/agents/timeline.ts`.

```sh
cargo test -p ide-tui -p ide-agent
cargo clippy -p ide-tui -p ide-agent --all-targets -- -D warnings
```
