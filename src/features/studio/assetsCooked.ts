/**
 * A game's assets as the engine answers them: every file the game loads (`assets.sources`),
 * and what the cook makes of one (`assets.cooked`): a picture's size, an atlas's page and each
 * frame on it, a model's parts. The Assets tab lists and opens only what these say; an engine
 * that does not answer leaves the tab to the files in the game's folder.
 */
import { useEffect, useState } from "react";
import { call, commands } from "@/platform/ipc";
import { useStudio } from "./store";

export type AssetKind = "picture" | "atlas" | "sound" | "font" | "model" | "run";

/** What a file is to the Assets tab, by its ending; null for a file it does not show (a scene, a script). */
export function assetKindOf(path: string): AssetKind | null {
  if (/^tests\/[^/]+\.run$/.test(path)) return "run";
  if (/\.atlas\.toml$/i.test(path)) return "atlas";
  if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(path)) return "picture";
  if (/\.(ogg|wav|mp3|flac)$/i.test(path)) return "sound";
  if (/\.(ttf|otf|woff2?)$/i.test(path)) return "font";
  if (/\.(glb|gltf)$/i.test(path)) return "model";
  return null;
}

export interface Listed {
  path: string;
  name: string;
  kind: AssetKind;
}

/** The assets of an `assets.sources` answer, by folder then name; null when it lists no files at all. */
export function fromSources(answer: unknown): Listed[] | null {
  const files = (answer as { files?: unknown } | null)?.files;
  if (!Array.isArray(files)) return null;
  const found: Listed[] = [];
  for (const file of files as { path?: unknown }[]) {
    if (typeof file?.path !== "string") continue;
    const kind = assetKindOf(file.path);
    if (kind) found.push({ path: file.path, name: file.path.replace(/^.*\//, ""), kind });
  }
  const folder = (a: Listed) => a.path.slice(0, Math.max(0, a.path.lastIndexOf("/")));
  return found.sort((a, b) => folder(a).localeCompare(folder(b)) || a.name.localeCompare(b.name));
}

export interface Frame {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A cooked material's look. Texture names are paths or embedded image names such as #0. */
export interface Paint {
  base_color: number[];
  metallic: number;
  roughness: number;
  emissive: number[];
  alpha_mode: string;
  alpha_cutoff: number;
  double_sided: boolean;
  base_color_texture: string | null;
  metallic_roughness_texture: string | null;
  normal_texture: string | null;
  normal_scale: number;
  occlusion_texture: string | null;
  occlusion_strength: number;
  emissive_texture: string | null;
  uv: { offset: number[]; rotation: number; scale: number[] };
}

export interface Part {
  part: number;
  mesh: string;
  material: string;
  /** Absent from older engines. */
  paint?: Paint | null;
  vertices: number;
  triangles: number;
  left_out: number;
}

/** What the cook made of a file, as the engine answers it; every field null where it does not apply. */
export interface Cooked {
  path: string;
  importer: string | null;
  picture: { width: number; height: number } | null;
  frames: Frame[] | null;
  parts: Part[] | null;
  problem: string | null;
}

/** How many meshes a model's parts are cut from. */
export const meshCount = (parts: readonly Part[]) => new Set(parts.map((p) => p.mesh)).size;

/** Whether a picture's name is an atlas's: a `.atlas.toml` file. */
export const isAtlas = (path: string) => /\.atlas\.toml$/i.test(path);

/** A frame much wider than tall takes the whole row of the opened atlas. */
export const wideFrame = (f: Frame) => f.w > 3 * f.h;

/**
 * Where a frame of an atlas is drawn from, by the atlas's own text: the sheet it is cut from
 * (`sheet = "…"`), or else the file each of its `pictures` patterns makes of the frame's name
 * (`hero/*.png` and `run_0` give `hero/run_0.png`). Paths are relative to the game's folder;
 * the atlas's folder is `folder` ("" for the game's own).
 */
export function atlasSource(text: string, folder: string): { sheet: string } | { patterns: string[] } | null {
  const at = (name: string) => (folder ? `${folder}/${name}` : name).replace(/(^|\/)\.\//g, "$1");
  const sheet = /^\s*sheet\s*=\s*"([^"]+)"/m.exec(text)?.[1];
  if (sheet) return { sheet: at(sheet) };
  const list = /^\s*pictures\s*=\s*\[([^\]]*)\]/m.exec(text)?.[1];
  const patterns = list ? [...list.matchAll(/"([^"]+)"/g)].map((m) => at(m[1]!)) : [];
  return patterns.length ? { patterns } : null;
}

/** The files a frame named `name` may be drawn from, in the order the patterns are written. */
export const frameFiles = (patterns: readonly string[], name: string) =>
  patterns.filter((p) => p.includes("*")).map((p) => p.replace("*", name));

/** What the engine says the cook makes of `path`, for the game as it is loaded; null until it says, "refused" if it does not. */
export function useCooked(path: string | null): Cooked | "refused" | null {
  const project = useStudio((s) => s.project);
  const info = useStudio((s) => s.info);
  const key = project && path ? `${project}\n${path}` : null;
  const [read, setRead] = useState<{ key: string; cooked: Cooked | "refused" } | null>(null);
  useEffect(() => {
    if (!key || !path) return;
    let current = true;
    void call(commands.engineRead("assets.cooked", JSON.stringify({ path })))
      .then(
        (said) => {
          const cooked = JSON.parse(said) as Partial<Cooked>;
          return cooked && "importer" in cooked ? (cooked as Cooked) : ("refused" as const);
        },
        () => "refused" as const,
      )
      .then((cooked) => current && setRead({ key, cooked }));
    return () => {
      current = false;
    };
  }, [key, path, info]);
  return key && read?.key === key ? read.cooked : null;
}
