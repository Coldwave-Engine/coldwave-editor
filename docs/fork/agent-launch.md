# How an agent is started: a known gap

Status: written down for the maintainers to decide. One part is decided and in code (below); the
rest is as it was.

## Decided, 9 Dec 2026: the engine's server is on in a game

A maintainer's decision: a conversation in a game has the editor's own engine server with
no second switch. It joins the game on screen as the conversation's hand, and a conversation
started in its own copy joins by the copy's own token, so its agent can test its copy against
the game and ask to land it. Landing follows the mode the person gave the conversation: a hand
in trial asks and the landing waits for the person; a hand that never asks lands.

Before this the server was offered like any workspace server, off until turned on. An agent
then found only the game folder's own `.mcp.json` (`frost mcp game.toml`), which starts a second
game from the folder it is run in; in a copy that game has no copies, and landing was refused
(E0473). In code: `crates/ide-host/src/ops/engine/mcp.rs` keeps the editor's own offer on after
the approvals are applied. A server the person turned off, or one the project defines under
that name, is as they left it.

Still open, and not changed: the folder's `.mcp.json` is loaded as well (no
`--strict-mcp-config`), so an agent has two engine servers and may still call the folder's.
That is the first row of "What we would pass" below.

The Agents view starts a coding agent through upstream's drivers. For the Claude driver
(`crates/ide-agent/src/native/claude/mod.rs`) the command line and the environment are
upstream's choices, and they are looser than what a tool that runs an agent on a person's
machine should default to. The other providers run through ACP adapters and take none of
these flags; the same questions apply to each adapter in its own terms.

## What is passed today

| Area        | Today                                                                                                                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permissions | `--allow-dangerously-skip-permissions`, with prompts answered over `--permission-prompt-tool stdio`                                                                                                                                 |
| MCP servers | `--mcp-config` with the project's servers when there are any, the game's engine server among them (on in a game since 9 Dec 2026). No `--strict-mcp-config`, so the person's own servers and the project's `.mcp.json` load as well |
| Settings    | No `--setting-sources`, so user, project and local settings all apply                                                                                                                                                               |
| Sandbox     | None: no `--settings` with a sandbox, no network allowlist, no denied paths                                                                                                                                                         |
| Tools       | No `--allowedTools`. `--disallowedTools` only for MCP servers switched off                                                                                                                                                          |
| Prompt      | No `--append-system-prompt`: the agent is told nothing about Coldwave or the game                                                                                                                                                   |
| Environment | The whole login-shell environment, less `CLAUDECODE`                                                                                                                                                                                |
| Process     | Its own process group, ended as a tree. This part is as it should be                                                                                                                                                                |

## What we would pass

| Area        | We would pass                                                                                                                                                                                                                                                  | Why                                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| MCP servers | `--strict-mcp-config`, with only the game's engine server (`frost mcp GAME.toml`) and the servers the person switched on in Agents                                                                                                                             | An agent working on a game should see the game, not whatever else is installed                             |
| Settings    | `--setting-sources project`                                                                                                                                                                                                                                    | The game's own rules apply; a person's global hooks and permissions do not leak into a game session        |
| Sandbox     | `--settings` with a sandbox: writes inside the game's folder and the app's scratch folder; reads denied for `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gh`, keychains and browser profiles; network limited to the model's API and the hosts the person allows | The one that matters most: an agent told to change a game has no need for credentials                      |
| Environment | An allowlist (`PATH`, `HOME`, `LANG`, `TERM`, the model's own variables), as the engine child already gets (`ide_engine::child_env`)                                                                                                                           | Tokens in the shell environment are not the agent's to read                                                |
| Prompt      | `--append-system-prompt` with a short note: this is a Coldwave game, the engine's tools are the `frost` server, check with `frost check`, changes are tried before they are kept                                                                               | Fewer wrong first moves                                                                                    |
| MCP timeout | A `timeout` on the engine server's entry in the `--mcp-config` JSON                                                                                                                                                                                            | A hung engine should fail a tool call, not the turn. Not known to be needed for a stdio server; not tested |

## What it would take

- All of it is in upstream's driver, so each line is an upstream edit that the fork tool
  must own and re-apply (`scripts/fork_seams.py`, `SHARED_CONTRACTS`).
- The sandbox and the allowlists change what an agent can do in projects that are not
  games. They would be set per project kind: strict for a game, upstream's behaviour
  elsewhere.
- The ACP providers need the same decisions made through each adapter's own settings.

## Until it is decided

The engine's own child processes (`frost serve`, `frost check`, the second engine of a trial)
already run with the allowlisted environment and are ended as a tree. The agent's `frost mcp`
is started by the agent CLI, not by the app, and inherits whatever the CLI passes on.
