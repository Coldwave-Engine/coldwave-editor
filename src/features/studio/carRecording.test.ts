/** The two-pass recorder runs this with fresh step-20 answers; the gate checks the recipe against the old recording. */
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import type { EngineComponentValues, EngineEye } from "@/platform/ipc";
import type { Vec3 } from "./project3d";
const world = vi.hoisted(() => ({ pivot: [0, 0, 0] as Vec3, eyes: [] as EngineEye[] }));
vi.mock("./move3d", () => ({ placeNow: () => world.pivot }));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ playing: false })), game: { generation: () => 1, showFrame: () => {} } };
});
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  commands: { engineEye: (eye: EngineEye) => eye },
  call: async (eye: EngineEye) => {
    world.eyes.push(eye);
    return {};
  },
}));
import { frameOf } from "./frames3d";
import { eyeAsked, lookDeep, lookFlat, orbited, REST_FOV, useOwnEye, type Eye } from "./ownEye";
import { GAME_INSET, widened } from "./DepthRoom";

type Recorded = {
  step20: { values: Record<string, EngineComponentValues[]>; frame: { width: number; height: number } };
  eye20?: { asked: EngineEye };
  more20?: { asked: EngineEye }[];
};
const room = { width: 852, height: 628 }; // The browser's 1442 × 862 window, at device scale 1.
async function derive(recorded: Recorded) {
  const { values, frame } = recorded.step20;
  const camera = frameOf(values.eye!)!;
  world.pivot = frameOf(values.car!)!.at;
  const field = values
    .eye!.find((part) => part.component === "Camera")!
    .fields.find((field) => field.name === "fov")!.value;
  if ((field.kind !== "number" && field.kind !== "int") || field.value === null)
    throw new Error("camera has no numeric field of view");
  const game: Eye = { at: camera.at, turn: camera.turn, fov: field.value };
  useOwnEye.setState({ has: true, game, eye: null, pane: room, holding: null });
  world.eyes = [];
  const orbit = eyeAsked(orbited(game, world.pivot, -20, 0), room);
  await lookFlat("top");
  await lookDeep();
  await lookFlat("front");
  await lookFlat("side");
  const holeHeight =
    Math.min((room.width - 2 * GAME_INSET) / frame.width, (room.height - 2 * GAME_INSET) / frame.height) * frame.height;
  return [
    orbit,
    ...world.eyes,
    eyeAsked(widened(game, room, holeHeight), room),
    eyeAsked(game, room),
    eyeAsked({ ...game, fov: REST_FOV }, room),
  ];
}

it("derives all eight browser eyes using the editor's camera operations", async () => {
  const old: Recorded = JSON.parse(readFileSync("e2e/fixtures/studio/car-3d.json", "utf8"));
  const eyes = await derive(old);
  // real_car reads JSON through serde_json's default decimal parser. Its one-ULP
  // difference is covered by test_record_car_r258.py; never round the editor's maths.
  expect(eyes[0]!.turn[0]).toBe(-0.12459938368270645);
  expect(old.eye20!.asked.turn[0]).toBe(-0.12459938368270644);
  const expected = [old.eye20!, ...old.more20!].map((view) => view.asked);
  expect(eyes).toHaveLength(8);
  for (let i = 0; i < eyes.length; i++) {
    for (const key of ["at", "turn"] as const)
      eyes[i]![key].forEach((n, j) => expect(n).toBeCloseTo(expected[i]![key][j]!, 9));
    for (const key of ["fov", "ortho", "width", "height"] as const) {
      if (expected[i]![key] === null) expect(eyes[i]![key]).toBeNull();
      else expect(eyes[i]![key]).toBeCloseTo(expected[i]![key]!, 9);
    }
  }
  const input = process.env.CAR_RECORDING_FIRST_PASS;
  const output = process.env.CAR_RECORDING_EYES;
  if (input || output) {
    if (!input || !output) throw new Error("both CAR_RECORDING_FIRST_PASS and CAR_RECORDING_EYES are required");
    const fresh = await derive(JSON.parse(readFileSync(input, "utf8")) as Recorded);
    expect(fresh).toHaveLength(8);
    writeFileSync(output, JSON.stringify(fresh, null, 2) + "\n");
  }
});
