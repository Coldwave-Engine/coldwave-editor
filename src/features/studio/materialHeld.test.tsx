/** A model's Rough and Metal overrides are numbers from 0 to 1: nothing typed or dragged leaves that. */
import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/look-r251.json";
import { MeshMaterial } from "./MeshMaterial";
import { useStudio } from "./store";

const sent = vi.hoisted(() => vi.fn());
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: sent,
}));
vi.mock("./modelParts", () => ({ useModelParts: () => null }));
const schema = (fixture.components as EngineComponent[]).find((s) => s.name === "Mesh")!;
const mesh = (changed: Record<string, number>): EngineComponentValues => ({
  component: "Mesh",
  fields: schema.fields.map((f) => ({
    name: f.name,
    value: { ...f.default, value: changed[f.name] ?? f.default.value } as typeof f.default,
  })),
});
const written = () =>
  sent.mock.calls
    .filter(([id, arg]) => id === "studio.setField" && arg.value !== undefined)
    .map(([, arg]) => [arg.field, arg.value.value]);
beforeEach(() => {
  sent.mockReset().mockResolvedValue(undefined);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  useStudio.setState({ project: null, values: [], selection: null });
});

it("holds a typed override to 0..1: 5 is written as 1, and a negative number as 0, never as the model's own", () => {
  render(<MeshMaterial values={mesh({ roughness: 0.25, metallic: 0.5 })} schema={schema} />);
  const rough = screen.getByRole("textbox", { name: "Mesh roughness" });
  fireEvent.change(rough, { target: { value: "5" } });
  fireEvent.keyDown(rough, { key: "Enter" });
  const metal = screen.getByRole("textbox", { name: "Mesh metallic" });
  fireEvent.change(metal, { target: { value: "-0.13" } });
  fireEvent.keyDown(metal, { key: "Enter" });
  expect(written()).toEqual([
    ["roughness", 1],
    ["metallic", 0],
  ]);
});
it("holds a drag along the label to 0..1 at both ends", () => {
  render(<MeshMaterial values={mesh({ roughness: 0.05, metallic: 0.95 })} schema={schema} />);
  const drag = (name: string, dx: number) => {
    const label = screen.getByText(name);
    fireEvent.pointerDown(label, { button: 0, clientX: 500 });
    fireEvent.pointerMove(label, { clientX: 500 + dx });
    fireEvent.pointerUp(label, { clientX: 500 + dx });
  };
  drag("Rough", -400);
  drag("Metal", 400);
  expect(written()).toEqual([
    ["roughness", 0],
    ["metallic", 1],
  ]);
});
it("leaves the reset to the model as the one way below 0", () => {
  render(<MeshMaterial values={mesh({ roughness: 0.25 })} schema={schema} />);
  fireEvent.click(screen.getByRole("button", { name: "More for Rough" }));
  fireEvent.click(screen.getByText("Use model roughness"));
  expect(written()).toEqual([["roughness", -1]]);
});
