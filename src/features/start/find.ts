/**
 * The start screen's find (⌘K, or its bar's field): one query over your games, the finished
 * games and the editor's actions, in that order. With no query: your games, the finished games
 * and the few actions a start needs. Nothing here knows the page.
 */
import { create } from "zustand";

export interface FindGame {
  kind: "game";
  path: string;
  name: string;
  /** When it was last worked on, as its card on the shelf says it ("18 min", "Yesterday"); "" when not known. */
  end: string;
}

export interface FindTemplate {
  kind: "template";
  id: string;
  name: string;
  /** Its line on the finished games' list. */
  end: string;
}

export interface FindAction {
  kind: "action";
  id: string;
  title: string;
  /** Its shortcut as the keymap draws it, or "". */
  end: string;
  keywords: readonly string[];
}

export type Found = FindGame | FindTemplate | FindAction;

export interface Section {
  head: "Your games" | "Finished games" | "Actions";
  found: Found[];
}

export interface Sources {
  games: FindGame[];
  templates: FindTemplate[];
  actions: FindAction[];
}

/** The actions offered before anything is typed, in this order, when they can run. */
export const FIRST_ACTIONS = ["start.newGame", "file.openProject", "studio.engine.choose", "agents.addAgent"];
/** The actions that open a find: listed here, run from here, they would only shut it and open it again. */
export const FIND_ITSELF = ["start.find", "studio.find.open"];
/** At most this many actions answer a query: the rest of the editor's are a word more away. */
export const ACTIONS_AT_MOST = 8;

const label = (found: Found) => (found.kind === "action" ? found.title : found.name);

/**
 * How well `found` answers `q` (lower case, trimmed): 0 its name starts with it, 1 a word of it
 * does, 2 the name holds it, 3 only its keywords or line do; null not at all.
 */
export function rank(found: Found, q: string): number | null {
  if (!q) return 0;
  const name = label(found).toLowerCase();
  if (name.startsWith(q)) return 0;
  if (name.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(q))) return 1;
  if (name.includes(q)) return 2;
  // An action's keywords and a finished game's line; a game of yours by its name only, not the
  // folder every one of them is in.
  const more = found.kind === "action" ? found.keywords : found.kind === "template" ? [found.end] : [];
  return more.some((text) => text.toLowerCase().includes(q)) ? 3 : null;
}

function answering<T extends Found>(list: readonly T[], q: string): T[] {
  return list
    .map((found, at) => ({ found, at, rank: rank(found, q) }))
    .filter((r): r is { found: T; at: number; rank: number } => r.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((r) => r.found);
}

export function findAll(query: string, from: Sources): Section[] {
  const q = query.trim().toLowerCase();
  const actions = q
    ? answering(from.actions, q).slice(0, ACTIONS_AT_MOST)
    : FIRST_ACTIONS.flatMap((id) => from.actions.filter((a) => a.id === id));
  const sections: Section[] = [
    { head: "Your games", found: answering(from.games, q) },
    { head: "Finished games", found: answering(from.templates, q) },
    { head: "Actions", found: actions },
  ];
  return sections.filter((s) => s.found.length > 0);
}

/** Where the query matches the label, to draw in bold; null when it matches elsewhere. */
export function matched(text: string, query: string): [before: string, match: string, after: string] | null {
  const q = query.trim();
  if (!q) return null;
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  return at < 0 ? null : [text.slice(0, at), text.slice(at, at + q.length), text.slice(at + q.length)];
}

/** The action a found row runs, and its argument. */
export function runOf(found: Found): { id: string; arg?: unknown } {
  if (found.kind === "game") return { id: "start.openRecent", arg: { path: found.path, name: found.name, left: true } };
  if (found.kind === "template") return { id: "start.front", arg: { template: found.id } };
  return { id: found.id };
}

interface FindState {
  open: boolean;
  query: string;
  /** The row in front, counted over every section. */
  at: number;
}

export const useStartFind = create<FindState>(() => ({ open: false, query: "", at: 0 }));

export function openStartFind() {
  useStartFind.setState({ open: true, query: "", at: 0 });
}

export function closeStartFind() {
  useStartFind.setState({ open: false });
}
