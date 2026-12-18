/**
 * Our engine's tools as a game's conversation names its steps (agents frame 2, F6): plain acts,
 * "Looked at the game's things", "Stepped the game", not the tool's own name, which stays in the
 * step's fold. Other agents' and servers' tools keep their own titles.
 */

/** The engine's tool a step called, from its title ("mcp__coldwave__world_get"); null for any other. */
export function engineTool(title: string): string | null {
  const m = /^mcp__coldwave__([a-z_]+)$/.exec(title.trim()) ?? /^coldwave[.:/]\s?([a-z_]+)$/.exec(title.trim());
  return m ? m[1]! : null;
}

const LOOKED = new Set(["world_get", "world_entities", "world_query", "world_components"]);

/** The step's title in plain words, for a step that called the engine's `tool`. */
export function engineStepTitle(tool: string, tx: (text: string) => string): string {
  if (LOOKED.has(tool)) return tx("Looked at the game's things");
  if (tool === "game_step") return tx("Stepped the game");
  if (tool === "game_seek") return tx("Moved the run");
  if (tool === "script_reload") return tx("Reloaded a script");
  if (tool === "change_prove") return tx("Asked for proof of a change on the recorded run");
  if (tool === "change_test") return tx("Tested a change on the recorded run");
  if (tool === "profile_summary") return tx("Asked why frames are slow");
  if (tool === "optimize_try") return tx("Asked the engine's verdict on a faster copy");
  if (tool === "tools_more") return tx("Opened more of the engine's tools");
  return tx("Asked the engine");
}
