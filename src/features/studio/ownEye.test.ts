import { CAR_RECORDING } from "../../../e2e/carRecording";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rayAt } from "./axis3d";
import {
  aheadOf,
  dollied,
  eyeAsked,
  flatEye,
  flatOf,
  panned,
  eyeLacks,
  orbited,
  rounded,
  triadOf,
  type Eye,
} from "./ownEye";
import { frameOf } from "./frames3d";

/** What the selected recording answers for the car game: its camera's own numbers, and the matrix it drew with. */
const CAR = JSON.parse(readFileSync(`e2e/fixtures/studio/${CAR_RECORDING}`, "utf8")) as {
  step20: { values: Record<string, never>; frame: { width: number; height: number; viewProjection: number[] } };
};
const own = frameOf(CAR.step20.values.eye as never)!;
const M = CAR.step20.frame.viewProjection;
const [W, H] = [CAR.step20.frame.width, CAR.step20.frame.height];
const eye: Eye = { at: own.at, turn: own.turn, fov: 60 };
const far = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((n, i) => n - b[i]!));

describe("an eye of the editor's own on a 3D game", () => {
  it("looks the way the engine's camera does: down its own -z, as the picture's middle shows", () => {
    const sight = rayAt(M, W / 2, H / 2, W, H)!;
    expect(far(aheadOf(eye), sight.dir)).toBeLessThan(1e-4);
  });

  it("goes round a point of the world and keeps looking at it, as far from it as it was", () => {
    const pivot: [number, number, number] = [0, 1, -4];
    const round = orbited(eye, pivot, 30, 0);
    expect(far(round.at, pivot)).toBeCloseTo(far(eye.at, pivot), 9);
    // Round the world's y: no higher, no lower.
    expect(round.at[1]).toBeCloseTo(eye.at[1], 9);
    const to = [0, 1, 2].map((i) => (pivot[i]! - round.at[i]!) / far(round.at, pivot));
    expect(far(aheadOf(round), to)).toBeLessThan(1e-9);
    expect(round.fov).toBe(60);
    // Over the top it stops short of straight down, and never rolls.
    const up = orbited(eye, pivot, 0, 500);
    expect(aheadOf(up)[1]).toBeGreaterThan(-0.9999);
    expect(aheadOf(up)[1]).toBeLessThan(-0.99);
    // Nothing asked, nothing changed but where it looks: at the point.
    expect(far(orbited(eye, pivot, 0, 0).at, eye.at)).toBeLessThan(1e-9);
  });

  it("says where the world's axes point on the picture, from the camera's matrix alone", () => {
    const triad = triadOf(M, W, H)!;
    // The car game's camera looks down from the +x, +z side: y up the picture, x to the right, z to the left and at it.
    const of = (axis: string) => triad.find((t) => t.axis === axis)!;
    expect(of("y").y).toBeGreaterThan(0.8);
    expect(of("x").x).toBeGreaterThan(0.3);
    expect(of("z").x).toBeLessThan(-0.3);
    expect(of("z").z).toBeGreaterThan(0);
    for (const t of triad) expect(Math.hypot(t.x, t.y, t.z)).toBeCloseTo(1, 3);
  });

  it("knows an engine without an eye by its refusal: r185 names the parameter it does not take", () => {
    // r185's own words for `frame.at` asked with an eye.
    expect(
      eyeLacks({
        kind: "invalidInput",
        message: 'E0413: frame.at: it has no parameter "eye". It takes {x: integer, y: integer, view?: record}.',
      }),
    ).toBe(true);
    expect(eyeLacks({ kind: "invalidInput", message: 'E0412: there is no command or method named "frame.at".' })).toBe(
      true,
    );
    expect(eyeLacks({ kind: "invalidInput", message: "E0449: an eye's turn is four numbers" })).toBe(false);
  });

  it("dollies toward the point it goes round, never through it, and keeps looking the same way", () => {
    const eye = {
      at: [4, 2, 6] as [number, number, number],
      turn: [0, 0, 0, 1] as [number, number, number, number],
      fov: 60,
    };
    const pivot: [number, number, number] = [0, 0, 0];
    const far = (a: readonly number[]) => Math.hypot(a[0]! - pivot[0], a[1]! - pivot[1], a[2]! - pivot[2]);
    const near = dollied(eye, pivot, 0.5);
    expect(far(near.at)).toBeCloseTo(far(eye.at) / 2, 9);
    expect(near.turn).toEqual(eye.turn);
    expect(far(dollied(eye, pivot, 2).at)).toBeCloseTo(far(eye.at) * 2, 9);
    // However far in it is asked, it stops a little short of the point.
    expect(far(dollied(eye, pivot, 1e-9).at)).toBeCloseTo(0.2, 9);
  });

  it("pans across what it sees: to its own right and up, its turn kept", () => {
    // Looking down -z, not turned: its right is the world's x, its up the world's y.
    const eye = {
      at: [1, 2, 3] as [number, number, number],
      turn: [0, 0, 0, 1] as [number, number, number, number],
      fov: 60,
    };
    const moved = panned(eye, 0.5, -0.25);
    expect(moved.at).toEqual([1.5, 1.75, 3]);
    expect(moved.turn).toEqual(eye.turn);
  });

  it("looks flat from above, the front or the right side at a point, as many world units tall as asked", () => {
    const pivot: [number, number, number] = [1, 2, 3];
    const top = flatEye("top", pivot, 12);
    // Straight down, the world's x to the right and its -z up the picture: the turn r191 was asked with.
    expect(far(aheadOf(top), [0, -1, 0])).toBeLessThan(1e-9);
    expect(far(top.turn, [-Math.SQRT1_2, 0, 0, Math.SQRT1_2])).toBeLessThan(1e-9);
    expect(top.ortho).toBe(12);
    // It stands over the point, the point in the middle of what it sees.
    expect([top.at[0], top.at[2]]).toEqual([1, 3]);
    expect(top.at[1]).toBeGreaterThan(pivot[1]);
    expect(far(aheadOf(flatEye("front", pivot, 12)), [0, 0, -1])).toBeLessThan(1e-9);
    expect(far(aheadOf(flatEye("side", pivot, 12)), [-1, 0, 0])).toBeLessThan(1e-9);
    expect(flatOf(top)).toBe("top");
    expect(flatOf(eye)).toBeNull();
  });

  it("goes round from a flat view as a perspective one, showing as much at the point as it did", () => {
    const pivot: [number, number, number] = [0, 0, 0];
    const top = flatEye("top", pivot, 10);
    const round = orbited(top, pivot, 0, 0, 60);
    expect(round.ortho ?? null).toBeNull();
    expect(round.fov).toBe(60);
    // As tall at the point's depth as the flat view was: 10 units.
    const d = far(round.at, pivot);
    expect(2 * d * Math.tan(Math.PI / 6)).toBeCloseTo(10, 6);
  });

  it("is asked of the engine with its picture's size, and a flat one with no field of view", () => {
    expect(eyeAsked(eye, { width: 852, height: 627 })).toEqual({
      at: eye.at,
      turn: eye.turn,
      fov: 60,
      ortho: null,
      width: 852,
      height: 627,
    });
    const top = flatEye("top", [0, 0, 0], 10);
    expect(eyeAsked(top, null)).toMatchObject({ fov: null, ortho: 10, width: null, height: null });
    // Pixels are whole, and never past the engine's 4096.
    expect(eyeAsked(eye, { width: 851.6, height: 9000 })).toMatchObject({ width: 851, height: 4096 });
    expect(rounded({ width: 0.4, height: 10 })).toBeNull();
  });
});
