/**
 * Whether the game is 3D, as the engine's own answer says it: a 3D game's place has depth,
 * so `z` is among the fields the engine lists for `Transform` (`world.components`). The
 * engine says it nowhere else while the game runs.
 */
import { tx } from "@/platform/i18n";
import type { EngineComponent } from "@/platform/ipc";

export function is3D(components: readonly EngineComponent[]): boolean {
  return components.some((c) => c.name === "Transform" && c.fields.some((f) => f.name === "z"));
}

/**
 * What the picture's tools do that means something on a 2D picture only: a ruler counts its
 * units, and tiles lie flat in it. On a 3D picture the same drag has no depth to it, so each of
 * these is off there, and says so. Move, Turn and Size are not among them: a 3D thing is moved
 * by its three arrows along the world's axes, turned by its three rings about them, and sized
 * by three handles along its own.
 */
export type FlatOnly = "measure" | "tiles";

/** Whether a tool of the picture is one of those. */
export const isFlatOnly = (tool: string): tool is FlatOnly => tool === "measure" || tool === "tiles";

/** Why a 2D tool is off in a 3D game. */
export function whyNotIn3D(tool: FlatOnly): string {
  if (tool === "measure") return tx("Measure counts across a 2D picture. A 3D picture has depth it cannot count");
  return tx("Tiles are painted on a 2D picture. This game is 3D");
}
