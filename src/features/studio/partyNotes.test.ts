import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/platform/ipc", async (real) => ({
  ...(await real<typeof import("@/platform/ipc")>()),
  callDesktop: vi.fn(async () => {
    throw new Error("the host has no engine_session_notes");
  }),
}));

import { addNote, notesByThing, readNotes, resolveNote, useNotes } from "./partyNotes";

beforeEach(() => {
  localStorage.clear();
  useNotes.setState({ notes: [], kept: "here", open: null, writing: null, drafts: {} });
});

it("with no notes in the engine, keeps them in this editor: pinned, read again, resolved", async () => {
  await readNotes();
  expect(useNotes.getState().kept).toBe("here");
  await addNote("walker", 12, "Too fast");
  const id = useNotes.getState().notes[0]!.id;
  useNotes.setState({ notes: [] });
  await readNotes();
  expect(useNotes.getState().notes[0]).toMatchObject({ thing: "walker", step: 12, text: "Too fast" });
  expect([...notesByThing(useNotes.getState().notes).keys()]).toEqual(["walker"]);
  await resolveNote(id);
  expect(notesByThing(useNotes.getState().notes).size).toBe(0);
});
