/**
 * What is at a pixel of the picture, as the card at that pixel says it (depth frame 4): the
 * engine's own answer (`frame.at`), the one in front first, with the pass that drew it, and the
 * order the frame's passes run in (`render.passes`). In 2D the hits are what was drawn there. In
 * 3D they are what the ray through the pixel meets: a mesh by its triangles, or a body by its
 * collider, the nearest first; a collider's hit is said as the nearest body, never as what the
 * picture shows.
 */
import { drawnOf, type PixelDrawn } from "./pixelDrawn";
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";
import { useStudio } from "./store";

export interface PixelHit {
  entity: string;
  name: string | null;
  /** What met or drew it: `Sprite`, `Rect`, `Tilemap`…; in 3D `Mesh`, or `Collider` for a body. */
  kind: string;
  layer: number;
  alpha: number;
  /** The pass that drew it ("layers", "meshes"). */
  pass: string | null;
  /** The material the engine names it by, when it names one. */
  material: string | null;
  /** In 3D, the part of the model the ray met. */
  part: { mesh: string | null; material: string | null; primitive: number | null } | null;
}

export interface FramePass {
  name: string;
  into: string | null;
}

interface PixelCardState {
  /** The pixel asked about, x from the left and y from the top, in the picture's pixels. */
  at: { x: number; y: number } | null;
  step: number;
  hits: PixelHit[] | null;
  /** Omitted by older engines; null when no triangle draws at this pixel. */
  drawn?: PixelDrawn | null;
  /** The frame's passes in the order they run; empty from an engine that does not say. */
  passes: FramePass[];
  problem: string | null;
}

const none: PixelCardState = { at: null, step: 0, hits: null, drawn: undefined, passes: [], problem: null };
export const usePixelCard = create<PixelCardState>(() => none);

let asked = 0;

const read = async (method: string, params: Record<string, unknown>) =>
  JSON.parse(await call(commands.engineRead(method, JSON.stringify(params)))) as Record<string, unknown>;

/** A hit as the card reads it, from the engine's record. */
export function hitOf(raw: Record<string, unknown>): PixelHit {
  const part = raw.part as Record<string, unknown> | null | undefined;
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    entity: String(raw.entity ?? ""),
    name: text(raw.name),
    kind: String(raw.kind ?? ""),
    layer: Number(raw.layer ?? 0),
    alpha: Number(raw.alpha ?? 255),
    pass: text(raw.pass),
    material: text(raw.material),
    part: part
      ? {
          mesh: text(part.mesh),
          material: text(part.material),
          primitive: typeof part.primitive === "number" ? part.primitive : null,
        }
      : null,
  };
}

/** Asks what is at a pixel of the picture (frame units, y up, as the Why? tool presses), for the card at it. */
export async function askPixel(x: number, y: number): Promise<void> {
  const picture = useStudio.getState().picture;
  if (!picture) return;
  const at = {
    x: Math.max(0, Math.min(picture.width - 1, Math.round(x))),
    y: Math.max(0, Math.min(picture.height - 1, Math.round(picture.height - y))),
  };
  const mine = ++asked;
  usePixelCard.setState({ ...none, at, step: useStudio.getState().step });
  try {
    const said = await read("frame.at", at);
    const passes = await read("render.passes", {}).catch(() => ({ passes: [] }));
    if (mine !== asked) return;
    const hits = ((said.hits as Record<string, unknown>[] | undefined) ?? []).map(hitOf);
    const order = ((passes.passes as Record<string, unknown>[] | undefined) ?? []).map((p) => ({
      name: String(p.name ?? ""),
      into: typeof p.into === "string" ? p.into : null,
    }));
    usePixelCard.setState({
      hits,
      drawn: drawnOf(said.drawn),
      passes: order,
      step: Number(said.step ?? useStudio.getState().step),
    });
  } catch (error) {
    if (mine === asked) usePixelCard.setState({ hits: [], problem: errorText(error) });
  }
}

export function closePixel(): void {
  asked++;
  usePixelCard.setState(none);
}

/** The pass that drew a hit, said with the ones before and after it: "in frame, meshes drew car, before layers". */
export function passWords(
  hit: Pick<PixelHit, "pass">,
  passes: readonly FramePass[],
): { into: string | null; after: string[]; before: string[] } {
  const at = passes.findIndex((p) => p.name === hit.pass);
  if (at < 0) return { into: null, after: [], before: [] };
  return {
    into: passes[at]!.into,
    after: passes.slice(0, at).map((p) => p.name),
    before: passes.slice(at + 1).map((p) => p.name),
  };
}
