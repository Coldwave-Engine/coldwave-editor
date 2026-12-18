/**
 * Notes pinned on a thing and a moment of the game, that the Party reads. The engine will keep them beside the game (`session.notes`), so an
 * agent reads and answers them over MCP; until it does, the editor keeps them on this computer
 * for this game, and says so on each note. One host call is asked first, `engine_session_notes`;
 * with no answer the notes are this editor's own.
 */
import { create } from "zustand";
import { callDesktop } from "@/platform/ipc";
import { useStudio } from "./store";

export interface Note {
  id: string;
  /** The thing it is pinned on, by its name in the scene. */
  thing: string | null;
  /** The step of the run it is about. */
  step: number | null;
  by: string;
  text: string;
  ms: number;
  resolved: boolean;
}

/** Where the notes are kept: by the engine, beside the game; or by this editor, on this computer. */
export type NotesKept = "engine" | "here";

const KEY = "coldwave.notes.";

export const useNotes = create<{
  notes: Note[];
  kept: NotesKept;
  /** The note open in its card, or "new" for one being written on `writing`. */
  open: string | null;
  writing: { thing: string | null; step: number | null } | null;
  /** What is written in a note's field and not yet sent, by field: kept while the picture redraws. */
  drafts: Record<string, string>;
}>(() => ({ notes: [], kept: "here", open: null, writing: null, drafts: {} }));

const gameKey = () => `${KEY}${useStudio.getState().project ?? ""}`;

function readHere(): Note[] {
  try {
    const kept = JSON.parse(localStorage.getItem(gameKey()) ?? "[]") as unknown;
    return Array.isArray(kept) ? (kept as Note[]) : [];
  } catch {
    return [];
  }
}

function writeHere(notes: Note[]) {
  try {
    localStorage.setItem(gameKey(), JSON.stringify(notes));
  } catch {
    // Not kept: the notes stand while the editor is open.
  }
}

/** Reads the game's notes: from the engine where it keeps them, else this editor's. */
export async function readNotes(): Promise<void> {
  try {
    const answer = await callDesktop<{ notes: Note[] }>("engine_session_notes", { op: "list" });
    useNotes.setState({ notes: answer.notes ?? [], kept: "engine" });
  } catch {
    useNotes.setState({ notes: readHere(), kept: "here" });
  }
}

async function change(op: Record<string, unknown>, here: (notes: Note[]) => Note[]): Promise<void> {
  if (useNotes.getState().kept === "engine") {
    try {
      const answer = await callDesktop<{ notes: Note[] }>("engine_session_notes", op);
      useNotes.setState({ notes: answer.notes ?? [] });
      return;
    } catch {
      // The engine took none: the change is this editor's, as every note then is.
      useNotes.setState({ kept: "here" });
    }
  }
  const notes = here(useNotes.getState().notes);
  useNotes.setState({ notes });
  writeHere(notes);
}

export function addNote(thing: string | null, step: number | null, text: string, by = "You"): Promise<void> {
  const note: Note = {
    id: `n${Date.now().toString(36)}`,
    thing,
    step,
    by,
    text,
    ms: Date.now(),

    resolved: false,
  };
  useNotes.setState({ writing: null, open: note.id });
  return change({ op: "add", thing, step, text }, (notes) => [...notes, note]);
}

export function resolveNote(id: string, resolved = true): Promise<void> {
  if (resolved && useNotes.getState().open === id) useNotes.setState({ open: null });
  return change({ op: "resolve", id, resolved }, (notes) => notes.map((n) => (n.id === id ? { ...n, resolved } : n)));
}

/** The open notes on each thing, by its name: what the picture pins. */
export function notesByThing(notes: readonly Note[]): Map<string, Note[]> {
  const on = new Map<string, Note[]>();
  for (const n of notes) if (!n.resolved && n.thing) on.set(n.thing, [...(on.get(n.thing) ?? []), n]);
  return on;
}

/** A note as an agent reads it, carried whole when it is asked about. */
export function noteText(note: Note): string {
  return JSON.stringify(
    {
      source: "A note pinned on the game",
      thing: note.thing,
      step: note.step,
      by: note.by,
      text: note.text,
    },
    null,
    2,
  );
}
