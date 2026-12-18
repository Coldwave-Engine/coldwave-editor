/**
 * The passes a thing is drawn in, as the engine compiled the frame graph (`render.passes`,
 * r191): a model in each pass that draws the meshes; a rectangle, a picture, a text, a shape
 * or a map in each pass that draws the layers its layer is between (`from` and `to`, none for
 * no bound). A thing that draws nothing, or an engine that does not say, has none.
 */
import type { EngineComponentValues } from "@/platform/ipc";

/** One pass as `render.passes` answers it: what it draws and, for layers, between which. */
export interface Pass {
  name: string;
  /** "meshes" or "layers" for a pass that draws; absent for an effect. */
  draws?: string | null;
  from?: number | null;
  to?: number | null;
}

/** The 2D parts that draw, each in its layer. */
const LAYERED = ["Rect", "Sprite", "Text", "Tilemap", "Shape"];

/** The names of the passes `values` (a thing's parts) is drawn in, in the order they run; empty when it draws in none. */
export function drawsIn(values: readonly EngineComponentValues[], passes: readonly Pass[]): string[] {
  const meshed = values.some((c) => c.component === "Mesh");
  const layers = values
    .filter((c) => LAYERED.includes(c.component))
    .map((c) => {
      const layer = c.fields.find((f) => f.name === "layer")?.value;
      return layer && (layer.kind === "int" || layer.kind === "number") ? (layer.value ?? 0) : 0;
    });
  return passes
    .filter(
      (pass) =>
        (pass.draws === "meshes" && meshed) ||
        (pass.draws === "layers" &&
          layers.some((layer) => (pass.from ?? -Infinity) <= layer && layer <= (pass.to ?? Infinity))),
    )
    .map((pass) => pass.name);
}
