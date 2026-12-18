/**
 * What the cook makes of a model of the game (`assets.cooked`): each part with its mesh, its
 * material and how many triangles it has. Read through the engine's cache, once a file for a
 * game as it is loaded; nothing for a file the game does not load or an engine that does not say.
 */
import { useEffect, useState } from "react";
import { call, commands } from "@/platform/ipc";
import type { Paint } from "./assetsCooked";
import { useStudio } from "./store";

/** One part of a model, as the engine answers it. */
export interface ModelPart {
  part: number;
  mesh: string;
  material: string;
  /** Absent from older engines. */
  paint?: Paint | null;
  triangles: number;
  vertices: number;
}

export function useModelParts(file: string | null): ModelPart[] | null {
  const project = useStudio((s) => s.project);
  const info = useStudio((s) => s.info);
  const [read, setRead] = useState<{ key: string; parts: ModelPart[] | null } | null>(null);
  const key = project && file ? `${project}\n${file}` : null;
  useEffect(() => {
    if (!key || !file) return;
    let current = true;
    void call(commands.engineRead("assets.cooked", JSON.stringify({ path: file })))
      .then(
        (said) => (JSON.parse(said) as { parts?: ModelPart[] | null }).parts ?? null,
        () => null,
      )
      .then((parts) => current && setRead({ key, parts }));
    return () => {
      current = false;
    };
  }, [key, file, info]);
  return key && read?.key === key ? read.parts : null;
}
