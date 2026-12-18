/**
 * Whose a file's change on trial is, and what the agent called it, from what the editor already
 * holds. The engine lists whose hand loaded a script again (session.writes): an agent's own
 * reload names it. An agent that changes the file on disk makes no such entry (the engine does
 * not watch files; the editor's own connection loads it again, as the person's hand), so the
 * agents' conversations are read too: the newest finished edit of the file names the hand the
 * conversation is, and its title is the change's, when it is the agent's own words and not the
 * file's name over again. Nothing is said of a file neither names.
 */
import type { AgentEntry } from "@/bindings";
import { tones, whoWrote, type HandWrite, type Tone } from "./hands";
import type { Hand } from "./party";

export interface ChangeBy {
  who: string;
  tone: Tone;
  /** What the agent called its edit; null when it said nothing of its own. */
  title: string | null;
}

/** The newest finished edit of the file at `full` in the conversations held, with whose it is. */
export function editOf(
  full: string,
  entries: ReadonlyMap<string, readonly AgentEntry[]>,
): { task: string; title: string } | null {
  let newest: { task: string; title: string; at: number } | null = null;
  for (const [task, said] of entries) {
    said.forEach((e, i) => {
      if (e.type !== "tool" || e.status !== "completed" || !e.diffs.some((d) => d.path === full)) return;
      const at = e.endedMs ?? e.startedMs ?? i;
      if (!newest || at >= newest.at) newest = { task, title: e.title, at };
    });
  }
  return newest;
}

/** A tool's title as a change's: its own words, not a path or the file's name said again. */
export function ownWords(title: string, file: string): string | null {
  const said = title.trim();
  const name = file.replace(/^.*\//, "");
  if (!said || said.length > 60 || said.includes("/") || said.includes("\\") || said.includes(name)) return null;
  return said;
}

export function changeBy(
  file: string,
  full: string,
  hands: readonly Hand[] | null,
  writes: readonly HandWrite[] | null,
  entries: ReadonlyMap<string, readonly AgentEntry[]>,
): ChangeBy | null {
  const edit = editOf(full, entries);
  const editor = edit ? (hands ?? []).find((h) => h.kind === "agent" && h.tag === edit.task) : undefined;
  const loaded = whoWrote(file, hands, writes);
  const by = loaded ?? (editor && hands ? { who: editor.who, tone: tones(hands).get(editor.hand) ?? "blu" } : null);
  if (!by) return null;
  // The title is the named agent's own edit's, never another conversation's.
  return { ...by, title: edit && editor && editor.who === by.who ? ownWords(edit.title, file) : null };
}
