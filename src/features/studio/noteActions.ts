/** Notes pinned on the game as actions (Party): write one, pin it, open it, resolve. */
import type { StudioAction } from "./actions";
import { PROJECT_CONTEXT } from "./model";
import { addNote, resolveNote, useNotes } from "./partyNotes";
import { useStudio } from "./store";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

export function noteActions(): StudioAction[] {
  return [
    {
      id: "studio.note.add",
      title: "Pin a note on the picked thing",
      sentence: "Pin a note on the picked thing, for the Party",
      description:
        "Opens a note on the picked thing at the moment the game is at, for everyone in the Party to read; Ask the agent on it hands it to the conversation. Argument: { thing? (a name), step? }; with none, the picked thing and the game's step.",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["note", "comment", "pin", "party"],
      run: ({ arg }) => {
        const { entities, selection, step } = useStudio.getState();
        const got = record(arg);
        const thing =
          typeof got?.thing === "string" ? got.thing : (entities.find((e) => e.id === selection)?.name ?? null);
        if (!thing) return;
        useNotes.setState({ open: null, writing: { thing, step: typeof got?.step === "number" ? got.step : step } });
      },
    },
    {
      id: "studio.note.pin",
      title: "Pin a note",
      description: "Pins a written note. Argument: { thing, step, text }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const got = record(arg);
        if (typeof got?.text !== "string" || !got.text.trim()) return;
        await addNote(
          typeof got.thing === "string" ? got.thing : null,
          typeof got.step === "number" ? got.step : null,
          got.text.trim(),
        );
      },
    },
    {
      id: "studio.note.open",
      title: "Open a note",
      description: "Opens a pinned note's card, or closes it. Argument: { id }, or { id: null } to close.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const id = record(arg)?.id;
        useNotes.setState({ open: typeof id === "string" ? id : null, writing: null });
      },
    },
    {
      id: "studio.note.resolve",
      title: "Resolve a note",
      description: "Resolves a pinned note: its pin goes. Argument: { id }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const id = record(arg)?.id;
        if (typeof id === "string") await resolveNote(id);
      },
    },
  ];
}
