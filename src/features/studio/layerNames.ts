/**
 * The names a game gives its drawing layers (`[layers]` in its project file), as the engine
 * says them on the `layer` field of each part that draws (`world.components`: `names`). A
 * layer is a whole number and stays one: the Inspector offers it as a choice of names beside
 * its number ("actors ▾  # 3", frame F3) and says the name in its head, and what it writes is
 * the number. A game that names none, and an engine that says none, has plain numbers.
 */
import type { EngineComponent, EngineComponentValues, EngineLayer } from "@/platform/ipc";

/** The names the engine says for `part`'s `layer`; none when it says none. */
export function layerNames(components: readonly EngineComponent[], part: string): readonly EngineLayer[] {
  return components.find((c) => c.name === part)?.fields.find((f) => f.name === "layer")?.names ?? [];
}

/** The name of the layer `number`, when the game gives it one. */
export function layerName(names: readonly EngineLayer[], number: number): string | null {
  return names.find((layer) => layer.number === number)?.name ?? null;
}

/**
 * What the choice of a layer offers: each named layer by its number, lowest first as the engine
 * lists them, and the layer the thing is on when it has no name, so that the choice never shows
 * a name the thing is not on.
 */
export function layerChoices(names: readonly EngineLayer[], number: number): number[] {
  const named = names.map((layer) => layer.number);
  return named.includes(number) ? named : [...named, number];
}

/** The parts that draw a flat thing, whose size and layer the place shows; the first a thing has. */
export const DRAWERS: readonly string[] = ["Sprite", "Rect", "Shape", "Text", "Tilemap"];

/** The name of the layer the thing with these parts is drawn on, when the game names it. */
export function layerNameOf(
  values: readonly EngineComponentValues[],
  components: readonly EngineComponent[],
): string | null {
  for (const part of DRAWERS) {
    const held = values.find((c) => c.component === part);
    if (!held) continue;
    const layer = held.fields.find((f) => f.name === "layer")?.value;
    if (layer?.kind !== "int" || layer.value === null) return null;
    return layerName(layerNames(components, part), layer.value);
  }
  return null;
}
