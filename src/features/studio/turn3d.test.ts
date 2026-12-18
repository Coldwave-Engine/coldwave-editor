import { describe, expect, it } from "vitest";
import { rotate, type Quat } from "./project3d";
import { anglesOf, quatOf, shownAngle, withAngle } from "./turn3d";

/** Whether two sets of four are the same turn: the same four, or all four the other way. */
function sameTurn(a: Quat, b: Quat, within = 1e-9) {
  const dot = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) / (Math.hypot(...a) * Math.hypot(...b));
  return Math.abs(Math.abs(dot) - 1) < within;
}

describe("a turn in degrees and the four numbers the engine keeps", () => {
  // The engine's own numbers (r183) for the turns the car game's scene writes in degrees.
  it("makes of a scene's degrees what the engine makes of them", () => {
    const car = quatOf({ x: 0, y: 20, z: 12 });
    [0.018151177, 0.17269692, 0.10294044, 0.97941285].forEach((n, i) => expect(car[i]).toBeCloseTo(n, 7));
    const eye = quatOf({ x: -18, y: 38, z: 0 });
    [-0.1479117, 0.32155988, 0.05093008, 0.93387765].forEach((n, i) => expect(eye[i]).toBeCloseTo(n, 7));
    const gate = quatOf({ x: 0, y: 30, z: 0 });
    [0, 0.25881904, 0, 0.9659258].forEach((n, i) => expect(gate[i]).toBeCloseTo(n, 7));
    expect(quatOf({ x: 0, y: 0, z: 0 })).toEqual([0, 0, 0, 1]);
  });

  it("reads the engine's four back as the degrees the scene wrote", () => {
    const car = anglesOf([0.018151177, 0.17269692, 0.10294044, 0.97941285]);
    expect([shownAngle(car.x), shownAngle(car.y), shownAngle(car.z)]).toEqual(["0", "20", "12"]);
    const eye = anglesOf([-0.1479117, 0.32155988, 0.05093008, 0.93387765]);
    expect([shownAngle(eye.x), shownAngle(eye.y), shownAngle(eye.z)]).toEqual(["-18", "38", "0"]);
    expect(anglesOf([0, 0, 0, 1])).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("goes from degrees to the four and back, over every way a thing is turned", () => {
    for (let x = -85; x <= 85; x += 17)
      for (let y = -170; y <= 170; y += 34)
        for (let z = -170; z <= 170; z += 34) {
          const back = anglesOf(quatOf({ x, y, z }));
          expect(back.x).toBeCloseTo(x, 8);
          expect(back.y).toBeCloseTo(y, 8);
          expect(back.z).toBeCloseTo(z, 8);
        }
  });

  it("goes from any four to degrees and back to the same turn", () => {
    // Turns that are no neat angles, the car's as physics left it at step 20 among them.
    const turns: Quat[] = [
      [0.014885927550494671, 0.173008993268013, 0.0844222828745842, 0.9811825752258301],
      [0.5, -0.5, 0.5, 0.5],
      [-0.3, 0.1, 0.9, -0.3].map((n) => n / Math.hypot(-0.3, 0.1, 0.9, -0.3)) as unknown as Quat,
      [0, 0, 1, 0],
    ];
    for (const turn of turns) {
      const again = quatOf(anglesOf(turn));
      expect(sameTurn(turn, again)).toBe(true);
      // And it turns a vector the same way.
      const [a, b] = [rotate(turn, [0.3, -1, 2]), rotate(again, [0.3, -1, 2])];
      a.forEach((n, i) => expect(b[i]).toBeCloseTo(n, 6));
    }
  });

  it("says a pitch straight up or down as yaw alone, and is still the same turn", () => {
    for (const x of [90, -90]) {
      const turn = quatOf({ x, y: 40, z: 25 });
      const said = anglesOf(turn);
      expect(said.x).toBe(x);
      expect(said.z).toBe(0);
      expect(sameTurn(turn, quatOf(said), 1e-7)).toBe(true);
    }
  });

  it("reads four that are not one long as the turn they point along, and none as no turn", () => {
    const said = anglesOf([0, 0.5, 0, 1]);
    expect(said.y).toBeCloseTo((2 * Math.atan2(0.5, 1) * 180) / Math.PI, 8);
    expect(anglesOf([0, 0, 0, 0])).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("sets one angle and leaves the other two", () => {
    const car: Quat = [0.018151177, 0.17269692, 0.10294044, 0.97941285];
    const turned = withAngle(car, "y", 90);
    const said = anglesOf(turned);
    expect([shownAngle(said.x), shownAngle(said.y), shownAngle(said.z)]).toEqual(["0", "90", "12"]);
    // Seven places each, and one long to that.
    for (const n of turned) expect(n).toBe(+n.toFixed(7));
    expect(Math.hypot(...turned)).toBeCloseTo(1, 6);
    // Typed as it is shown, it is the engine's four untouched.
    expect(withAngle(car, "y", 20)).toBe(car);
  });

  it("shows an angle to a hundredth, never as -0", () => {
    expect(shownAngle(-0.0000004)).toBe("0");
    expect(shownAngle(19.999999)).toBe("20");
    expect(shownAngle(12.345)).toBe("12.35");
  });
});
