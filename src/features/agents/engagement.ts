/**
 * Whether the person has acted on the new-conversation composer in this project.
 *
 * Listing an agent's models starts the agent's own program (its CLI, with the person's
 * login). Opening a project must start nothing, so the listing waits for the person:
 * a press or a key in the composer, or a message sent. Until then the composer shows
 * the agent's name and whatever choices were saved earlier.
 */
import { create } from "zustand";

export const useComposerEngaged = create<{ engaged: boolean }>(() => ({ engaged: false }));

export const composerEngaged = () => useComposerEngaged.getState().engaged;

export function engageComposer() {
  if (!composerEngaged()) useComposerEngaged.setState({ engaged: true });
}

/** A project opened or closed: its composer has not been touched yet. */
export function disengageComposer() {
  if (composerEngaged()) useComposerEngaged.setState({ engaged: false });
}

const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

/** A key that is not a modifier alone counts as acting on the composer. */
export function engageOnKey(event: { key: string }) {
  if (!MODIFIERS.has(event.key)) engageComposer();
}
