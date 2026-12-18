import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/look-r251.json";
import paint from "../../../e2e/fixtures/studio/paint-r251.json";
import { PixelLighting } from "./PixelLighting";
import { MeshMaterial } from "./MeshMaterial";
import { DockedPart } from "./InspectorPart";
import { ModelPaint } from "./ModelPaint";
import { usePartFolds } from "./parts";
import { useStudio } from "./store";
const sent = vi.hoisted(() => vi.fn());
const modelParts = vi.hoisted(() => vi.fn());
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: sent,
}));
vi.mock("./modelParts", () => ({ useModelParts: modelParts }));
const schemas = fixture.components as EngineComponent[];
function values(name: string, changed: Record<string, number | string> = {}): EngineComponentValues {
  return {
    component: name,
    fields: schemas
      .find((s) => s.name === name)!
      .fields.map((f) => ({
        name: f.name,
        value: { ...f.default, value: changed[f.name] ?? f.default.value } as typeof f.default,
      })),
  };
}
beforeEach(() => {
  sent.mockClear();
  modelParts.mockReturnValue(null);
  usePartFolds.setState({ chosen: {} });
  useStudio.setState({ project: null, values: [], selection: null });
});
it("groups lights under one label, percentages and metre distances, without repeating the kind", () => {
  const { container } = render(
    <PixelLighting
      drawn={{
        entity: "e1",
        triangle: 10,
        light: [
          { name: "sky", kind: "sky", share: 0.058, why: "the sky's light, everywhere" },
          { name: "lamp", kind: "point", share: 0.843, why: "1.95 away, 0.648 of its light left there" },
          {
            name: "sky",
            kind: "haze",
            share: 0.099,
            why: "3.95 away: 0.099 of the way into the horizon (the haze is from 2 to 12)",
          },
        ],
      }}
    />,
  );
  expect(screen.getAllByText("Light")).toHaveLength(1);
  expect(screen.getByText("84%")).toBeVisible();
  expect(container).toHaveTextContent("1.95 m");
  expect(container).not.toHaveTextContent("Point");
  expect(container.querySelector('[data-row="triangle"]')).toBeNull();
});
it("shows Surface without an empty field, scrub numbers and an overflow reset", () => {
  const { container } = render(
    <MeshMaterial
      values={values("Mesh", { roughness: 0.25, metallic: 0 })}
      schema={schemas.find((s) => s.name === "Mesh")}
    />,
  );
  expect(container.querySelector('[data-row="material"]')).toHaveTextContent("lit");
  expect(screen.queryByRole("textbox", { name: "Mesh material" })).toBeNull();
  expect(screen.queryByRole("slider", { name: "Mesh roughness slider" })).toBeNull();
  expect(screen.getByText("Rough")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Mesh roughness" })).toHaveValue("0.25");
  fireEvent.click(screen.getByRole("button", { name: "More for Rough" }));
  fireEvent.click(screen.getByText("Use model roughness"));
  expect(sent).toHaveBeenCalledWith("studio.setField", {
    component: "Mesh",
    field: "roughness",
    value: { kind: "number", value: -1 },
  });
});
it("folds default look parts even when treated as the game's own and has only one Tint", () => {
  render(
    <>
      {["Opacity", "Tint", "Emission"].map((name) => (
        <DockedPart key={name} values={values(name)} schema={schemas.find((s) => s.name === name)} own />
      ))}
      <MeshMaterial values={values("Mesh")} schema={schemas.find((s) => s.name === "Mesh")} />
    </>,
  );
  for (const name of ["Opacity", "Colour multiplier", "Emission"])
    expect(screen.getByRole("button", { name })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getAllByText("Tint", { exact: true })).toHaveLength(1);
});
it("keeps material details folded under a one-line summary, with short labels and a unit on the value", () => {
  const { container } = render(<ModelPaint paint={paint.textured} />);
  const details = container.querySelector("details");
  expect(details).not.toBeNull();
  expect(details).not.toHaveAttribute("open");
  fireEvent.click(screen.getByText(/opaque · rough/));
  expect(screen.queryByText("Picture turn (rad)")).toBeNull();
  expect(screen.getByText("Turn")).toBeInTheDocument();
  expect(within(details!).getByText("0 rad")).toBeInTheDocument();
  expect(screen.getByText("embedded image 0")).toBeInTheDocument();
});

it("links the named surface and only the textures answered by the model", () => {
  modelParts.mockReturnValue([
    {
      part: 0,
      mesh: "boards",
      material: "wood",
      triangles: 12,
      vertices: 24,
      paint: { ...paint.plain, base_color_texture: "art/wood.png", normal_texture: "art/wood_n.png" },
    },
  ]);
  render(
    <MeshMaterial
      values={values("Mesh", { material: "materials/wood.wgsl", file: "models/crate.glb" })}
      schema={schemas.find((s) => s.name === "Mesh")}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "lit · materials/wood.wgsl" }));
  expect(sent).toHaveBeenCalledWith("studio.why.open", { file: "materials/wood.wgsl", line: 1 });
  expect(screen.getByText("Textures")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "art/wood.png" }));
  expect(sent).toHaveBeenCalledWith("studio.viewer.open", { path: "art/wood.png" });
});
