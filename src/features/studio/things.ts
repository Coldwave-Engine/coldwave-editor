/**
 * Taking the picked thing out of the game and making a copy of it. Both are edits of the
 * scene file where the thing is written; the running game shows them at once, where it is
 * (and is loaded again from the file only when it cannot). Each is one step on the stack
 * that also holds values and decisions, so Cmd/Ctrl+Z undoes it.
 * A thing a script makes has no table to edit: the person is told, nothing is changed.
 */
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { numberField, projectPath } from "./model";
import { picked, refreshGame, selectEntities, selectEntity, useStudio } from "./store";
import { writingScene } from "./tweaks";
import { noteThingStep, ownEdit, refreshSteps, useTrial } from "./trial";

/** How far a copy stands from its original, in the game's units, so both can be seen. */
export const COPY_OFFSET = 16;

/** The names to pick once the scene has loaded again (the copies just made). */
let pickNext: string[] = [];

/** After the entities are listed again: picks the copies made a moment ago. */
export function pickMade() {
  if (!pickNext.length) return;
  const { entities } = useStudio.getState();
  const made = pickNext.map((name) => entities.find((e) => e.name === name));
  if (made.some((e) => !e)) return;
  pickNext = [];
  selectEntities(made.map((e) => e!.id));
}

/** Takes every picked thing out, or copies each: one step a thing, so each is undone by itself. */
async function edit(copy: boolean): Promise<void> {
  const { selection, entities, scene, values, phase, project } = useStudio.getState();
  const things = picked().flatMap((id) => entities.find((e) => e.id === id) ?? []);
  const file = project && scene ? projectPath(project, scene) : null;
  if (phase !== "ready" || !things.length || !scene || !file) return;
  const made: string[] = [];
  let live = false;
  let problem: string | null = null;
  for (const thing of things) {
    const label = thing.name ?? thing.id;
    const script = copy
      ? tx`${label} is made by a script: duplicate it there`
      : tx`${label} is made by a script: delete it there`;
    if (!thing.name) {
      problem = script;
      continue;
    }
    try {
      let at: [number, number] | null = null;
      if (copy) {
        // oxlint-disable-next-line no-await-in-loop -- one engine request at a time, in order, on the game's one session
        const its = thing.id === selection ? values : await call(commands.engineEntity(thing.id)).catch(() => []);
        const x = numberField(its, "Transform", "x");
        const y = numberField(its, "Transform", "y");
        if (x !== null && y !== null) at = [x + COPY_OFFSET, y - COPY_OFFSET];
      }
      const name = thing.name;
      // What the game took as it runs is no change to load again when the file reports it.
      // oxlint-disable-next-line no-await-in-loop -- each thing's edit is written to the scene file after the one before, so no write is lost
      const done = await writingScene(
        file,
        () => call(commands.engineEditThing(scene, name, copy, at, thing.id)),
        (done) => done.live,
      );
      live ||= done.live;
      if (done.step === 0) {
        problem = script;
        continue;
      }
      if (copy) made.push(done.name);
      noteThingStep(copy ? "copied" : "removed", thing.name, scene, done.step);
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
  }
  useTrial.setState({ problem });
  if (copy) pickNext = made;
  else if (!problem) selectEntity(null);
  // The game changed where it stands: its things and its picture are read again.
  if (live) await refreshGame();
  if (made.length || !problem) await ownEdit(scene);
  await refreshSteps();
}

export const deletePicked = () => edit(false);
export const duplicatePicked = () => edit(true);

/** Picks these things once the game lists them (a thing just made). */
export function pickWhenListed(names: string[]) {
  pickNext = names;
}

/** The picked thing as it was when picked: its id and the name it had. */
let held: { id: string; name: string | null } | null = null;

/**
 * A scene loaded again numbers its things afresh, so the picked id can come to mean another
 * thing. The pick stays on the thing it was made on, found by its name, or lets go.
 */
export function followPick() {
  const { selection, entities } = useStudio.getState();
  if (!selection) {
    held = null;
    return;
  }
  const now = entities.find((e) => e.id === selection);
  if (held?.id !== selection) {
    held = { id: selection, name: now?.name ?? null };
    return;
  }
  if (now && now.name === held.name) return;
  const name = held.name;
  const again = name ? entities.find((e) => e.name === name) : undefined;
  held = again ? { id: again.id, name } : null;
  selectEntity(again?.id ?? null);
}

/** Test helper. */
export function resetThings() {
  held = null;
  pickNext = [];
}
