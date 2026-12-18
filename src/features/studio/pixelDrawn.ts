/** r251's visible triangle is separate from the ray's collider hits. Older engines omit it. */
import type { PixelHit } from "./pixelAsk";

export interface PixelLight {
  kind?: string;
  name?: string | null;
  share?: number;
  why?: string;
}

export interface PixelDrawn {
  entity: string;
  name?: string | null;
  mesh?: string | null;
  material?: string | null;
  part?: number;
  primitive?: number;
  triangle?: number;
  distance?: number;
  point?: number[];
  color?: number[];
  masked?: boolean;
  unread?: string[];
  /** Includes haze as kind = haze; its share and explanation are the engine's. */
  light?: PixelLight[];
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function drawnOf(raw: unknown): PixelDrawn | null | undefined {
  if (raw === undefined) return undefined;
  if (!record(raw) || typeof raw.entity !== "string") return null;
  const drawn: PixelDrawn = { entity: raw.entity };
  for (const key of ["name", "mesh", "material"] as const) {
    if (typeof raw[key] === "string" || raw[key] === null) drawn[key] = raw[key];
  }
  for (const key of ["part", "primitive", "triangle", "distance"] as const) {
    if (typeof raw[key] === "number" && Number.isFinite(raw[key])) drawn[key] = raw[key];
  }
  for (const key of ["point", "color"] as const) {
    if (Array.isArray(raw[key]) && raw[key].every((n) => typeof n === "number" && Number.isFinite(n)))
      drawn[key] = raw[key];
  }
  if (typeof raw.masked === "boolean") drawn.masked = raw.masked;
  if (Array.isArray(raw.unread)) drawn.unread = raw.unread.filter((s): s is string => typeof s === "string");
  if (Array.isArray(raw.light))
    drawn.light = raw.light.filter(record).map((light) => {
      const read: PixelLight = {};
      for (const key of ["kind", "why"] as const) if (typeof light[key] === "string") read[key] = light[key];
      if (typeof light.name === "string" || light.name === null) read.name = light.name;
      if (typeof light.share === "number" && Number.isFinite(light.share)) read.share = light.share;
      return read;
    });
  return drawn;
}

/** With no drawn field, keep the older ray explanation. Explicit null means no triangle. */
export function pixelFront(
  hits: PixelHit[],
  drawn: PixelDrawn | null | undefined,
): Omit<PixelHit, "layer" | "alpha"> | undefined {
  if (drawn === undefined) return hits[0];
  if (drawn === null) return undefined;
  const hit = hits.find((h) => h.entity === drawn.entity);
  return {
    entity: drawn.entity,
    name: drawn.name ?? null,
    kind: "Mesh",
    pass: hit?.pass ?? null,
    material: drawn.material ?? null,
    part: { mesh: drawn.mesh ?? null, material: drawn.material ?? null, primitive: drawn.primitive ?? null },
  };
}
