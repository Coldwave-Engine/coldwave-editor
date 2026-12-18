import { CAR_RECORDING } from "./carRecording";
/**
 * A 3D game with a car open in the editor, answered from the recording selected in
 * `carRecording.ts` for `crates/ide-engine/tests/fixtures/car-3d`, recorded
 * by `crates/ide-engine/tests/real_car.rs` with `RECORD_CAR`. Its parts, its things and each
 * named one's values, its cars and joints, its colliders as the engine itself answers them
 * (`physics.read`), what it says is in the picture (each thing of the 3D world by its collider
 * or its mesh, in the box the camera projects it to), what a press picks at the pixels the
 * recording asked (`picks`: the middle of each thing's box, the picture's middle, the ground
 * below it and the sky above), who put the car where it is at step 20, and its picture with
 * the camera's matrix, at step 20 (the car coming down on its right wheels) and from step 120
 * (driven, on all four). A pixel the recording did not ask is refused, not made up. With
 * `answers: false` it says of the picture what r183 said: nothing. Install in place of
 * `stubStudioEngine`.
 *
 * `ARM` is the same of a game of things under things (`fixtures/studio/arm-3d-r556.json`, recorded
 * by `real_arm.rs` with `RECORD_ARM`): each child with its parent's name and where the engine
 * says it is in the world, one moment under both of the car game's names. Open it with
 * `recorded: ARM`.
 *
 * As the engine does, the stub keeps a collider where it was, and as large, when its thing's
 * `Transform` is set by hand, until the game has stepped: then it is at the thing's own numbers,
 * as large as its scale makes it (r191).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import type {
  EngineBlame,
  EngineBlameEntity,
  EngineBlameValue,
  EngineBox,
  EngineComponent,
  EngineComponentValues,
  EngineDrawn,
  EngineFrame,
  EnginePhysics,
} from "../src/bindings";
import { stubDesktop } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const here = dirname(fileURLToPath(import.meta.url));

interface Turn {
  entities: {
    id: string;
    name: string | null;
    parent?: string | null;
    /** Where the engine says a thing under another is in the world. */
    placed?: { at: number[]; turn: number[]; scale: number[] } | null;
  }[];
  /** Every named thing's parts, by its name. */
  values: Record<string, EngineComponentValues[]>;
  physics: EnginePhysics;
  /** `physics.read`'s own answer: the colliders among it. */
  read: { step: number; shapes: RecordedShape[] };
  /** What the engine says is drawn in the whole picture, and at its middle. */
  boxes: EngineBox[] | null;
  pick: EngineDrawn[] | null;
  /** What a press picks at a pixel: the editor's own answer, and the engine's (`frame.at`). */
  picks: { x: number; y: number; drawn: EngineDrawn[] | null; at: { hits: RecordedHit[] } }[];
  frame: EngineFrame;
}

/** One thing a 3D game's `frame.at` says the ray through a pixel meets. */
export interface RecordedHit {
  entity: string;
  kind: string;
  projected: boolean;
  point: [number, number, number];
  distance: number;
}

/** One collider as `physics.read` answers it for a 3D game. */
export interface RecordedShape {
  entity: string;
  shape: string;
  body: string;
  sensor: boolean;
  at: [number, number, number];
  turn: [number, number, number, number];
  size: [number, number, number];
}

/** An eye of the editor's own as it was asked: with its picture's size, and flat with `ortho` (r191). */
export interface EyeAsked {
  at: number[];
  turn: number[];
  fov: number | null;
  ortho?: number | null;
  width?: number | null;
  height?: number | null;
}

/** A moment as an eye of the editor's own sees it, and the eye. */
export type Looked = Turn & { asked: EyeAsked };

export interface CarRecorded {
  engine: string;
  components: EngineComponent[];
  step20: Turn;
  step120: Turn;
  /** Step 20 as an eye of the editor's own sees it, and the eye (the car game's recording has one). */
  eye20?: Looked;
  /**
   * Step 20 as more eyes of the editor's own see it, each at the pane's size at 1442 × 862 (852 × 628):
   * flat from above, with perspective from there, flat from the front, from the side, the game's
   * camera with its field of view widened to fill the pane round the game's picture, and with
   * perspective from the game camera's place.
   */
  more20?: Looked[];
  /** Who put the car where it is (`Transform.x`) at step 20, of a game whose every write was kept. */
  why20: { blame: EngineBlame; value: EngineBlameValue; made: EngineBlameEntity };
  refused: { static: string; noCollider: string; wheel: string };
}

export const CAR: CarRecorded = JSON.parse(readFileSync(join(here, "fixtures", "studio", CAR_RECORDING), "utf8"));

/** The game of things under things, at one moment; and its hand's own place set, with every thing as then listed. */
export const ARM: CarRecorded & {
  moved: { thing: string; to: [number, number, number]; entities: Turn["entities"] };
} = JSON.parse(readFileSync(join(here, "fixtures", "studio", "arm-3d-r556.json"), "utf8"));

export const idOf = (name: string) => CAR.step20.entities.find((e) => e.name === name)!.id;

/** The game's picture is 960 by 540, as the recording's is. */
export const PICTURE = { width: CAR.step20.frame.width, height: CAR.step20.frame.height };

export interface CarOptions {
  /** True: the game binds no actions, as the car game's own files bind none (`input.keys` lists nothing). */
  noActions?: boolean;
  /** False: an engine from before r183, whose picture carries no matrix. */
  matrix?: boolean;
  /** The thing picked, by name; none when left out. */
  pick?: string;
  /**
   * True: the picture as a 3D game is at rest, from the editor's own eye at 40° (depth frame 1),
   * which the recording has as `more20`'s last. Left out, the game's camera is chosen in the
   * corner's menu, as the recording's picks and boxes are of its picture.
   */
  rest?: boolean;
  /** False: an engine before r185, which says nothing of what is where in a 3D game's picture. */
  answers?: boolean;
  /** The recording that answers; the car game's when left out. */
  recorded?: CarRecorded;
  /**
   * False: an engine from before r188, which draws from the game's camera only: it refuses an
   * eye in the words r185 refuses a parameter it does not know. Left out, the engine is the
   * pinned one, which draws, picks and boxes from an eye of the editor's own: the stub answers
   * for the eyes the recording was made from (`eye20` and `more20`: step 20 as each sees it, at
   * the size it was asked), lists each eye asked in `window.__car.eyes`, and has no answer for
   * any other.
   */
  eye?: boolean;
}

/** What the recording says a press picks at a pixel of the picture, at `step`. */
export function pickedAt(x: number, y: number, step: 20 | 120 = 20) {
  return (step === 20 ? CAR.step20 : CAR.step120).picks.find((p) => p.x === x && p.y === y)!;
}

/**
 * Opens the car game. The stub's own clock still drives it (`window.__studio.step`, the
 * channel's frames): up to step 119 the game is as it was at step 20, from 120 as at 120.
 * A value set by hand is kept on both (and, written to the scene, listed in `window.__car.kept`),
 * and a part put on or taken off answers as told by `window.__car.refuse`, the engine's words
 * for the next one.
 */
export async function openCarGame(page: Page, options: CarOptions = {}) {
  await stubDesktop(page);
  await stubStudioEngine(page, options.noActions ? { keys: [] } : {});
  await page.evaluate(
    ({ said, matrix, answers, eye }) => {
      const h = window.__ipc.handlers;
      const studio = window.__studio;
      const turn = () => (studio.step >= 120 ? said.step120 : said.step20);
      const car = {
        refuse: null as string | null,
        physicsReads: 0,
        kept: [] as string[],
        /** The step at which a thing's place or turn was last set by hand, by its name. */
        setAt: {} as Record<string, number>,
        heldAt: {} as Record<string, { shape: string; at: number[]; turn: number[]; size: number[] }[]>,
        /** Another camera's matrix for the pictures from now on, when a test sets one. */
        matrix: null as number[] | null,
        /** Each eye a picture was asked from, in order; and whether the picture is that eye's now. */
        eyes: [] as unknown[],
        /** The recording of the eye the picture is drawn from now; null: the game camera's. */
        looking: null as number | null,
      };
      /** The picture, its boxes and its picks: the game camera's, or the recorded eye's while looked at from it. */
      const looks = [said.eye20, ...(said.more20 ?? [])].filter((l) => l !== undefined);
      const seen = () => (car.looking !== null && studio.step < 120 ? looks[car.looking]! : turn());
      /** Each thing's scale as recorded, by its name: a collider is as large as its thing's scale makes it (r191). */
      const scaled = (values: typeof said.step20.values, name: string) =>
        ["sx", "sy", "sz"].map((field) =>
          Number(
            (
              values[name]?.find((c) => c.component === "Transform")?.fields.find((f) => f.name === field)?.value as
                | { value: number }
                | undefined
            )?.value ?? 1,
          ),
        );
      const recordedScale = Object.fromEntries(
        Object.keys(said.step20.values).map((name) => [name, scaled(said.step20.values, name)]),
      );
      /** The colliders now: one whose thing was set by hand follows it once the game has stepped. */
      const colliders = () => {
        const now = structuredClone(turn().read);
        for (const shape of now.shapes) {
          const name = named(shape.entity) ?? "";
          const set = car.setAt[name];
          // A thing under another is held where it is in the world (r188 on), which the recording
          // alone says: no test here steps the game after setting one, so its answer stands.
          if (set === undefined || turn().entities.find((e) => e.name === name)?.parent) continue;
          if (set >= studio.step) {
            // Not stepped since: where the physics had it before the hand set it.
            Object.assign(shape, car.heldAt[name]?.find((h) => h.shape === shape.shape) ?? {});
            continue;
          }
          const fields = turn().values[name]?.find((c) => c.component === "Transform")?.fields ?? [];
          const n = (field: string) => Number((fields.find((f) => f.name === field)!.value as { value: number }).value);
          shape.at = [n("x"), n("y"), n("z")];
          shape.turn = [n("qx"), n("qy"), n("qz"), n("qw")];
          const now = scaled(turn().values, name);
          shape.size = shape.size.map((size, i) => (size * now[i]!) / recordedScale[name]![i]!) as typeof shape.size;
        }
        return now;
      };
      (window as unknown as { __car: typeof car }).__car = car;
      const refuse = (message: string) => ({ kind: "invalidInput", message, detail: null, data: null });
      const named = (entity: unknown) => turn().entities.find((e) => e.id === entity)?.name;
      // A copy each time, as answers that cross the native boundary are.
      h.engine_components = () => structuredClone(said.components);
      h.engine_entities = () => structuredClone(turn().entities);
      h.engine_entity = ({ entity }) => structuredClone(turn().values[named(entity) ?? ""] ?? []);
      h.engine_physics = () => {
        car.physicsReads++;
        return structuredClone(turn().physics);
      };
      // The colliders, as the editor reads a 2D game's too; every other read is the stub's.
      const read = h.engine_read!;
      // A press: the recording's answer for that pixel (the pointer may land a pixel beside it).
      const asked = (x: unknown, y: unknown) => {
        const at = seen().picks.find((p) => Math.abs(p.x - Number(x)) <= 1 && Math.abs(p.y - Number(y)) <= 1);
        if (!at) throw refuse(`the recording has no answer for the pixel ${String(x)}, ${String(y)}`);
        return at;
      };
      h.engine_read = (args) => {
        if (args.method === "physics.read") return JSON.stringify(colliders());
        // How the frame is drawn, as r198 answers of a 3D game with no [render] of its own, once
        // a picture is drawn: the meshes (two draws: the car game's one model in one material,
        // and its wheel), then the 2D layers over them, which drew nothing; each with the
        // milliseconds it took on the CPU in that picture, as r198 measured them for step 20.
        if (args.method === "render.passes")
          return JSON.stringify({
            step: studio.step,
            declared: false,
            passes: [
              {
                name: "meshes",
                draws: "meshes",
                into: "frame",
                clears: true,
                bars: false,
                depth: 0,
                draw_calls: 2,
                cpu_ms: 0.446958,
                pipeline: 0,
                read: [],
              },
              {
                name: "layers",
                draws: "layers",
                into: "frame",
                clears: false,
                bars: true,
                depth: null,
                draw_calls: 0,
                cpu_ms: 0.001291,
                pipeline: 1,
                read: [],
                from: null,
                to: null,
              },
            ],
            culled: [],
            targets: [{ name: "depth", format: "depth", size: "frame", texture: 0, shares: [] }],
            textures: 1,
            pipelines: [
              { draws: "meshes", format: "rgba8", depth: true, material: null },
              { draws: "quads", format: "rgba8" },
              { draws: "shapes", format: "rgba8" },
            ],
          });
        // The things with given parts, as `world.entities` lists them: of the recording's named
        // things, whose parts it has; the car's four wheels are a mesh under it and no more, as
        // the recording's picture says of them.
        const { with: parts } = JSON.parse((args.params as string) || "{}") as { with?: string[] };
        if (args.method === "world.entities" && parts) {
          const has = (e: { id: string; name: string | null }) =>
            e.name !== null
              ? parts.every((part) => turn().values[e.name!]?.some((c) => c.component === part))
              : parts.every(
                  (part) => part === "Mesh" && turn().boxes?.some((b) => b.entity === e.id && b.kind === part),
                );
          return JSON.stringify({ entities: turn().entities.filter(has) });
        }
        const from = (JSON.parse((args.params as string) || "{}") as { eye?: unknown }).eye;
        // An engine from before r188 knows no eye: it refuses the parameter as r185 refuses any it does not know.
        if (from !== undefined && !eye)
          throw refuse(
            args.method === "frame.at"
              ? 'E0413: frame.at: it has no parameter "eye". It takes {x: integer, y: integer, view?: record}.'
              : `E0413: ${String(args.method)}: it has no parameter "eye". It takes {width?: integer, height?: integer, overlay?: boolean, target?: text, view?: record, fast?: boolean, times?: boolean}.`,
          );
        if (args.method !== "frame.at") return read(args);
        // The one question asked with an eye by name: the picture's first pixel from the game
        // camera's own place, which is sky in the car game.
        if (from !== undefined) return JSON.stringify({ hits: [], step: studio.step, x: 0, y: 0 });
        const { x, y } = JSON.parse(args.params as string) as { x: number; y: number };
        return JSON.stringify(answers ? asked(x, y).at : { hits: [], step: studio.step, x, y });
      };
      /** The recording made from an eye asked, flat or not, its picture asked at the same size (r191 draws it at exactly that size); refused when there is none. */
      const lookOf = (asked: EyeAsked) => {
        const same = (a: number[], b: number[]) => a.every((n, i) => Math.abs(n - b[i]!) < 1e-6);
        const one = (a: number | null | undefined, b: number | null | undefined) =>
          (a ?? null) === null ? (b ?? null) === null : (b ?? null) !== null && Math.abs(a! - b!) < 1e-6;
        const found = looks.findIndex(
          ({ asked: has }) =>
            same(asked.at, has.at) &&
            same(asked.turn, has.turn) &&
            one(asked.fov, has.fov) &&
            one(asked.ortho, has.ortho) &&
            one(asked.width, has.width) &&
            one(asked.height, has.height),
        );
        if (found < 0 || studio.step >= 120) throw refuse("the recording has no picture from that eye");
        return found;
      };
      const noEye = () =>
        refuse(
          'E0413: frame.capture: it has no parameter "eye". It takes {width?: integer, height?: integer, overlay?: boolean, target?: text, view?: record, fast?: boolean, times?: boolean}.',
        );
      // The editor's own eye (`engine_eye`): the pinned engine draws from the one the recording
      // was made from, and from the game's camera again when none is asked.
      const capture = h.engine_capture!;
      h.engine_eye = (args) => {
        const asked = args.eye as EyeAsked | null;
        if (asked && !eye) throw noEye();
        if (asked) car.eyes.push(asked);
        car.looking = asked ? lookOf(asked) : null;
        return capture({});
      };
      // One picture from an eye, for itself alone (`engine_capture`): the eye kept, the picks and the boxes are as they were.
      h.engine_capture = (args) => {
        const asked = (args?.eye ?? null) as EyeAsked | null;
        if (!asked) return capture({});
        if (!eye) throw noEye();
        car.eyes.push(asked);
        const [kept, found] = [car.looking, lookOf(asked)];
        car.looking = found;
        try {
          return capture({});
        } finally {
          car.looking = kept;
        }
      };
      // What is where in the picture: every thing whose box touches the box asked, in the engine's order.
      h.engine_boxes = ({ x, y, width, height }) => {
        const [left, top, w, tall] = [Number(x), Number(y), Number(width), Number(height)];
        const all = structuredClone(seen().boxes) as { x: number; y: number; w: number; h: number }[];
        return answers
          ? all.filter((b) => b.x < left + w && b.x + b.w > left && b.y < top + tall && b.y + b.h > top)
          : [];
      };
      h.engine_pick = ({ x, y }) => (answers ? structuredClone(asked(x, y).drawn) : []);
      // Who wrote what, as the engine answered of a game it watched from its start: of the car's
      // place at step 20, the one question the recording asked.
      h.engine_blame = ({ on }) => ({ ...said.why20.blame, on: Boolean(on), step: studio.step });
      h.engine_blame_value = ({ entity, component, field }) => {
        const car = said.step20.entities.find((e) => e.name === "car")!.id;
        if (entity !== car || component !== "Transform" || field !== "x" || studio.step >= 120)
          throw refuse("the recording has no answer for who wrote that");
        return structuredClone(said.why20.value);
      };
      h.engine_blame_entity = () => structuredClone(said.why20.made);
      // A value set by hand is the game's from then on, at either moment.
      h.engine_set = ({ entity, component, field, value }) => {
        const name = named(entity);
        if (!name) throw refuse("E0002: there is no such entity");
        if (component === "Transform") {
          // Where the physics has it now is where it stays until the game steps.
          const held = colliders().shapes.filter((s) => s.entity === entity);
          car.heldAt[name] = held.map((s) => ({ shape: s.shape, at: s.at, turn: s.turn, size: s.size }));
          car.setAt[name] = studio.step;
        }
        for (const at of [said.step20, said.step120]) {
          const held = at.values[name]!.find((c) => c.component === component)?.fields.find((f) => f.name === field);
          if (!held) throw refuse(`E0414: ${String(component)} has no field ${String(field)}`);
          held.value = value as typeof held.value;
        }
        return null;
      };
      // A named thing has a table in the scene to write on: each value kept is a step, numbered from 1.
      h.engine_keep_value = ({ name, component, field, value }) => {
        if (!Object.hasOwn(said.step20.values, name as string)) return 0;
        car.kept.push(
          `${String(name)} ${String(component)}.${String(field)}=${String((value as { value: unknown }).value)}`,
        );
        return car.kept.length;
      };
      h.engine_edit_part = () => {
        if (car.refuse) throw refuse(car.refuse);
        return 0;
      };
      // Every picture is the engine's own of this game, with the camera's matrix it was drawn with.
      Object.defineProperty(studio, "shows", {
        get: () => {
          const { png, view, viewProjection, width, height } = seen().frame;
          return { png, view, viewProjection: matrix ? (car.matrix ?? viewProjection) : null, width, height };
        },
      });
    },
    {
      said: options.recorded ?? CAR,
      matrix: options.matrix ?? true,
      answers: options.answers ?? true,
      eye: options.eye ?? true,
    },
  );
  await detectStudioProject(page);
  await page.evaluate(
    async ({ pick, rest }) => {
      const path = "/src/platform/actions.ts";
      const { executeAction } = await import(/* @vite-ignore */ path);
      await executeAction("studio.showInspector");
      if (pick) await executeAction("studio.selectEntity", pick);
      if (!rest) await executeAction("studio.eye.game");
    },
    {
      pick: options.pick ? (options.recorded ?? CAR).step20.entities.find((e) => e.name === options.pick)!.id : null,
      rest: options.rest ?? false,
    },
  );
}

/** A world point on the picture by the recording's matrix at `step`, worked out apart from the editor's own code. */
export function onPicture(
  point: { x: number; y: number; z: number },
  step: 20 | 120 = 20,
  recorded: CarRecorded = CAR,
): [number, number] {
  const m = (step === 20 ? recorded.step20 : recorded.step120).frame.viewProjection as number[];
  const row = (r: number) => m[r]! * point.x + m[4 + r]! * point.y + m[8 + r]! * point.z + m[12 + r]!;
  const [x, y, w] = [row(0), row(1), row(3)];
  return [((x / w + 1) / 2) * PICTURE.width, ((1 - y / w) / 2) * PICTURE.height];
}

/**
 * A collider's own point (from its middle, along its own axes) in the world, by the turn's
 * matrix: worked out apart from the editor's own code, which turns a vector another way.
 */
export function inWorld(shape: RecordedShape, own: [number, number, number]): { x: number; y: number; z: number } {
  const [x, y, z, w] = shape.turn;
  const m = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
  const at = (r: number) => shape.at[r]! + m[r]![0]! * own[0] + m[r]![1]! * own[1] + m[r]![2]! * own[2];
  return { x: at(0), y: at(1), z: at(2) };
}
