import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { call } from "@/platform/ipc";
import fixture from "../../../e2e/fixtures/studio/surface-r251.json";
import { drawnOf, pixelFront } from "./pixelDrawn";
import { PixelCard } from "./PixelCard";
import { PixelLighting } from "./PixelLighting";
import { askPixel, closePixel, hitOf, usePixelCard } from "./pixelAsk";
import { useStudio } from "./store";

vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return { ...actual, call: vi.fn(), commands: { ...actual.commands, engineRead: vi.fn() } };
});
vi.mock("./Rulers", () => ({
  usePlaced: () => ({ left: 0, top: 0, width: 960, height: 540, stageWidth: 1000, stageHeight: 600 }),
}));
vi.mock("./ThingsList", () => ({ useThingRows: () => [] }));
afterEach(cleanup);
beforeEach(() => {
  vi.mocked(call).mockReset();
  closePixel();
});

it("keeps the real visible triangle distinct from the nearer collider", () => {
  const drawn = drawnOf(fixture.at.drawn);
  expect(drawn).toEqual(fixture.at.drawn);
  const hits = fixture.at.hits.map(hitOf);
  expect(hits[0]!.kind).toBe("Collider");
  expect(pixelFront(hits, drawn)).toMatchObject({
    entity: fixture.at.drawn.entity,
    name: "veil",
    kind: "Mesh",
    material: "material 0",
  });
  expect(pixelFront(hits, undefined)).toBe(hits[0]);
  expect(pixelFront(hits, null)).toBeUndefined();
  expect(drawnOf(undefined)).toBeUndefined();
  expect(drawnOf(null)).toBeNull();
  expect(drawnOf({ entity: "old" })).toEqual({ entity: "old" });
});

it("shows every recorded light share and haze explanation, and names the lights that give nothing", () => {
  const { container } = render(<PixelLighting drawn={drawnOf(fixture.at.drawn)!} />);
  expect(container.querySelector('[data-row="triangle"]')).toBeNull();
  expect(container.querySelectorAll('[data-row="light"]')).toHaveLength(1);
  expect(container.querySelector('[data-row="light"]')).toHaveTextContent("Haze10%");
  for (const light of fixture.at.drawn.light.filter((light) => light.share > 0))
    expect(screen.getAllByText(`${Math.round(light.share * 100)}%`).length).toBeGreaterThan(0);
  expect(screen.queryByText("0%")).toBeNull();
  for (const light of fixture.at.drawn.light.filter((light) => light.share === 0))
    expect(container.querySelector("[data-lights-nothing]")).toHaveTextContent(light.why);
  cleanup();
  render(<PixelLighting drawn={{ entity: "old" }} />);
  expect(screen.queryByText(/share/)).toBeNull();
});

it("retains drawn through the read door and clears it on an older answer and on close", async () => {
  useStudio.setState({ picture: { width: 960, height: 540 } });
  vi.mocked(call)
    .mockResolvedValueOnce(JSON.stringify(fixture.at))
    .mockResolvedValueOnce(JSON.stringify(fixture.passes));
  await askPixel(480, 270);
  expect(usePixelCard.getState().drawn).toEqual(fixture.at.drawn);
  vi.mocked(call)
    .mockResolvedValueOnce(JSON.stringify({ hits: fixture.at.hits }))
    .mockResolvedValueOnce(JSON.stringify(fixture.passes));
  await askPixel(480, 270);
  expect(usePixelCard.getState().drawn).toBeUndefined();
  closePixel();
  expect(usePixelCard.getState().at).toBeNull();
});

it("the Why card uses the drawn thing's source and keeps older and 2D answers readable", () => {
  useStudio.setState({
    picture: { width: 960, height: 540 },
    entities: fixture.entities.entities,
    components: [
      {
        name: "Transform",
        declared: null,
        fields: [{ name: "z", ty: "f32", default: { kind: "number", value: 0 }, role: null, range: null }],
      },
    ],
  });
  usePixelCard.setState({ at: { x: 480, y: 270 }, hits: fixture.at.hits.map(hitOf), drawn: drawnOf(fixture.at.drawn) });
  const refs = { stage: { current: null }, pic: { current: null } };
  const { container, rerender } = render(<PixelCard {...refs} />);
  expect(screen.getByText("veil")).toBeVisible();
  expect(screen.getByText("road.toml:25")).toBeVisible();
  expect(container.querySelector('[data-row="nearest-body"]')).toBeNull();
  expect(container.querySelector('[data-row="mesh"]')).toHaveTextContent("mesh 0 · primitive 0 · triangle 10");
  expect([...container.querySelectorAll("[data-row]")].map((el) => el.getAttribute("data-row"))).toEqual([
    "thing",
    "mesh",
    "material",
    "passes",
    "light",
  ]);
  usePixelCard.setState({ drawn: undefined });
  rerender(<PixelCard {...refs} />);
  expect(screen.getByText("body")).toBeVisible();
  expect(container.querySelector('[data-row="triangle"]')).toBeNull();
  usePixelCard.setState({ drawn: null });
  rerender(<PixelCard {...refs} />);
  expect(screen.getByText("No triangle is drawn at this pixel")).toBeVisible();
  // A 2D answer may also carry drawn: null: its ordinary draw hits still name the pixel.
  useStudio.setState({ components: [] });
  usePixelCard.setState({ hits: [hitOf({ entity: "sprite", name: "hero", kind: "Sprite" })] });
  rerender(<PixelCard {...refs} />);
  expect(screen.getByText("hero")).toBeVisible();
  expect(screen.queryByText("No triangle is drawn at this pixel")).toBeNull();
});
