/**
 * Giving the picked thing a part it lacks, and taking one off. Either is one line of the
 * scene file where the thing is written, and one step on the stack that also holds values,
 * things and decisions, so Cmd/Ctrl+Z undoes it.
 *
 * The running game has it at once. An engine that puts a part on a living thing keeps the
 * thing as it is; an older one cannot change what a living thing is made of, so the thing is
 * made again there under its name with what it held: the pick stays on it by that name, its
 * id is a new one, and the person is told in one line that scripts that kept it must find it
 * again. What the engine refuses (a joint with nothing to join) is said in its words, and
 * then nothing was written and nothing changed. A thing a script makes has no line to write:
 * the person is told, nothing is changed.
 */
import { create } from "zustand";
import { call, commands, type EngineComponent, type EngineComponentValues } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { plainName } from "./groups";
import { errorText, projectPath } from "./model";
import { is3D } from "./space";
import { refreshGame, useStudio } from "./store";
import { writingScene } from "./tweaks";
import { noteThingStep, ownEdit, refreshSteps, type TrialDecision } from "./trial";

interface PartsState {
  /**
   * What came of the last part put on or taken off, about the thing it was asked of: why
   * it was not (`problem`), or that the thing was made again to take it.
   */
  said: { entity: string; text: string; problem: boolean } | null;
}

export const useParts = create<PartsState>(() => ({ said: null }));

/**
 * The parts opened or folded by hand in the docked Inspector, by name: what is chosen for a
 * part on one thing holds on every thing. A part not chosen opens when it is the place
 * (Transform) or the game's own, and is folded when it is another of the engine's.
 */
/** The engine's parts a flat thing's place is kept in besides `Transform` (r289), shown in its section. */
export const PLACE_PARTS: readonly string[] = ["Rotation", "Scale", "Pivot"];

export const usePartFolds = create<{ chosen: Readonly<Record<string, boolean>> }>(() => ({ chosen: {} }));

/** Opens or folds a part in the docked Inspector, for every thing. */
export function showPart(component: string, open = true) {
  usePartFolds.setState((s) => ({ chosen: { ...s.chosen, [component]: open } }));
}

// What was said is about the thing picked then: it goes when the pick moves.
useStudio.subscribe((s, was) => {
  if (s.selection !== was.selection && useParts.getState().said) useParts.setState({ said: null });
});

/**
 * Parts not offered: a Tween moves the thing its slot names, not the one it is on (a
 * script's `tween()` makes them), and made with nothing set it stops every step (E1003).
 */
const NOT_OFFERED = new Set(["Tween"]);

/** Words that follow "entity" in the engine's sentences without being a thing's name. */
const NOT_A_NAME = new Set(
  "a an and as at for has in is it its named names no of on or that the to which whose with".split(" "),
);

/**
 * An engine sentence in the editor's words: the engine says "entity" (its word for agents),
 * the editor says "thing". A thing with no name is one ("entity e3.0"); a named one is its
 * name ("entity hero" is "hero"). Whole words only; the names it quotes stay as they are.
 */
export function inOurWords(text: string): string {
  return (
    text
      .replace(/\b(?:the |an? )?entity (e\d+\.\d+)\b/g, "a thing with no name")
      // "entity hero" is hero; "the entity" and "an entity" are left for the plain word below.
      // (No lookbehind: the webview of an older macOS has none.)
      .replace(
        /\b((?:[Tt]he|[Aa]n?) )?entity ([a-z_][a-z0-9_]*)\b/g,
        (whole, article: string | undefined, name: string) => (article || NOT_A_NAME.has(name) ? whole : name),
      )
      .replace(/\b([Aa])n entity\b/g, "$1 thing")
      .replace(/\bentities\b/g, "things")
      .replace(/\bEntities\b/g, "Things")
      .replace(/\bentity\b/g, "thing")
      .replace(/\bEntity\b/g, "Thing")
  );
}

/**
 * Whether the thing can be a car: the engine makes one of a `Vehicle` only in a 3D game, on a
 * thing with a `Collider` and a `Body` that is dynamic, and stops the game otherwise (E0459
 * to E0461). Anything else is not offered a `Vehicle`.
 */
export function canBeCar(components: readonly EngineComponent[], values: readonly EngineComponentValues[]): boolean {
  const part = (name: string) => values.find((c) => c.component === name);
  const kind = part("Body")?.fields.find((f) => f.name === "kind")?.value;
  return is3D(components) && part("Collider") !== undefined && kind?.kind === "text" && kind.value === "dynamic";
}

/** The parts a thing can be given: every one the game lists that it does not have, the game's own first. */
export function partsToAdd(
  components: readonly EngineComponent[],
  values: readonly EngineComponentValues[],
): { own: string[]; engine: string[] } {
  const has = new Set(values.map((c) => c.component));
  const lacks = components.filter(
    (c) =>
      !has.has(c.name) &&
      !NOT_OFFERED.has(c.name) &&
      (c.name !== "Vehicle" || c.declared || canBeCar(components, values)),
  );
  return {
    own: lacks.filter((c) => c.declared).map((c) => c.name),
    engine: lacks.filter((c) => !c.declared).map((c) => c.name),
  };
}

async function edit(component: string, add: boolean): Promise<void> {
  const { selection, entities, scene, phase, project } = useStudio.getState();
  const thing = entities.find((e) => e.id === selection);
  const file = project && scene ? projectPath(project, scene) : null;
  if (phase !== "ready" || !thing || !scene || !file) return;
  const label = thing.name ?? thing.id;
  const name = thing.name;
  const say = (text: string | null, entity = thing.id, problem = true) =>
    useParts.setState({ said: text === null ? null : { entity, text, problem } });
  // No line of this scene is the thing's: a script makes it, or another scene writes it.
  const elsewhere = add
    ? tx`${label} is not written in ${scene}: give it ${component} where it is made`
    : tx`${component} of ${label} is not a line of ${scene}: take it off where it is written`;
  if (!name) return say(elsewhere);
  let step: number;
  try {
    // What the game took as it runs is no change to load again when the file reports it.
    step = await writingScene(
      file,
      () => call(commands.engineEditPart(scene, name, component, add)),
      (step) => step > 0,
    );
  } catch (e) {
    say(errorText(e));
    // The engine refused it, and then nothing changed; the game is read again to say so.
    await refreshGame();
    return;
  }
  if (step === 0) return say(elsewhere);
  say(null);
  // A part just given is opened, so its values are seen.
  if (add) showPart(component);
  noteThingStep(add ? "partAdded" : "partRemoved", name, scene, step, component);
  // Made again, the thing has a new id, and the pick follows it by its name.
  await refreshGame();
  const now = useStudio.getState().selection;
  if (now && now !== thing.id) {
    const part = plainName(component);
    say(
      add
        ? tx`Made again to take ${part}: scripts that kept ${name} must find it again`
        : tx`Made again without ${part}: scripts that kept ${name} must find it again`,
      now,
      false,
    );
  }
  await ownEdit(scene);
  await refreshSteps();
}

export const addPart = (component: string) => edit(component, true);

/**
 * A flat place's turn, scale or pivot set on a thing without that part yet: the part is given
 * first, then the value is set (two steps on the undo stack; InspectorPlace.tsx).
 */
export async function givePlacePart(component: string): Promise<void> {
  const lacks = !useStudio.getState().values.some((c) => c.component === component);
  if (lacks && PLACE_PARTS.includes(component)) await addPart(component);
}

/** How many of a mark's files are names (the thing, the part) before the files it touched. */
export function namesOf(d: TrialDecision): number {
  const what = d.kind === "thingBack" || d.kind === "thingAgain" ? d.what : d.kind;
  if (what === "partAdded" || what === "partRemoved") return 2;
  return what === "added" || what === "removed" || what === "copied" ? 1 : 0;
}
export const removePart = (component: string) => edit(component, false);

/**
 * What the rail says of a part put on a thing or taken off, or of a thing made by hand, and
 * of that undone or done again; nothing for any other mark. A part's mark names the thing,
 * then the part; a new thing's, the thing.
 */
export function partMark(d: TrialDecision): string | null {
  const what = d.kind === "partAdded" || d.kind === "partRemoved" || d.kind === "added" ? d.kind : d.what;
  // A thing made by hand names only itself.
  if (what === "added") {
    const [thing = ""] = d.files;
    if (d.kind === "thingBack") return tx`Undone: Add ${thing}`;
    if (d.kind === "thingAgain") return tx`Redone: Add ${thing}`;
    return tx`Added ${thing}`;
  }
  if (what !== "partAdded" && what !== "partRemoved") return null;
  const [thing = "", part = ""] = d.files;
  const added = what === "partAdded";
  if (d.kind === "thingBack") {
    return added ? tx`Undone: Add ${part} to ${thing}` : tx`Undone: Remove ${part} from ${thing}`;
  }
  if (d.kind === "thingAgain") {
    return added ? tx`Redone: Add ${part} to ${thing}` : tx`Redone: Remove ${part} from ${thing}`;
  }
  return added ? tx`Added ${part} to ${thing}` : tx`Removed ${part} from ${thing}`;
}

/** The engine's words of how it works inside (its protocol, its frame graph, a pass, "see Physics"). */
const INSIDE_WORDS = /\bprotocol\b|frame graph|\bpass(es)?\b|\(see [^)]*\)|\bECS\b|\bcomponent\b/i;

/**
 * What the picker says of a part: the engine's first sentence of it in the editor's words, or
 * nothing where that sentence speaks of how the engine works inside: the part's name stands alone.
 */
export function partAbout(about: string | null | undefined): string | null {
  if (!about) return null;
  const first = /^[\s\S]*?[.!?](\s|$)/.exec(about.trim())?.[0].trim() ?? about.trim();
  return INSIDE_WORDS.test(first) ? null : inOurWords(first);
}
