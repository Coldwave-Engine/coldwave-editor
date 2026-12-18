import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import paint from "../../../e2e/fixtures/studio/paint-r251.json";
import recorded from "../../../e2e/fixtures/studio/assets-cooked-r556.json";
import { ModelPaint } from "./ModelPaint";
import { ModelRows } from "./InspectorSolid";
import { AssetOpened } from "./AssetOpen";
import { ViewerModel } from "./ViewerModel";

vi.mock("./modelParts", () => ({ useModelParts: () => recorded.car.cooked["box.glb"].parts }));
vi.mock("./assetsCooked", async (original) => ({
  ...(await original<typeof import("./assetsCooked")>()),
  useCooked: () => recorded.car.cooked["box.glb"],
}));
vi.mock("./modelPicture", () => ({ useModelPicture: () => null }));
afterEach(cleanup);

it("shows the recorded model's material values without editable controls", () => {
  const { container } = render(<ModelPaint paint={paint.plain} />);
  const rows = [...container.querySelectorAll("dl > div")].map((row) => row.textContent);
  expect(rows).toEqual([
    "Base colour#ffffff",
    "Opacity1",
    "Metal0",
    "Rough0.8",
    "Glow0, 0, 0",
    "Blendopaque",
    "Double-sidedNo",
    "PicturesNone",
  ]);
  expect(container.querySelector("input, button, select")).toBeNull();
  expect(container.querySelector("dd [aria-hidden]")).toHaveAttribute("style", expect.stringContaining("255"));
});

it("shows embedded picture names, cut-out, translucency and all picture roles without guessing", () => {
  const { container, rerender } = render(<ModelPaint paint={paint.textured} />);
  fireEvent.click(container.querySelector("summary")!);
  expect(screen.getByText("embedded image 0")).toBeVisible();
  // Deliberate branch variants of the recorded paint, not recorded engine answers.
  rerender(
    <ModelPaint
      paint={{
        ...paint.textured,
        alpha_mode: "mask",
        alpha_cutoff: 0.25,
        double_sided: true,
        metallic_roughness_texture: "metal.png",
        normal_texture: "normal.png",
        emissive_texture: "glow.png",
        occlusion_texture: "shade.png",
      }}
    />,
  );
  for (const text of [
    "cut-out",
    "0.25",
    "Yes",
    "metal.png",
    "normal.png",
    "glow.png",
    "shade.png",
    "Normal scale",
    "Occlusion",
    "Turn",
  ])
    for (const el of screen.getAllByText(text)) expect(el).toBeVisible();
  rerender(<ModelPaint paint={{ ...paint.plain, alpha_mode: "blend" }} />);
  expect(screen.getByText("alpha")).toBeVisible();
  expect(screen.queryByText("Cut-out at")).toBeNull();
  rerender(<ModelPaint paint={{ ...paint.plain, alpha_mode: "future-mode" }} />);
  expect(screen.getByText("future-mode")).toBeVisible();
  rerender(<ModelPaint />);
  expect(container).toBeEmptyDOMElement();
  rerender(<ModelPaint paint={null} />);
  expect(container).toBeEmptyDOMElement();
});

it("places the same model paint in Assets, the viewer and the Inspector's existing part rows", () => {
  for (const surface of [
    <ModelRows file="box.glb" />,
    <AssetOpened path="box.glb" words="" onBack={vi.fn()} />,
    <ViewerModel path="box.glb" shown={{ say: vi.fn(), play: vi.fn() }} />,
  ]) {
    const { container } = render(surface);
    expect(container.querySelectorAll("[data-model-paint]")).toHaveLength(1);
    fireEvent.click(container.querySelector("summary")!);
    expect(screen.getByText("Rough")).toBeVisible();
    expect(screen.getByText("0.8")).toBeVisible();
    cleanup();
  }
});
