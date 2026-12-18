/** Words and units of the engine's look fields (r251), on the Inspector's existing rows. */
import { tx } from "@/platform/i18n";

export function lookField(
  component: string,
  field: string,
): { title?: string; unit?: string; places?: number; swatchOnly?: boolean } {
  if (component === "Opacity" && field === "alpha") return { title: tx("Opacity") };
  if (["Tint", "Emission", "Emitter"].includes(component) && field === "color")
    return { title: tx("Colour"), swatchOnly: true };
  if (component === "Emission" && field === "strength") return { title: tx("Strength") };
  // r289: how far from the eye a thing is drawn; 0 is the project's `[lods] far`.
  if (component === "Mesh" && field === "far") return { title: tx("Drawn to"), unit: " m", places: 1 };
  if (component === "Tints" && field === "list") return { title: tx("List") };
  // A material's numbers for its shader (`p0`…`p7`): said as a person would, never by the engine's name.
  const shader = component === "Material" ? /^p(\d)$/.exec(field) : null;
  if (shader) return { title: shaderValue(Number(shader[1])) };
  if (component !== "Emitter") return {};
  switch (field) {
    case "seed":
      return { title: tx("Seed") };
    case "speed":
      return { title: tx("Speed") };
    case "gravity":
      return { title: tx("Gravity") };
    case "size":
      return { title: tx("Size") };
    case "layer":
      return { title: tx("Layer") };
    case "life":
      return { title: tx("Lifetime"), unit: " s" };
    case "spread":
      return { title: tx("Spread"), unit: "°" };
    case "size_end":
      return { title: tx("End size") };
    case "color_end":
      return { title: tx("End colour"), swatchOnly: true };
    case "add":
      return { title: tx("Additive") };
    default:
      return {};
  }
}

/** Default look parts fold even when an older schema calls them game parts. */
export function defaultLook(values: import("@/platform/ipc").EngineComponentValues): boolean {
  const defaults: Record<string, Record<string, number>> = {
    Opacity: { alpha: 1 },
    Tint: { color: 0xffffff },
    Emission: { color: 0xffffff, strength: 0 },
  };
  const expected = defaults[values.component];
  return !!expected && values.fields.every((f) => f.name in expected && f.value.value === expected[f.name]);
}

/** The shader's `index`th number of a material (`p0` is the first), in words. */
export function shaderValue(index: number): string {
  return tx`Shader value ${index + 1}`;
}
