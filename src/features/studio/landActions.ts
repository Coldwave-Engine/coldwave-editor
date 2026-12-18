/**
 * Land as an action: the person's button on an engine's proof or verdict in the conversation
 * (agents/session/EngineAnswer.tsx), as on a copy's card in Party. The engine lands the copy
 * (copy.land, held to its test again); one change Undo takes back.
 */
import type { StudioAction } from "./actions";
import { landCopy, readCopies, useCopies } from "./copies";
import { PROJECT_CONTEXT } from "./model";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** Lands the copy named, once the engine lists it. */
export async function landNamed(name: string): Promise<boolean> {
  let copy = useCopies.getState().copies?.find((c) => c.copy === name);
  if (!copy) {
    await readCopies();
    copy = useCopies.getState().copies?.find((c) => c.copy === name);
  }
  if (!copy) return false;
  await landCopy(copy);
  return true;
}

export function landActions(): StudioAction[] {
  return [
    {
      id: "studio.copy.land",
      title: "Land a copy",
      description:
        "Lands a copy's change in your game, held to what it says and to its test again, as Land on its card in Party does; one change Undo takes back. Argument: { copy }, the copy's name.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const name = record(arg)?.copy;
        if (typeof name === "string") await landNamed(name);
      },
    },
  ];
}
