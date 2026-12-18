import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/look-r251.json";

const sent = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: sent,
}));
vi.mock("./modelParts", () => ({ useModelParts: () => null }));
import { DockedPart } from "./InspectorPart";
import { usePartFolds } from "./parts";
import { useStudio } from "./store";

const schemas = fixture.components as EngineComponent[];
function show(name: string, changed: Record<string, number | string> = {}) {
  const schema = schemas.find((c) => c.name === name)!;
  const values: EngineComponentValues = {
    component: name,
    fields: schema.fields.map((f) => ({
      name: f.name,
      value: f.name in changed ? ({ ...f.default, value: changed[f.name] } as typeof f.default) : f.default,
    })),
  };
  useStudio.setState({ values: [values] });
  return render(<DockedPart values={values} schema={schema} own={false} />);
}
beforeEach(() => {
  sent.mockClear();
  useStudio.setState({ selection: "e0.0", entities: [], components: schemas, values: [], project: null });
  usePartFolds.setState({ chosen: Object.fromEntries(schemas.map((s) => [s.name, true])) });
});
afterEach(cleanup);

describe("the pinned engine's look rows", () => {
  it("keeps inherited paint distinct from zero, accepts an override, and can return to the model", () => {
    show("Mesh");
    expect(screen.getByRole("button", { name: "Mesh roughness" })).toHaveTextContent("From model");
    fireEvent.click(screen.getByRole("button", { name: "Mesh roughness" }));
    fireEvent.click(screen.getByText("Set a value…"));
    expect(screen.queryByRole("slider", { name: "Mesh roughness slider" })).toBeNull();
    const input = screen.getByRole("textbox", { name: "Mesh roughness" });
    fireEvent.change(input, { target: { value: "0.25" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(sent).toHaveBeenCalledWith("studio.setField", {
      component: "Mesh",
      field: "roughness",
      value: { kind: "number", value: 0.25 },
      now: false,
    });
    cleanup();
    show("Mesh", { roughness: 0.25, metallic: 0 });
    for (const field of ["roughness", "metallic"]) {
      expect(screen.queryByRole("slider", { name: `Mesh ${field} slider` })).toBeNull();
      expect(screen.getByRole("textbox", { name: `Mesh ${field}` })).toBeVisible();
    }
    fireEvent.click(screen.getByRole("button", { name: "More for Rough" }));
    fireEvent.click(screen.getByText("Use model roughness"));
    expect(sent).toHaveBeenCalledWith("studio.setField", {
      component: "Mesh",
      field: "roughness",
      value: { kind: "number", value: -1 },
    });
  });

  it("offers model, see-through and solid as paint choices while preserving the engine's values", async () => {
    show("Mesh");
    const blend = screen.getByRole("button", { name: "Mesh blend" });
    expect(blend).toHaveTextContent("From model");
    fireEvent.click(blend);
    fireEvent.click(await screen.findByText("alpha"));
    expect(sent).toHaveBeenCalledWith("studio.setField", {
      component: "Mesh",
      field: "blend",
      value: { kind: "text", value: "blend" },
      now: false,
    });
  });

  it("keeps opacity bounded, tint a colour, and glow strength free to exceed one", () => {
    show("Opacity");
    expect(screen.getByRole("slider", { name: "Opacity alpha slider" })).toHaveAttribute("max", "1");
    cleanup();
    show("Tint");
    expect(screen.getByLabelText("Tint color colour")).toHaveAttribute("type", "color");
    cleanup();
    show("Emission", { strength: 3 });
    expect(screen.getByText("Strength")).toBeInTheDocument();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Emission strength" })).toHaveValue("3");
    expect(screen.getByLabelText("Emission color colour")).toHaveAttribute("type", "color");
  });

  it("shows every emitter field, with read-only fired, degrees, seconds, colours and a bounded addition", () => {
    show("Emitter", { life: 1.25, spread: 30.5 });
    expect(screen.getByRole("status", { name: "Emitter fired" })).toHaveTextContent("0");
    expect(screen.queryByRole("textbox", { name: "Emitter fired" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Emitter spread" })).toHaveValue("30.5°");
    const life = screen.getByRole("textbox", { name: "Emitter life" });
    expect(life).toHaveValue("1.25 s");
    fireEvent.change(life, { target: { value: "2 s" } });
    fireEvent.keyDown(life, { key: "Enter" });
    expect(sent).toHaveBeenCalledWith("studio.setField", {
      component: "Emitter",
      field: "life",
      value: { kind: "number", value: 2 },
      now: false,
    });
    expect(screen.getByRole("slider", { name: "Emitter add slider" })).toHaveAttribute("max", "1");
    for (const field of ["color", "color_end"])
      expect(screen.getByLabelText(`Emitter ${field} colour`)).toHaveAttribute("type", "color");
    for (const field of ["seed", "speed", "gravity", "size", "size_end", "layer"]) {
      expect(screen.getByRole("textbox", { name: `Emitter ${field}` })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /Let go/ })).toBeNull();
  });
});
