import { describe, expect, it } from "vitest";
import type { EngineComponent, EngineComponentValues, EngineValue } from "@/platform/ipc";
import { controlOf, fieldKind } from "./model";
import { choicesOf, pairName, reachOf, rowsOf, unitOf, writtenBy } from "./partRows";
import { partSays } from "./partSays";
import { canBeCar, partsToAdd } from "./parts";
import { is3D } from "./space";

const n = (value: number): EngineValue => ({ kind: "number", value });
const i = (value: number): EngineValue => ({ kind: "int", value });
const b = (value: boolean): EngineValue => ({ kind: "bool", value });
const t = (value: string): EngineValue => ({ kind: "text", value });
const part = (component: string, fields: Record<string, EngineValue>): EngineComponentValues => ({
  component,
  fields: Object.entries(fields).map(([name, value]) => ({ name, value })),
});

/** The car of `car-3d` as engine r183 answers `world.get` at step 20, in the order `world.components` lists the fields. */
const car = {
  Body: part("Body", { kind: t("dynamic"), vx: n(0.4992253), vy: n(-2.3300521), vz: n(-0.18170324) }),
  Collider: part("Collider", { shape: t("box"), w: n(1.8), h: n(0.6), d: n(4), density: n(280) }),
  Vehicle: part("Vehicle", {
    forward: n(0),
    right: n(0),
    brake: n(0),
    handbrake: n(0),
    speed: n(-5.9604645e-8),
    revs: n(1000),
    gear: i(0),
    touching: i(2),
    wheel: n(0.3),
    width: n(0.2),
    track: n(1.6),
    front: n(1.25),
    back: n(-1.25),
    hang: n(-0.2),
    travel: n(0.2),
    spring: n(1.5),
    damping: n(0.5),
    steer: n(35),
    drive: t("front"),
    torque: n(500),
    rpm: n(6000),
    brakes: n(1500),
    handbrakes: n(4000),
  }),
};

/** The door's hinge of the same game. */
const hinge = part("Joint", {
  kind: t("revolute"),
  from: t(""),
  to: t("post"),
  x: n(-0.6),
  y: n(0),
  z: n(0),
  to_x: n(0),
  to_y: n(0),
  to_z: n(0),
  axis_x: n(0),
  axis_y: n(1),
  axis_z: n(0),
  angle: n(0),
  length: n(0),
  limit: b(false),
  min: n(0),
  max: n(0),
  speed: n(0),
  power: n(0),
  spring: n(0),
  damping: n(0),
  collide: b(false),
});

const schema = (name: string, fields: string[]): EngineComponent => ({
  name,
  about: null,
  declared: null,
  fields: fields.map((field) => ({ name: field, ty: "f32", default: n(0), role: null, range: null, about: null })),
});
const SOLID = [schema("Transform", ["x", "y", "z", "qx", "qy", "qz", "qw", "sx", "sy", "sz"]), schema("Vehicle", [])];
const FLAT = [schema("Transform", ["x", "y"]), schema("Vehicle", [])];

describe("a car in the Inspector", () => {
  it("has its rows in the reference's three sorts, each under its words", () => {
    const rows = rowsOf(car.Vehicle).map((r) => (r.kind === "head" ? `# ${r.title}` : r.kind === "one" ? r.name : "?"));
    expect(rows).toEqual([
      "# Driven by",
      "forward",
      "right",
      "brake",
      "handbrake",
      "# Reads back",
      "speed",
      "revs",
      "gear",
      "touching",
      "# Made of",
      "wheel",
      "width",
      "track",
      "front",
      "back",
      "hang",
      "travel",
      "spring",
      "damping",
      "steer",
      "drive",
      "torque",
      "rpm",
      "brakes",
      "handbrakes",
    ]);
  });

  it("is driven by sliders over the reach the reference gives, which the engine's answer does not", () => {
    expect(reachOf("Vehicle", "forward")).toEqual({ min: -1, max: 1, step: 0.01 });
    expect(reachOf("Vehicle", "right")).toEqual({ min: -1, max: 1, step: 0.01 });
    expect(reachOf("Vehicle", "brake")).toEqual({ min: 0, max: 1, step: 0.01 });
    expect(reachOf("Vehicle", "handbrake")).toEqual({ min: 0, max: 1, step: 0.01 });
    expect(controlOf(fieldKind("f32", null, "Vehicle", "forward"), reachOf("Vehicle", "forward"))).toBe("slider");
    // What it is made of has no reach: a plain number.
    expect(reachOf("Vehicle", "torque")).toBeNull();
    expect(controlOf(fieldKind("f32", null, "Vehicle", "torque"), reachOf("Vehicle", "torque"))).toBe("field");
  });

  it("reads back what the engine writes, and nothing else of it is read only", () => {
    const written = car.Vehicle.fields.map((f) => f.name).filter((name) => writtenBy("Vehicle", name));
    expect(written).toEqual(["speed", "revs", "gear", "touching"]);
    expect(writtenBy("Body", "vx")).toBe(false);
  });

  it("steers in degrees and picks the wheels the engine turns from its three", () => {
    expect(unitOf("Vehicle", "steer")).toBe("°");
    expect(unitOf("Vehicle", "torque")).toBeUndefined();
    expect(choicesOf("Vehicle", "drive", "front", true)).toEqual(["front", "back", "all"]);
  });

  it("says itself in words when folded", () => {
    expect(partSays(car.Vehicle)).toBe("front drive · 4 wheels · 35° steer");
    expect(partSays(part("Vehicle", { steer: n(27.5), drive: t("all") }))).toBe("all drive · 4 wheels · 27.5° steer");
  });

  it("is offered only in a 3D game, to a thing with a Collider and a dynamic Body", () => {
    expect(is3D(SOLID)).toBe(true);
    expect(is3D(FLAT)).toBe(false);
    const body = [car.Body, car.Collider];
    expect(canBeCar(SOLID, body)).toBe(true);
    expect(partsToAdd(SOLID, body).engine).toEqual(["Transform", "Vehicle"]);
    // A 2D game (E0459), a body that is not dynamic (E0460), no Collider (E0461), no Body.
    expect(partsToAdd(FLAT, body).engine).toEqual(["Transform"]);
    expect(partsToAdd(SOLID, [part("Body", { kind: t("static") }), car.Collider]).engine).toEqual(["Transform"]);
    expect(partsToAdd(SOLID, [car.Body]).engine).toEqual(["Transform"]);
    expect(partsToAdd(SOLID, [car.Collider]).engine).toEqual(["Transform"]);
    // A part of the game's own by that name is the game's to give.
    const own = [FLAT[0]!, { ...FLAT[1]!, declared: { file: "game.toml", line: 3 } }];
    expect(partsToAdd(own, []).own).toEqual(["Vehicle"]);
  });
});

describe("a joint of a 3D game in the Inspector", () => {
  it("has each of its three points and its line on one row", () => {
    const rows = rowsOf(hinge).map((r) => (r.kind === "pair" ? r.names.join("+") : r.kind === "one" ? r.name : "#"));
    expect(rows.slice(0, 7)).toEqual([
      "kind",
      "from",
      "to",
      "x+y+z",
      "to_x+to_y+to_z",
      "axis_x+axis_y+axis_z",
      "angle",
    ]);
    expect([pairName("Joint", "x"), pairName("Joint", "to_x"), pairName("Joint", "axis_x")]).toEqual([
      "Holds at",
      "Holds the other at",
      "Axis",
    ]);
  });

  it("keeps a 2D joint's point a pair", () => {
    const flat = part("Joint", { kind: t("distance"), x: n(0), y: n(0), to_x: n(0), to_y: n(40) });
    expect(rowsOf(flat).map((r) => (r.kind === "pair" ? r.names.join("+") : r.kind === "one" ? r.name : "#"))).toEqual([
      "kind",
      "x+y",
      "to_x",
      "to_y",
    ]);
  });

  it("takes the kinds and shapes a 3D game has, and a 2D game its own", () => {
    expect(choicesOf("Joint", "kind", "revolute", true)).toEqual(["distance", "revolute", "prismatic", "weld", "ball"]);
    expect(choicesOf("Joint", "kind", "revolute")).toEqual(["distance", "revolute", "prismatic", "weld", "wheel"]);
    expect(choicesOf("Collider", "shape", "box", true)).toEqual(["box", "sphere", "capsule", "cylinder"]);
    expect(choicesOf("Collider", "shape", "box")).toEqual(["box", "circle", "capsule", "polygon"]);
    // A kind this list does not have is still offered, so what the game holds is seen.
    expect(choicesOf("Joint", "kind", "wheel", true)).toContain("wheel");
  });

  it("says its kind and what it holds its thing to", () => {
    expect(partSays(hinge)).toBe("revolute · to post");
    expect(partSays(part("Joint", { kind: t("ball"), to: t("") }))).toBe("ball · to the world");
  });
});
