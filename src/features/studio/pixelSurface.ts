/** Names and counts belong to the drawn thing's model, never the current selection's. */
import { useEffect, useState } from "react";
import { call, commands, type EngineComponentValues } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import type { PixelDrawn } from "./pixelDrawn";
import { useModelParts, type ModelPart } from "./modelParts";
import { useStudio } from "./store";

export function pixelSurfaceWords(drawn: PixelDrawn, file: string | null, parts: ModelPart[] | null, rough?: number) {
  const part = parts?.find((p) => p.part === drawn.part);
  const mesh = part?.mesh ?? drawn.mesh;
  // The engine's own number, counted from 0 as `frame.at` answers it: a person and an agent name the same triangle.
  const at = drawn.triangle;
  const triangles = part?.triangles;
  const triangle = at == null ? null : part ? tx`triangle ${at} of ${triangles}` : tx`triangle ${at}`;
  const primitive = drawn.primitive;
  const paint = part?.paint;
  const roughness = rough != null && rough >= 0 ? rough : paint?.roughness;
  // Four places, as the model's own material list rounds it: a file's 0.800000011920929 is 0.8.
  const rough0 = roughness == null ? null : String(Number(roughness.toFixed(4)));
  // The frame's "wood lit, rough 0.72, art/wood.png": the name, then what the paint is.
  const material = [
    part?.material ?? drawn.material,
    paint
      ? [tx("lit"), rough0 != null ? tx`rough ${rough0}` : null, paint.base_color_texture].filter(Boolean).join(", ")
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    mesh: [file, mesh, !part && primitive != null ? tx`primitive ${primitive}` : null, triangle]
      .filter(Boolean)
      .join(" · "),
    material,
  };
}
export function usePixelSurface(drawn: PixelDrawn | null | undefined, step: number) {
  const project = useStudio((s) => s.project);
  const key = drawn && project ? `${project}:${drawn.entity}:${step}` : null;
  const [read, setRead] = useState<{ key: string; values: EngineComponentValues[] } | null>(null);
  useEffect(() => {
    if (!key || !drawn) return;
    let current = true;
    void call(commands.engineEntity(drawn.entity)).then(
      (values) => {
        if (current) setRead({ key, values });
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [key, drawn]);
  const mesh = read?.key === key ? read?.values.find((v) => v.component === "Mesh") : null;
  const fileValue = mesh?.fields.find((f) => f.name === "file")?.value;
  const file = fileValue?.kind === "text" ? fileValue.value : null;
  const rough = mesh?.fields.find((f) => f.name === "roughness")?.value;
  const parts = useModelParts(file);
  return drawn
    ? pixelSurfaceWords(drawn, file, parts, rough?.kind === "number" ? (rough.value ?? undefined) : undefined)
    : null;
}
