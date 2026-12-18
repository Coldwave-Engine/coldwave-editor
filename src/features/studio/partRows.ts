/**
 * A part's fields as the rows the docked Inspector shows: which share a row, what the row is
 * called, and which fields take one of a short list the engine fixes.
 */
import { tx } from "@/platform/i18n";
import type { EngineComponentValues } from "@/platform/ipc";
import { plainName } from "./groups";
import type { Reach } from "./model";

/**
 * Two fields that read as one row: a place's x and y, a size's w and h, a speed's two, the
 * corner and size of a sprite's cut from its sheet, and its two flips.
 */
const PAIRS: readonly (readonly [string, string, string, string])[] = [
  ["x", "y", "X", "Y"],
  ["w", "h", "W", "H"],
  ["vx", "vy", "X", "Y"],
  ["src_x", "src_y", "X", "Y"],
  ["src_w", "src_h", "W", "H"],
  ["flip_x", "flip_y", "X", "Y"],
];

/**
 * Three fields that read as one row where a part has all three, which is in a 3D game: a
 * thing's place and its scale; where a joint holds its own thing and the other, and the line
 * a hinge turns about or a slider moves along.
 */
const TRIPLES: Readonly<Record<string, readonly (readonly [string, string, string])[]>> = {
  Transform: [
    ["x", "y", "z"],
    ["sx", "sy", "sz"],
  ],
  Joint: [
    ["x", "y", "z"],
    ["to_x", "to_y", "to_z"],
    ["axis_x", "axis_y", "axis_z"],
  ],
};

/** What a pair's row is called, by its part and its first field; a part not listed says its own name. */
export function pairName(component: string, first: string): string {
  if (component === "Joint" && first === "x") return tx("Holds at");
  if (first === "to_x") return tx("Holds the other at");
  if (first === "axis_x") return tx("Axis");
  // The depth frame's word for a 3D thing's three scales.
  if (first === "sx") return tx("Size");
  if (first === "w") return tx("Size");
  if (first === "vx") return tx("Velocity");
  if (first === "src_x") return tx("Source");
  if (first === "src_w") return tx("Source size");
  if (first === "flip_x") return tx("Flip");
  return component === "Transform" ? tx("Position") : component === "Shadow" ? tx("Offset") : plainName(component);
}

/**
 * One field, or several on one row: each with the mark before it (X, Y; "Tint" before a
 * colour); or the words over the rows that follow, where a part's fields are of several sorts.
 */
export type FieldRow =
  | { kind: "one"; name: string }
  | { kind: "pair"; names: string[]; marks: string[] }
  | { kind: "head"; title: string }
  /** A 3D thing's turn: the four numbers the engine keeps of it, shown and set as three angles. */
  | { kind: "turn"; names: readonly string[] };

/** The four fields of a 3D `Transform` that are one turn together. */
export const TURN_FIELDS: readonly string[] = ["qx", "qy", "qz", "qw"];

/**
 * A car's fields as the engine's reference sorts them (r183): what a driver does, what the
 * engine writes back, and what the car is made of. Each sort starts at the field named.
 */
function headOf(component: string, field: string): string | null {
  if (component !== "Vehicle") return null;
  if (field === "forward") return tx("Driven by");
  if (field === "speed") return tx("Reads back");
  return field === "wheel" ? tx("Made of") : null;
}

/**
 * A part's fields as rows, in the engine's order: a pair where both halves are numbers, or
 * both are yes-or-no. A sprite's two flips and its tint are one row, as the frame draws
 * them: the engine's Sprite has a flip each way, so the row has a box for each.
 */
export function rowsOf(values: EngineComponentValues): FieldRow[] {
  const sort = (name: string) => {
    const kind = values.fields.find((f) => f.name === name)?.value.kind;
    return kind === "number" || kind === "int" ? "number" : kind;
  };
  const paired = new Map<string, FieldRow>();
  const second = new Set<string>();
  for (const [a, b, ma, mb] of PAIRS) {
    if (sort(a) && sort(a) === sort(b) && (sort(a) === "number" || sort(a) === "bool")) {
      paired.set(a, { kind: "pair", names: [a, b], marks: [ma, mb] });
      second.add(b);
    }
  }
  for (const names of TRIPLES[values.component] ?? []) {
    if (names.every((name) => sort(name) === "number")) {
      paired.set(names[0], { kind: "pair", names: [...names], marks: ["X", "Y", "Z"] });
      for (const name of names.slice(1)) second.add(name);
    }
  }
  if (values.component === "Transform" && TURN_FIELDS.every((name) => sort(name) === "number")) {
    paired.set(TURN_FIELDS[0]!, { kind: "turn", names: TURN_FIELDS });
    for (const name of TURN_FIELDS.slice(1)) second.add(name);
  }
  const flips = paired.get("flip_x");
  if (values.component === "Sprite" && flips?.kind === "pair" && sort("tint") === "number") {
    flips.names.push("tint");
    flips.marks.push(plainName("tint"));
    second.add("tint");
  }
  return values.fields
    .filter((f) => !second.has(f.name))
    .flatMap((f) => {
      const row: FieldRow = paired.get(f.name) ?? { kind: "one", name: f.name };
      const title = headOf(values.component, f.name);
      return title ? [{ kind: "head", title }, row] : [row];
    });
}

/**
 * The engine's text fields that take one of a few fixed words, as its reference lists them
 * for each field (r183). The engine's answer for a part (`world.components`) gives a field
 * no such list, so it is kept here; a value that is not in it is still offered.
 */
const CHOICES: Readonly<Record<string, readonly string[]>> = {
  "Collider.shape": ["box", "circle", "capsule", "polygon"],
  "Mesh.blend": ["", "blend", "opaque"],
  "Collider.senses": ["moving", "all"],
  "Body.kind": ["dynamic", "kinematic", "static"],
  "Joint.kind": ["distance", "revolute", "prismatic", "weld", "wheel"],
  "Shape.kind": ["ring", "disc", "line"],
  "Stack.dir": ["down", "up", "right", "left"],
  "Vehicle.drive": ["front", "back", "all"],
};

/**
 * The same in a 3D game, where the reference lists other words: its shapes have depth, and
 * a joint is a ball too and never a wheel (a car's wheels come with its `Vehicle`).
 */
const CHOICES_3D: Readonly<Record<string, readonly string[]>> = {
  "Collider.shape": ["box", "sphere", "capsule", "cylinder"],
  "Joint.kind": ["distance", "revolute", "prismatic", "weld", "ball"],
};

/** The words a field takes, the one it holds among them; null for a field that takes any text. */
export function choicesOf(component: string, field: string, held: string, solid = false): readonly string[] | null {
  const key = `${component}.${field}`;
  const fixed = (solid && CHOICES_3D[key]) || CHOICES[key];
  if (!fixed) return null;
  return fixed.includes(held) || held === "" ? fixed : [...fixed, held];
}

/**
 * The reach of a number the engine's reference gives in words and its answer for the part
 * does not (r183): a car's throttle and steering go from -1 to 1, its brakes from 0 to 1.
 */
const REACHES: Readonly<Record<string, readonly [number, number]>> = {
  "Emitter.add": [0, 1],
  "Vehicle.forward": [-1, 1],
  "Vehicle.right": [-1, 1],
  "Vehicle.brake": [0, 1],
  "Vehicle.handbrake": [0, 1],
};

/** The reach the reference gives a field, for one the engine's answer gives none; else null. */
export function reachOf(component: string, field: string): Reach | null {
  const reach = REACHES[`${component}.${field}`];
  return reach ? { min: reach[0], max: reach[1], step: 0.01 } : null;
}

/** The fields the engine writes each step, as its reference says of them (r183): read, never set by hand. */
const WRITTEN: Readonly<Record<string, readonly string[]>> = {
  Vehicle: ["speed", "revs", "gear", "touching"],
  Emitter: ["fired"],
};

/** Whether the engine writes this field itself: the Inspector shows it and takes no value for it. */
export const writtenBy = (component: string, field: string) => WRITTEN[component]?.includes(field) ?? false;

/** What a number is counted in, said after it, where the reference says: a car steers in degrees. */
export const unitOf = (component: string, field: string) =>
  component === "Vehicle" && field === "steer" ? "°" : undefined;
