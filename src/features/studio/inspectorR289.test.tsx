// @vitest-environment jsdom
/** r289's parts in the Inspector: a Mesh's far, Tints as a colour for each material of the model, a point light's shadows. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/arm-3d-r556.json";

const sent = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: sent,
}));
// The model's parts as the engine's cook names them: a named material, and one the file leaves unnamed.
vi.mock("./modelParts", () => ({
  useModelParts: (file: string | null) =>
    file
      ? [
          { part: 0, mesh: "hull", material: "wax_seal", triangles: 12, vertices: 8 },
          { part: 1, mesh: "sail", material: "material 1", triangles: 2, vertices: 4 },
        ]
      : null,
}));
import { DockedPart } from "./InspectorPart";
import { usePartFolds } from "./parts";
import { useStudio } from "./store";

const schemas = fixture.components as EngineComponent[];
const valuesOf = (name: string, changed: Record<string, number | string | boolean> = {}): EngineComponentValues => {
  const schema = schemas.find((c) => c.name === name)!;
  return {
    component: name,
    fields: schema.fields.map((f) => ({
      name: f.name,
      value: f.name in changed ? ({ ...f.default, value: changed[f.name] } as typeof f.default) : f.default,
    })),
  };
};
function show(
  name: string,
  changed: Record<string, number | string | boolean> = {},
  others: EngineComponentValues[] = [],
) {
  const values = valuesOf(name, changed);
  useStudio.setState({ values: [values, ...others] });
  return render(<DockedPart values={values} schema={schemas.find((c) => c.name === name)!} own={false} />);
}
beforeEach(() => {
  sent.mockClear();
  useStudio.setState({ selection: "e0.0", entities: [], components: schemas, values: [], project: null });
  usePartFolds.setState({ chosen: Object.fromEntries(schemas.map((s) => [s.name, true])) });
});
afterEach(cleanup);

describe("r289's parts in the Inspector", () => {
  it("shows a Mesh's far as how far it is drawn, in metres", () => {
    show("Mesh", { file: "ship.glb", far: 40 });
    expect(screen.getByText("Drawn to")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Mesh far" })).toHaveProperty("value", "40.0 m");
  });

  it("lists each material of the model with its tint, and writes the list as the engine reads it", () => {
    const mesh = valuesOf("Mesh", { file: "ship.glb" });
    show("Tints", { list: "wax_seal = 0xff3020" }, [mesh]);
    const rows = screen.getByRole("list", { name: "Colour by material" }).querySelectorAll("[data-tint]");
    expect([...rows].map((r) => [r.getAttribute("data-tint"), r.hasAttribute("data-set")])).toEqual([
      ["wax_seal", true],
      ["#1", false],
    ]);
    fireEvent.change(screen.getByLabelText("material 1 colour"), { target: { value: "#2050ff" } });
    expect(sent).toHaveBeenLastCalledWith("studio.setField", {
      component: "Tints",
      field: "list",
      value: { kind: "text", value: "wax_seal = 0xff3020, #1 = 0x2050ff" },
    });
    fireEvent.click(screen.getByRole("button", { name: "No tint for wax_seal" }));
    expect(sent).toHaveBeenLastCalledWith("studio.setField", {
      component: "Tints",
      field: "list",
      value: { kind: "text", value: "" },
    });
  });

  it("says Tints needs a Mesh on a thing without one", () => {
    show("Tints");
    expect(screen.getByText("Tints colour the materials of a thing's Mesh: this thing has none.")).toBeTruthy();
  });

  it("lets a point light cast shadows, as r289's lights do", () => {
    show("Light", { kind: "point", shadows: false });
    expect(screen.getByRole("checkbox", { name: /Light shadows/ })).toBeTruthy();
  });
});
