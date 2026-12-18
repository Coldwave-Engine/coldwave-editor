/**
 * A stub of the engine commands (`engine_*`) for specs that need a Coldwave project open:
 * the first-2d template's entities and schemas (plus one sprite, shaped as the engine's
 * sprites fixture has it), real pictures of it, and a clock the spec drives. The Agents
 * view gets a backend with no tasks, so it shows its empty state. Install after `stubDesktop`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { stubPlayed } from "./playedFixture";
import type { EngineTest } from "../src/bindings";
import { stubGameFiles, type StudioGame } from "./studioFixtureFiles";
import { stubMoments } from "./studioMoments";
import { stubAccept } from "./studioAccept";
import { blankFrames, demoScene, serveStudioScenes } from "./studioScenes";
import { serveStudioSeries } from "./studioSeries";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The engine the stub answers as: the pinned build's own `frost --version`. It moves with the pin
 * (`git config verify.frost`; docs/fork/verify.md), so every picture names the engine the gate runs.
 */
export const PINNED_ENGINE = "0.5.0 r556 (commit 72e3d52d8764, source c6147a1ccfceb6c5)";
/** The pinned release alone, as the dock names it: "r108". */
export const PINNED_RELEASE = /\br\d+\b/.exec(PINNED_ENGINE)![0];

/** Steps of the real pictures under `fixtures/studio` (first-2d, `frost run --headless --frames`). */
const FRAME_STEPS = [1, 40, 80, 120] as const;

const frames = () =>
  FRAME_STEPS.map((step) => ({
    step,
    // Base64 text, as the engine sends a picture and the app passes it on.
    png: readFileSync(join(here, "fixtures", "studio", `frame_${String(step).padStart(5, "0")}.png`)).toString(
      "base64",
    ),
  }));

export const STUDIO_ENTITIES = [
  { id: "e1.0", name: "ground" },
  { id: "e2.0", name: "platform" },
  { id: "e3.0", name: "player" },
  { id: "e4.0", name: "note_1" },
  { id: "e5.0", name: "note_2" },
  { id: "e6.0", name: null },
  { id: "e7.0", name: "score" },
  { id: "e8.0", name: "walker" },
];

/** One line of the stubbed game's key map, as `input.keys` answers. */
export interface StudioKey {
  action: string;
  player: number;
  key?: string;
  negative?: string;
  positive?: string;
}

/** One finding of the stubbed `game.check`, as the app's command gives it (0-based line). */
export interface StudioProblem {
  /** Relative to the project folder. */
  file: string | null;
  line: number | null;
  message: string;
  code: string | null;
  error: boolean;
  /** The thing the script was running for, when the engine names one. */
  entity?: string | null;
}

export const STUDIO_SCRIPT = "demo.luau";

export interface StudioEngineOptions {
  /** Prepare a game before opening it from the landing. */
  root?: string;
  /** False: the open folder is not a Coldwave project. */
  game?: boolean;
  /** Why the engine tool cannot be used; the game then does not start. */
  frostProblem?: string;
  /** The game's key map (one jump key when left out); null: an old engine, which refuses `input.keys`. */
  keys?: StudioKey[] | null;
  /** A game the size of Cinder: a few named things and this many nameless ones (embers, crawlers, sprites). */
  crowd?: number;
  /** A game of two scenes: `demo.toml`, and `bridge.toml` with one turned thing, a bridge. */
  scenes?: boolean;
  /**
   * Things over one another where the player stands: a lamp behind it, a shade over the whole
   * frame in front of everything, and a spot that draws nothing. The lamp names the player
   * (`Opens.target`).
   */
  stack?: boolean;
  /** A named camera, "view", that draws nothing: at the frame's middle, at zoom 1. */
  camera?: boolean;
  /** The two actions the pointer's place goes to, as the project names them under `pointer`. */
  pointer?: { player: number; x: string; y: string };
  /** A scene with nothing in it: no things, and the picture only the colour behind. */
  empty?: boolean;
}

/** What the stub keeps on `window.__studio`. */
export interface StudioStub {
  step: number;
  /** The end of the run played: kept after a seek back, until the game moves on. */
  played?: number;
  /** A script was loaded again while the game stood back in the kept run. */
  changedBack?: boolean;
  running: boolean;
  playing: boolean;
  /** The engine in use is one from before a token per hand (its status says `handsShareAFile`). */
  handsShareAFile?: boolean;
  channel: unknown;
  /** Sends the picture of `step` down the playing game's channel. */
  frame(step: number): void;
  /** Ends playing the way a script error does; `problem` is the place the engine names. */
  stop(message: string, problem?: StudioProblem): void;
  /** A script held at `line` (1-based) of demo.luau inside `step`, running for `entity`: as a breakpoint stops it. */
  holdAt(line: number, step: number, entity: string | null, fn?: string, caller?: number, error?: string): void;
  /** `error`: what the script raised, as the engine says it (`E0302 demo.luau line 9: …`); a breakpoint has none. */
  held: { line: number; step: number; entity: string | null; fn: string; caller: number; error: string | null } | null;
  /** Set: the game refuses to start with this, as `frost serve` says it. */
  startProblem: string | null;
  /** Where the engine last refused a command. */
  refusal: StudioProblem | null;
  /** What the next `game.check` finds. */
  problems: StudioProblem[];
  /** What the game's test answers; accepting it makes it pass. */
  test: Omit<EngineTest, "problem"> & { problem: StudioProblem | null };
  /** What the game asks to be heard, by step; a request shows once the game is at its step. */
  sounds: { step: number; request: string; name: string | null }[];
  /** What each step took, in ms, by step (`profile.steps`); null: an engine that does not say. */
  costs: Record<number, number> | null;
  /** Steps the engine has played again on the way to them: where their time went is of that replay, 0.14 ms. */
  replays: number[];
  /** What the game sent, by step (`events.since`); an event shows once the game is at its step. */
  events: { step: number; name: string; entity: string | null; other: string | null }[];
  /** The events of the game as its test was accepted, over its whole run (`events.since {against: "accepted"}`). */
  acceptedEvents?: { step: number; name: string; entity: string | null; other: string | null }[];
  /** Files that differ from the kept game, relative to the project folder. */
  trial: string[];
  /** The kept game is served beside the one on disk. */
  comparing: boolean;
  /** What ended the last trial. */
  trialEnded: "kept" | "putBack" | null;
  overlay: boolean;
  /** The scene opened with `engine_scene`, when one was. */
  scene: string | null;
  /** What every picture carries in place of the stub's own: a 3D game's picture and its camera's matrix. */
  shows?: { png?: string; view?: unknown; viewProjection?: number[] | null; width?: number; height?: number };
}

declare global {
  interface Window {
    __studio: StudioStub;
  }
}

/** Answers every `engine_*` command; returns nothing until the page calls them. */
export async function stubStudioEngine(page: Page, options: StudioEngineOptions = {}) {
  await page.evaluate(
    async ({
      frames,
      openingRoot,
      tiles,
      entities,
      script,
      game,
      frostProblem,
      engine,
      keys,
      scenes,
      stack,
      camera,
      pointer,
      demo,
    }) => {
      const projectPath = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      const root: string = openingRoot ?? useProject.getState().project.root;
      type Value = { kind: "bool" | "int" | "number" | "text"; value: unknown };
      const schemas = [
        { name: "Transform", fields: [f("x", "f32", 0), f("y", "f32", 0)] },
        { name: "Rotation", fields: [f("angle", "f32", 0)] },
        { name: "Camera", fields: [f("zoom", "f32", 1)] },
        {
          name: "Rect",
          fields: [f("w", "f32", 0), f("h", "f32", 0), f("color", "i32", 0, "color"), f("layer", "i32", 0)],
        },
        { name: "Note", fields: [] },
        // The game's own component, with a colour it declares itself (`{ color = 0x… }`).
        {
          name: "Player",
          // `vy` declares both ends, `lives` a few whole values, `trail` nothing.
          fields: [
            f("grounded", "bool", false),
            f("vy", "f32", 0, null, { min: -20, max: 20, step: null }),
            f("lives", "i32", 3, null, { min: 1, max: 3, step: null }),
            f("trail", "i32", 16746496, "color"),
          ],
        },
        { name: "Solid", fields: [] },
        {
          name: "Tilemap",
          fields: [
            f("image", "str", ""),
            f("tile", "i32", 16),
            f("tile_h", "i32", 0),
            f("legend", "str", ""),
            f("rows", "str", ""),
            f("layer", "i32", 0),
          ],
        },
        { name: "TileCollider", fields: [f("solid", "str", "#=%"), f("one_way", "str", "-")] },
        // A part of the game's own that names other things: `then` is marked by the engine as one.
        { name: "Opens", fields: [f("target", "str", ""), f("then", "str", "", "entity")] },
        { name: "Ember", fields: [] },
        { name: "Crawler", fields: [] },
        {
          name: "Text",
          fields: [f("text", "str", ""), f("size", "i32", 1), f("color", "i32", 16777215, "color")],
        },
        {
          name: "Sprite",
          fields: [
            f("image", "str", ""),
            f("frame", "str", ""),
            f("w", "f32", 0),
            f("h", "f32", 0),
            f("src_x", "i32", 0),
            f("src_y", "i32", 0),
            f("src_w", "i32", 0),
            f("src_h", "i32", 0),
            f("tint", "i32", 16777215, "color"),
            f("flip_x", "bool", false),
            f("flip_y", "bool", false),
            f("layer", "i32", 0),
          ],
        },
        // A shape and a walker, field for field as engine r180 lists them (`world.components`).
        {
          name: "Collider",
          fields: [
            f("shape", "str", "box"),
            f("w", "f32", 16),
            f("h", "f32", 16),
            f("points", "str", ""),
            f("sensor", "bool", false),
            f("senses", "str", "moving"),
            f("one_way", "bool", false),
            f("layer", "i32", 1),
            f("mask", "i32", 65535),
            f("friction", "f32", 0.6),
            f("bounce", "f32", 0),
            f("density", "f32", 1),
            f("surface", "f32", 0),
          ],
        },
        {
          name: "Mover",
          fields: [
            f("vx", "f32", 0),
            f("vy", "f32", 0),
            f("grounded", "bool", false),
            f("crushed", "bool", false),
            f("slope", "f32", 50),
            f("step", "f32", 0),
            f("air", "f32", 0),
            f("push", "f32", 1),
            f("mass", "f32", 1),
            f("drop", "bool", false),
          ],
        },
      ];
      function f(
        name: string,
        ty: string,
        value: number | boolean | string,
        role: string | null = null,
        range: { min: number | null; max: number | null; step: number | null } | null = null,
      ) {
        return { name, ty, default: v(ty, value), role, range };
      }
      function v(ty: string, value: number | boolean | string): Value {
        if (ty === "bool") return { kind: "bool", value };
        if (ty === "i32") return { kind: "int", value };
        return ty === "f32" ? { kind: "number", value } : { kind: "text", value };
      }
      const whole = (part: string) =>
        Object.fromEntries(
          schemas
            .find((s) => s.name === part)!
            .fields.map((f) => [f.name, f.default.value as number | boolean | string]),
        );
      const box = (x: number, y: number, w: number, h: number, color: number, layer: number) => ({
        Transform: { x, y },
        Rect: { w, h, color, layer },
      });
      const initial = (): Record<string, Record<string, Record<string, number | boolean | string>>> => ({
        "e1.0": { ...box(480, 98, 960, 4, 2830136, 0), Solid: {} },
        "e2.0": { ...box(640, 172, 200, 12, 6119787, 0), Solid: {} },
        "e3.0": {
          ...box(120, 118, 36, 36, 15873611, 2),
          Player: { grounded: true, vy: -0.5, lives: 3, trail: 16746496 },
        },
        "e4.0": { ...box(260, 118, 14, 14, 14268810, 1), Note: {} },
        "e5.0": { ...box(400, 200, 14, 14, 14268810, 1), Note: {} },
        "e6.0": { Transform: { x: 0, y: 0 } },
        "e7.0": { Transform: { x: 480, y: 500 }, Text: { text: "Notes 0", size: 2, color: 14268810 } },
        "e8.0": {
          Transform: { x: 40, y: 60 },
          Sprite: {
            image: "walker.png",
            frame: "",
            w: 32,
            h: 32,
            src_x: 0,
            src_y: 0,
            src_w: 8,
            src_h: 0,
            tint: 16777215,
            flip_x: false,
            flip_y: false,
            layer: 3,
          },
          // What the engine holds for a character at rest: every field of each part, defaults too.
          Collider: { ...whole("Collider"), shape: "capsule", w: 12, h: 24, layer: 2 },
          Mover: { ...whole("Mover"), push: 2 },
        },
        ...(stack
          ? {
              "e9.0": { ...box(120, 118, 60, 60, 6119787, 1), Opens: { target: "player", then: "" } },
              "e10.0": box(480, 270, 960, 540, 0, 9),
              "e11.0": { Transform: { x: 120, y: 118 } },
            }
          : null),
        ...(camera ? { "e12.0": { Transform: { x: 480, y: 270 }, Camera: { zoom: 1 } } } : null),
      });
      // A scene with nothing in it has nothing in its world either.
      let world = entities.length ? initial() : {};
      let listed = entities;
      // The crowd: every third an ember (the game's own part), every seventh a crawler, the rest plain sprites.
      for (const e of entities) {
        if (world[e.id]) continue;
        const n = Number(e.id.slice(1).split(".")[0]);
        const sprite = {
          Transform: { x: (n * 37) % 960, y: (n * 53) % 540 },
          Sprite: {
            image: n % 2 ? "tiles.png" : "props.png",
            frame: "",
            w: 16,
            h: 16,
            src_x: 0,
            src_y: 0,
            src_w: 16,
            src_h: 16,
            tint: 16777215,
            flip_x: false,
            flip_y: false,
            layer: 1,
          },
        };
        world[e.id] = n % 3 === 0 ? { ...sprite, Ember: {} } : n % 7 === 0 ? { ...sprite, Crawler: {} } : sprite;
      }
      const reloads: { number: number; script: string; step: number; ok: boolean; error: string | null }[] = [];
      const refuse = (message: string) => ({ kind: "invalidInput", message, detail: null, data: null });
      const picture = (step: number) => {
        const at = [...frames].reverse().find((p) => p.step <= step) ?? frames[0]!;
        // No camera: the world and the picture are one, 960 by 540 from the bottom-left corner.
        const view = { left: 0, bottom: 0, right: 960, top: 540 };
        return { step, width: 960, height: 540, png: at.png, ms: 4.1, view, viewProjection: null, ...studio.shows };
      };
      /** Where the player stands in each real picture, so the outline sits on it. */
      const walk: Record<number, [number, number]> = { 1: [120, 118], 40: [200, 118], 80: [360, 162], 120: [520, 118] };
      const move = () => {
        const at = [...frames].reverse().find((p) => p.step <= studio.step) ?? frames[0]!;
        const [x, y] = walk[at.step]!;
        Object.assign(world["e3.0"]!.Transform!, { x, y });
      };
      const placed = (p?: StudioProblem | null) =>
        p ? { ...p, file: p.file === null ? null : `${root}/${p.file}` } : null;
      const position = () => ({ step: studio.step, checksum: "eac671b66482ad35" });
      const studio: StudioStub = {
        step: 0,
        running: false,
        playing: false,
        channel: null,
        problems: [],
        test: {
          passed: true,
          runs: 1,
          failed: 0,
          run: "demo.toml",
          own: true,
          line: "120 steps to run checksum 1b1b1b1b1b1b1b1b",
          said: "120 steps to run checksum 1b1b1b1b1b1b1b1b",
          step: null,
          problem: null,
          each: [{ run: "demo.toml", passed: true, line: "120 steps" }],
        },
        sounds: [],
        // What each step took, as the pinned engine answers it: under half a millisecond, a little
        // more every few steps, for the run's first minute. (An older engine is costs: null.)
        costs: Object.fromEntries(Array.from({ length: 3600 }, (_, i) => [i + 1, 0.3 + ((i * 7) % 13) / 50])),
        replays: [],
        events: [],
        trial: [],
        comparing: false,
        trialEnded: null,
        overlay: false,
        scene: null,
        frame(step) {
          studio.step = step;
          // Played along a kept run, its end stays and the picture says so, as the door's does.
          const along = (studio.played ?? 0) > step;
          if (!along) {
            studio.played = step;
            studio.changedBack = false;
          }
          move();
          const kept = Array.from({ length: Math.floor((studio.played ?? 0) / 600) }, (_, i) => (i + 1) * 600);
          window.__ipc.send(studio.channel, {
            kind: "frame",
            ...picture(step),
            ...(along ? { keptTo: studio.played, keyframes: kept } : { keyframes: kept }),
          });
        },
        startProblem: null,
        refusal: null,
        held: null,
        holdAt(line, step, entity, fn = "patrol", caller = 27, error) {
          studio.playing = false;
          studio.step = step;
          studio.held = { line, step, entity, fn, caller, error: error ?? null };
          window.__ipc.send(studio.channel, { kind: "paused" });
        },
        stop(message, problem) {
          studio.playing = false;
          studio.refusal = problem ?? null;
          window.__ipc.send(studio.channel, { kind: "stopped", message, problem: placed(problem) });
        },
      };
      window.__studio = studio;
      // The scenes and scripts added to the game here, which a game loaded again lists.
      const added = { scenes: [] as string[], scripts: [] as string[] };
      const info = () => {
        const named = [...(scenes ? ["demo.toml", "bridge.toml"] : []), ...added.scenes];
        return {
          project: `${root}/game.toml`,
          ...position(),
          scripts: [script, ...added.scripts],
          actions: ["jump"],
          players: 1,
          ...(named.length ? { scenes: scenes ? named : ["demo.toml", ...named], scene: studio.scene } : null),
        };
      };
      const h = window.__ipc.handlers;
      // The other scene: one board, turned upright, as the engine would start it.
      h.engine_scene = ({ name }) => {
        studio.scene = name as string;
        studio.step = 0;
        studio.played = 0;
        studio.playing = false;
        if (name === "bridge.toml") {
          world = {
            "e1.0": {
              Transform: { x: 480, y: 270 },
              Rotation: { angle: 90 },
              Rect: { w: 200, h: 10, color: 6119787, layer: 1 },
            },
          };
          // And a floor of tiles under it: four rows of sixty cells from the frame's corner, with a
          // mark of the game's own (C) that draws nothing.
          world["e2.0"] = {
            Transform: { x: 0, y: 0 },
            Tilemap: {
              image: "art/tiles.png",
              tile: 16,
              tile_h: 0,
              legend: "#=",
              rows: `${".".repeat(60)}\n....C${".".repeat(55)}\n${"=".repeat(60)}\n${"#".repeat(60)}\n`,
              layer: -1,
            },
            TileCollider: { solid: "#", one_way: "=" },
          };
          listed = [
            { id: "e1.0", name: "bridge" },
            { id: "e2.0", name: "floor" },
          ];
        } else if (added.scenes.includes(name as string)) {
          // A new scene has no things.
          world = {};
          listed = [];
        } else {
          world = initial();
          listed = entities;
        }
        return picture(0);
      };
      h.engine_status = () => ({
        project: game ? `${root}/game.toml` : null,
        frost: frostProblem ? null : "/usr/local/bin/frost",
        frostProblem: frostProblem ?? null,
        frostVersion: frostProblem ? null : engine,
        running: studio.running,
        playing: studio.playing,
        handsShareAFile: studio.handsShareAFile ?? false,
      });
      h.engine_refusal = () => placed(studio.refusal);
      h.engine_start = () => {
        if (studio.startProblem) throw refuse(studio.startProblem);
        studio.running = true;
        studio.step = 0;
        studio.played = 0;
        return info();
      };
      h.engine_stop = () => [studio.running, (studio.running = false)][0];
      h.engine_info = info;
      // Each thing a scene writes at its table's line there, as the pinned engine lists it.
      const thingsWritten = () => {
        const scene = studio.scene ?? "demo.toml";
        const lines = (files[`${root}/${scene}`] ?? "").split("\n");
        return listed.map((thing) => {
          const at = thing.name ? lines.indexOf(`[${thing.name}]`) + 1 : 0;
          return { ...thing, parent: null, file: at ? scene : null, line: at || null, placed: null };
        });
      };
      h.engine_entities = thingsWritten;
      // The list in pages as the host sends it: one page of what engine_entities answers then.
      h.engine_entities_paged = (a) =>
        ((all: unknown[]) => (window.__ipc.send(a.onPage, all), all.length))(h.engine_entities!(a) as unknown[]);
      h.engine_components = () => schemas;
      h.engine_entity = ({ entity }) =>
        Object.entries(world[entity as string] ?? {}).map(([component, fields]) => ({
          component,
          fields: Object.entries(fields).map(([name, value]) => ({
            name,
            value: v(schemas.find((s) => s.name === component)!.fields.find((s) => s.name === name)!.ty, value),
          })),
        }));
      h.engine_profile = () => ({
        frame: studio.step,
        totalMs: 0.21,
        spans: [
          { name: "script", count: 1, totalMs: 0.12, maxMs: 0.12 },
          { name: "render.build", count: 1, totalMs: 0.3, maxMs: 0.3 },
        ],
        draws: 12,
      });
      // A copy each time, as answers that cross the native boundary are.
      h.engine_reloads = () => reloads.map((r) => ({ ...r }));
      // The names a project file can write with the keyboard's code for each, as the engine lists them.
      const names = [
        ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((name) => ({ name, code: `Key${name}` })),
        ..."0123456789".split("").map((name) => ({ name, code: `Digit${name}` })),
        ...["Space", "Enter", "Tab", "Escape"].map((name) => ({ name, code: name })),
        ...["Left", "Right", "Up", "Down"].map((name) => ({ name, code: `Arrow${name}` })),
        // A pointer's buttons and a gamepad's are named as the engine names them; the code is the name.
        ...["MouseLeft", "MouseRight", "MouseMiddle", "PadA", "PadB", "PadStart"].map((name) => ({ name, code: name })),
        ...["PadLeftX", "PadLeftY", "PadRightX", "PadRightY"].map((name) => ({ name, code: name })),
      ];
      h.engine_keys = () => {
        if (!keys)
          throw refuse(
            'E0412: there is no command or method named "input.keys". Run `frost protocol` for the commands.',
          );
        return {
          keys: keys.map((k) => ({ key: null, negative: null, positive: null, ...k })),
          names,
          pointer: pointer ?? null,
        };
      };
      h.engine_audio = ({ since }) =>
        studio.sounds
          .filter(
            (s) => s.step <= studio.step && (since === null || since === undefined || s.step >= (since as number)),
          )
          .map((s) => ({ ...s }));
      // The reads of the timeline's lanes; every other read answers an empty object.
      h.engine_read = ({ method, params }) => {
        const asked = JSON.parse((params as string) || "{}") as Record<string, unknown>;
        // The pinned engine has no profiler: these are a newer engine's (profileFrames.spec.ts answers them).
        if (method === "profile.summary" || method === "profile.spikes" || method === "profile.flame") {
          throw { kind: "unavailable", message: `E0412: there is no command or method named "${method}".` };
        }
        if (method === "profile.steps") {
          if (studio.costs === null) {
            throw { kind: "unavailable", message: 'E0412: there is no command or method named "profile.steps".' };
          }
          const to = Math.min(Number(asked.to ?? Infinity), studio.step);
          const from = Number(asked.from ?? 1);
          const detail = (step: number, played: number) => {
            const replayed = studio.replays.includes(step);
            const ms = replayed ? 0.14 : played;
            return {
              step,
              ms,
              stopped: false,
              replayed,
              // Nested as the engine nests them: each span under the one it ran inside, calls at their lines.
              spans: [
                { name: "step", ms, count: 1, parent: null, at: null },
                { name: "physics", ms: ms * 0.25, count: 1, parent: 0, at: null },
                { name: "scripts", ms: ms * 0.7, count: 1, parent: 0, at: null },
                { name: "script demo.luau", ms: ms * 0.7, count: 1, parent: 2, at: null },
                { name: "step()", ms: ms * 0.65, count: 1, parent: 3, at: "demo.luau:9" },
                { name: "physics.ray", ms: ms * 0.5, count: 40, parent: 4, at: "demo.luau:2" },
                // Summed over the two pictures drawn of the step, as the engine's record is.
                { name: "render.build", ms: 0.6, count: 2, parent: null, at: null },
              ],
              // The engine's step record adds every picture drawn of the step: drawn twice, 24.
              counters: { draw_calls: 24 },
            };
          };
          // One stretch a column: the slowest step of each, as the engine cuts the steps up to `to`.
          if (asked.buckets !== undefined) {
            // From the stretch asked for (a window of a long run), else from the first step.
            const span = to - from + 1;
            const count = Math.max(0, Math.min(Number(asked.buckets), span));
            const buckets = Array.from({ length: count }, (_, k) => {
              const first = from + Math.floor((k * span) / count);
              const last = from + Math.floor(((k + 1) * span) / count) - 1;
              let slowest: { step: number; ms: number } | null = null;
              for (let step = first; step <= last; step++) {
                const ms = studio.costs?.[step];
                if (ms !== undefined && (!slowest || ms > slowest.ms)) slowest = { step, ms };
              }
              return { from: first, to: last, step: slowest?.step ?? null, ms: slowest?.ms ?? null };
            });
            const worst = Object.entries(studio.costs)
              .map(([step, ms]) => ({ step: Number(step), ms }))
              .filter((s) => s.step <= to)
              .sort((a, b) => b.ms - a.ms || a.step - b.step)
              .slice(0, Number(asked.worst ?? 5))
              .map((s) => detail(s.step, s.ms));
            // Summed over the run when asked: the scripts' time, and each script's part of it.
            const totals = asked.totals
              ? {
                  from: 1,
                  to,
                  steps: to,
                  spans: [
                    { name: "scripts", ms: 70, count: to, parent: null, at: null },
                    { name: "script demo.luau", ms: 49, count: to, parent: 0, at: null },
                    { name: "script kit.luau", ms: 21, count: to, parent: 0, at: null },
                  ],
                }
              : null;
            return JSON.stringify({ step: studio.step, from: 1, to, steps: null, buckets, worst, totals });
          }
          const steps = Object.entries(studio.costs)
            .map(([step, ms]) => ({ step: Number(step), ms }))
            .filter((s) => s.step >= from && s.step <= to)
            .map((s) => (asked.spans ? detail(s.step, s.ms) : s));
          const worst = Object.entries(studio.costs)
            .map(([step, ms]) => ({ step: Number(step), ms }))
            .filter((s) => s.step <= to)
            .sort((a, b) => b.ms - a.ms || a.step - b.step)
            .slice(0, Number(asked.worst ?? 5))
            .map((s) => detail(s.step, s.ms));
          return JSON.stringify({ step: studio.step, kept: 3600, from, to, steps, worst });
        }
        if (method === "events.since" && asked.against === "accepted") {
          const all = (studio.acceptedEvents ?? [])
            .filter((e) => e.step <= Number(asked.to ?? studio.step))
            .map((e, i) => ({ n: i + 1, value: null, ...e }));
          return JSON.stringify({ step: studio.step, from: 0, made: all.length, events: all, against: "accepted" });
        }
        if (method === "events.since") {
          const all = studio.events
            .filter((e) => e.step <= studio.step)
            .map((e, i) => ({ n: i + 1, value: null, ...e }));
          const after = Number(asked.after ?? 0);
          return JSON.stringify({
            step: studio.step,
            from: 0,
            made: all.length,
            events: all.filter((e) => e.n > after),
          });
        }
        // The things that have every part asked for, as the engine lists them.
        if (method === "world.entities") {
          const want = Array.isArray(asked.with) ? (asked.with as string[]) : [];
          const ids = Object.keys(world).filter((id) => want.every((part) => world[id]![part] !== undefined));
          return JSON.stringify({
            entities: thingsWritten().filter((thing) => ids.includes(thing.id)),
          });
        }
        // One thing's values as the game holds them now.
        if (method === "world.get") {
          const thing = world[String(asked.entity)];
          if (!thing) throw { kind: "notFound", message: `E0402: no entity ${String(asked.entity)}` };
          const component = String(asked.component);
          return JSON.stringify({ entity: asked.entity, components: { [component]: thing[component] ?? {} } });
        }
        // What is at a pixel (y from the top) as r198 answers a 2D game: what a press picks, by its one pass.
        if (method === "frame.at") {
          const { x, y } = asked as { x: number; y: number };
          const hits = (h.engine_pick!({ x, y, width: 960, height: 540 }) as { entity: string }[]).map((hit) => ({
            ...hit,
            material: "sprite",
            pass: "layers",
            tile: null,
            coverage: 255,
            node: false,
          }));
          return JSON.stringify({ step: studio.step, x, y, hits });
        }
        if (method === "render.passes")
          return JSON.stringify({
            step: studio.step,
            declared: false,
            passes: [{ name: "layers", draws: "layers", into: "frame", read: [] }],
          });
        // The player's place over the recorded run, as it walks; anything else is not there.
        return "{}";
      };
      h.engine_show = h.engine_picture_taken = () => null;
      // As the pinned engine answers a game with no copies made (`copy.list`, `copy.landed`).
      h.engine_copies = () => ({ landing: 0, copies: [], keeps: true });
      h.engine_copy_landed = () => ({ landing: 0, entries: [] });
      h.engine_check = () => ({
        errors: studio.problems.filter((p) => p.error).length,
        warnings: studio.problems.filter((p) => !p.error).length,
        problems: studio.problems.map((p) => placed(p)),
      });
      // The sprite's picture: one of the real frames stands in for the sheet.
      h.fs_read_image = ({ path }) => {
        if (path === `${root}/walker.png`) return `data:image/png;base64,${frames[0]!.png}`;
        // The floor's tiles: a sheet of 24, six to a row.
        if (path === `${root}/art/tiles.png`) return `data:image/png;base64,${tiles}`;
        throw { kind: "notFound", message: `${path as string} does not exist`, detail: null, data: null };
      };
      // The game's folder, for its assets: a sheet and a sound beside its files.
      h.fs_read_dir = ({ path }) => {
        if (path !== root)
          throw { kind: "notFound", message: `${path as string} does not exist`, detail: null, data: null };
        return ["walker.png", "jump.ogg", "demo.luau", "game.toml"].map((name) => ({
          name,
          path: `${root}/${name}`,
          kind: "file",
          size: 1,
          mtimeMs: null,
          ignored: false,
          excluded: false,
          hidden: false,
        }));
      };
      // The Agents view with a backend that has no tasks: its empty state, not a spinner.
      h.agent_subscribe ??= () => [];
      h.agent_providers ??= () => [];
      const agentsPath = "/src/features/agents/store.ts";
      await (await import(/* @vite-ignore */ agentsPath)).connect();
      h.engine_step = ({ steps }) => {
        studio.step += steps as number;
        studio.played = studio.step;
        studio.changedBack = false;
        move();
        return position();
      };
      h.engine_reset = () => {
        studio.step = 0;
        studio.played = 0;
        world = initial();
        return position();
      };
      // The game loaded again from its files on the same engine, played its input back to the
      // step it stood at (a new script added): the same world there, so it goes on from that step.
      h.engine_switch = () => {
        const at = studio.step;
        return { info: info(), step: at, same: true, before: "5eed0000aaaa1111", after: "5eed0000aaaa1111" };
      };
      // Who writes what is kept from the moment it is asked for; a game played again from its
      // start with that on is known whole.
      let blame: { on: boolean; since: number } = { on: false, since: 0 };
      h.engine_test = ({ accept }) => {
        // An Accept's answer says what it rewrote: the run, and its three shots (studioAccept.ts writes them).
        const accepted = accept ? { run: accept, shots: 3 } : null;
        return { ...studio.test, problem: studio.test.problem && placed(studio.test.problem), accepted };
      };
      // The recorded run, not what was played here: the game stands at its step.
      h.engine_seek_recorded = ({ step }) => {
        studio.playing = false;
        studio.step = step as number;
        move();
        // The recorded run is played again from its start: who writes what is kept all the way.
        if (blame.on) blame.since = 0;
        return picture(studio.step);
      };
      h.engine_seek = ({ step }) => {
        studio.playing = false;
        // The run after the moment is kept, as the door keeps it, until the game moves on.
        const played = Math.max(studio.played ?? studio.step, studio.step);
        studio.played = played;
        studio.step = Math.min(played, step as number);
        move();
        if (blame.on) blame.since = 0;
        return picture(studio.step);
      };
      // Where the engine draws a thing: the box around all it draws (its middle, y up), upright
      // around what is turned. A rectangle or a sprite, a line of words (six by eight to a
      // letter, times its size), the cells of a map that its legend draws.
      type Parts = Record<string, Record<string, unknown>>;
      const around = (parts: Parts): { x: number; y: number; w: number; h: number; layer: number } | null => {
        const at = parts.Transform as { x: number; y: number } | undefined;
        if (!at) return null;
        const map = parts.Tilemap as { tile: number; legend: string; rows: string; layer: number } | undefined;
        if (map) {
          const rows = map.rows.split("\n").filter((r) => r.length);
          let [left, right, low, high] = [Infinity, -Infinity, Infinity, -Infinity];
          rows.forEach((row, fromTop) =>
            [...row].forEach((letter, col) => {
              if (!map.legend.includes(letter)) return;
              const under = (rows.length - 1 - fromTop) * map.tile;
              [left, right] = [Math.min(left, col * map.tile), Math.max(right, (col + 1) * map.tile)];
              [low, high] = [Math.min(low, under), Math.max(high, under + map.tile)];
            }),
          );
          if (right <= left) return null;
          return {
            x: at.x + (left + right) / 2,
            y: at.y + (low + high) / 2,
            w: right - left,
            h: high - low,
            layer: map.layer,
          };
        }
        const size = (parts.Rect ?? parts.Sprite) as { w: number; h: number; layer?: number } | undefined;
        if (size) {
          const turn = (((parts.Rotation?.angle as number) ?? 0) * Math.PI) / 180;
          const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
          return {
            x: at.x,
            y: at.y,
            w: size.w * cos + size.h * sin,
            h: size.w * sin + size.h * cos,
            layer: size.layer ?? 0,
          };
        }
        const words = parts.Text as { text: string; size: number } | undefined;
        return words ? { x: at.x, y: at.y, w: words.text.length * 6 * words.size, h: 8 * words.size, layer: 0 } : null;
      };
      // What the engine draws in a box of the frame (x from the left, y from the top), the one
      // in front first, each with its box from the frame's top-left corner.
      h.engine_boxes = ({ x, y, width, height }) =>
        Object.entries(world)
          .flatMap(([entity, parts]) => {
            const box = around(parts);
            if (!box) return [];
            const [left, top] = [box.x - box.w / 2, 540 - box.y - box.h / 2];
            const [bx, by] = [x as number, y as number];
            if (left >= bx + (width as number) || left + box.w <= bx) return [];
            if (top >= by + (height as number) || top + box.h <= by) return [];
            const fills = box.w * box.h > 0.9 * 960 * 540;
            const kind = parts.Tilemap ? "Tilemap" : parts.Rect ? "Rect" : parts.Sprite ? "Sprite" : "Text";
            return [{ entity, x: left, y: top, w: box.w, h: box.h, fills, kind, layer: box.layer }];
          })
          .sort((a, b) => b.layer - a.layer);
      // What a press picks, as the engine answers it: what is drawn at the pixel (y from the
      // top), the one in front first and what covers the whole frame last. A rectangle or a
      // sprite (turned by its Rotation), a line of words, or a cell of a map whose letter its
      // legend draws.
      h.engine_pick = ({ x, y, width, height }) => {
        const [px, py] = [x as number, (height as number) - (y as number)];
        const drawsAt = (parts: Parts) => {
          const at = parts.Transform as { x: number; y: number } | undefined;
          if (!at) return null;
          if (parts.Text && !parts.Rect && !parts.Sprite) {
            const box = around(parts)!;
            const on = Math.abs(px - box.x) <= box.w / 2 && Math.abs(py - box.y) <= box.h / 2;
            return on ? { kind: "Text", layer: 0, fills: false } : null;
          }
          const map = parts.Tilemap as { tile: number; legend: string; rows: string; layer: number } | undefined;
          if (map) {
            const rows = map.rows.split("\n").filter((r) => r.length);
            const [col, fromTop] = [
              Math.floor((px - at.x) / map.tile),
              rows.length - 1 - Math.floor((py - at.y) / map.tile),
            ];
            const letter = rows[fromTop]?.[col];
            return letter && map.legend.includes(letter) ? { kind: "Tilemap", layer: map.layer, fills: false } : null;
          }
          const [kind, size] = parts.Rect
            ? ["Rect", parts.Rect]
            : parts.Sprite
              ? ["Sprite", parts.Sprite]
              : [null, null];
          if (!kind || !size) return null;
          const { w, h, layer } = size as { w: number; h: number; layer: number };
          const turn = (((parts.Rotation?.angle as number) ?? 0) * Math.PI) / 180;
          const [dx, dy] = [px - at.x, py - at.y];
          const [lx, ly] = [dx * Math.cos(turn) + dy * Math.sin(turn), -dx * Math.sin(turn) + dy * Math.cos(turn)];
          if (Math.abs(lx) > w / 2 || Math.abs(ly) > h / 2) return null;
          return { kind, layer: layer ?? 0, fills: w >= (width as number) && h >= (height as number) };
        };
        return Object.entries(world)
          .flatMap(([entity, parts]) => {
            const drawn = drawsAt(parts);
            const name = listed.find((e) => e.id === entity)?.name ?? null;
            return drawn ? [{ entity, name, alpha: 255, ...drawn }] : [];
          })
          .sort((a, b) => Number(a.fills) - Number(b.fills) || b.layer - a.layer)
          .map(({ fills: _fills, ...hit }) => hit);
      };
      h.engine_blame = ({ on }) => {
        if (on && !blame.on) blame = { on: true, since: studio.step };
        if (!on) blame = { on: false, since: 0 };
        return {
          step: studio.step,
          on: blame.on,
          since: blame.on ? blame.since : null,
          whole: blame.on && blame.since === 0,
        };
      };
      const plain = { function: null, callers: [], system: null };
      const written = (line: number, to: number) => ({
        kind: "scene",
        file: "demo.toml",
        line,
        ...plain,
        first: 0,
        last: 0,
        writes: 1,
        old: { kind: "number", value: 0 },
        new: { kind: "number", value: to },
      });
      // The player's x: the scene put it at 120; the script's walk() has moved it since step 40.
      const walked = () => ({
        kind: "script",
        file: script,
        line: 2,
        function: "walk",
        callers: [{ file: script, line: 9, function: "step" }],
        system: null,
        first: 40,
        last: studio.step,
        writes: studio.step - 39,
        old: { kind: "number", value: 120 },
        new: { kind: "number", value: world["e3.0"]!.Transform!.x as number },
      });
      h.engine_blame_value = ({ entity, component, field }) => {
        if (!blame.on) throw refuse("E0431: nothing keeps who writes what. Run blame.on first.");
        const value = world[entity as string]?.[component as string]?.[field as string];
        const now = typeof value === "number" ? { kind: "number", value } : null;
        const moved = entity === "e3.0" && component === "Transform" && field === "x" && studio.step >= 40;
        const unknown = blame.since > 0;
        return {
          step: studio.step,
          value: now,
          since: blame.since,
          writer: unknown
            ? {
                kind: "unknown",
                file: null,
                line: null,
                ...plain,
                first: null,
                last: null,
                writes: null,
                old: null,
                new: null,
              }
            : moved
              ? walked()
              : written(5, 120),
          history: moved && !unknown ? [written(5, 120)] : [],
        };
      };
      h.engine_blame_entity = ({ entity }) => ({
        step: studio.step,
        name: listed.find((e) => e.id === entity)?.name ?? null,
        since: blame.since,
        made: {
          kind: "scene",
          file: "demo.toml",
          line: 5,
          ...plain,
          first: 0,
          last: 0,
          writes: null,
          old: null,
          new: null,
        },
      });
      h.engine_blame_pixel = ({ x, y }) => {
        const [px, py] = world["e3.0"]!.Transform
          ? [world["e3.0"]!.Transform!.x as number, 540 - (world["e3.0"]!.Transform!.y as number)]
          : [0, 0];
        const on = Math.abs((x as number) - px) < 12 && Math.abs((y as number) - py) < 12;
        const hit = (entity: string, name: string, kind: string, layer: number, writer: unknown) => ({
          entity,
          name,
          kind,
          layer,
          alpha: 255,
          made: {
            kind: "scene",
            file: "demo.toml",
            line: 5,
            ...plain,
            first: 0,
            last: 0,
            writes: null,
            old: null,
            new: null,
          },
          placed: [
            { component: "Transform", field: "x", value: null, writer },
            { component: "Transform", field: "y", value: null, writer: written(5, 118) },
          ],
        });
        return {
          step: studio.step,
          since: blame.since,
          hits: on
            ? [
                hit("e3.0", "player", "Rect", 2, studio.step >= 40 ? walked() : written(5, 120)),
                hit("e1.0", "ground", "Rect", 0, written(2, 480)),
              ]
            : [],
        };
      };
      // A thing written in the scene is taken out or copied; one made by a script is not.
      // As the engine does it: the running game takes the change at once, where it stands.
      h.engine_edit_thing = ({ name, copy, at, entity }) => {
        if (!listed.some((e) => e.name === name)) return { step: 0, name: "", live: false };
        const live = !!entity && !!world[entity as string];
        const made = copy ? `${name as string}_2` : "";
        if (live && copy) {
          const id = `e${90 + listed.length}.0`;
          const parts = structuredClone(world[entity as string]!);
          const [x, y] = (at as [number, number] | null) ?? [];
          if (parts.Transform && x !== undefined) Object.assign(parts.Transform, { x, y });
          world[id] = parts;
          listed = [...listed, { id, name: made }];
        } else if (live) {
          delete world[entity as string];
          listed = listed.filter((e) => e.id !== entity);
        }
        return { step: 2, name: made, live };
      };
      // The paused picture with its physics over it: the same picture here, and the flag to check.
      h.engine_overlay = ({ on }) => {
        studio.overlay = on as boolean;
        return picture(studio.step);
      };
      // What was held, as the engine records it: each change at the step it came, made runs.
      const held: { step: number; player: number; action: string; value: number }[] = [];
      h.engine_set_input = ({ player, action, value }) => {
        held.push({
          step: studio.step,
          player: (player as number) - 1,
          action: action as string,
          value: value as number,
        });
        return null;
      };
      h.engine_input = () => {
        const open = new Map<string, { from: number; value: number }>();
        const runs: { player: number; action: string; from: number; to: number | null; value: number }[] = [];
        for (const change of held.filter((c) => c.step <= studio.step)) {
          const key = `${change.player}:${change.action}`;
          const was = open.get(key);
          if (was)
            runs.push({
              player: change.player,
              action: change.action,
              from: was.from,
              to: change.step,
              value: was.value,
            });
          open.delete(key);
          if (change.value !== 0) open.set(key, { from: change.step, value: change.value });
        }
        for (const [key, was] of open) {
          const [player, action] = key.split(":");
          runs.push({ player: Number(player), action: action!, from: was.from, to: null, value: was.value });
        }
        return runs.sort((a, b) => a.from - b.from);
      };
      h.engine_set = ({ entity, component, field, value }) => {
        const ty = schemas.find((s) => s.name === component)?.fields.find((s) => s.name === field)?.ty;
        const sent = value as Value;
        if (!ty) throw refuse(`E0414: ${component as string} has no field ${field as string}`);
        // The engine's own rules: a whole-number field takes no fraction, a size is not negative.
        if (ty === "i32" && sent.kind !== "int")
          throw refuse(`E0416: ${component as string}.${field as string} takes a whole number`);
        if (component === "Rect" && (field === "w" || field === "h") && (sent.value as number) < 0)
          throw refuse(`E0416: ${component}.${field} must not be negative`);
        world[entity as string]![component as string]![field as string] = sent.value as number | boolean | string;
        return null;
      };
      // A named thing has a table in the scene to write on; one a script makes has none.
      const kept: string[] = [];
      (window as unknown as { __studioKept: string[] }).__studioKept = kept;
      h.engine_keep_value = ({ name, component, field, value }) => {
        if (!listed.some((e) => e.name === name)) return 0;
        kept.push(`${name as string} ${component as string}.${field as string}=${String((value as Value).value)}`);
        return kept.length;
      };
      h.engine_reload = ({ name, source }) => {
        const line = (source as string).split("\n").findIndex((l) => l.includes("syntax error here"));
        const error = line < 0 ? null : `E0301 ${name as string} line ${line + 1}: expected an expression`;
        reloads.push({ number: reloads.length + 1, script: name as string, step: studio.step, ok: !error, error });
        if (error) throw refuse(error);
        // Loaded again while the game stands back in a kept run: going on along it plays the change.
        if ((studio.played ?? 0) > studio.step) studio.changedBack = true;
        return position();
      };
      h.engine_capture = () => picture(studio.step);
      h.engine_play = ({ onEvent }) => {
        studio.playing = true;
        studio.channel = onEvent;
        return null;
      };
      h.engine_pause = () => {
        studio.playing = false;
        return null;
      };
      // The script debugger: a stop at a line of demo.luau in `patrol`, called by `step`.
      const debugState = () => {
        const held = studio.held;
        return {
          attached: true,
          named: true,
          paused: held !== null,
          step: held?.step ?? studio.step,
          reason: held ? (held.error ? "error" : "breakpoint") : null,
          file: held ? `${root}/demo.luau` : null,
          name: held ? "demo.luau" : null,
          line: held?.line ?? null,
          error: held?.error ?? null,
          entity: held?.entity ?? null,
          stops: 1,
          waiting: [],
        };
      };
      h.engine_debug_state = () => debugState();
      h.engine_debug_stack = () =>
        studio.held
          ? [
              { file: `${root}/demo.luau`, name: "demo.luau", function: studio.held.fn, line: studio.held.line },
              { file: `${root}/demo.luau`, name: "demo.luau", function: "step", line: studio.held.caller },
            ]
          : [];
      h.engine_debug_scope = ({ frame }) =>
        frame === 0
          ? {
              locals: [
                {
                  name: "slime",
                  kind: "number",
                  value: "3",
                  reference: null,
                  entity: "e3.0",
                  entityName: studio.held?.entity ?? null,
                },
                { name: "dt", kind: "number", value: "0.016666666666666666", reference: null },
                { name: "s", kind: "table", value: "table", reference: 7 },
                { name: "x", kind: "number", value: "29.8", reference: null },
              ],
              upvalues: [],
            }
          : { locals: [{ name: "dt", kind: "number", value: "0.016666666666666666", reference: null }], upvalues: [] };
      h.engine_debug_expand = () => [
        { name: "home", kind: "number", value: "45", reference: null },
        { name: "dir", kind: "number", value: "-1", reference: null },
      ];
      h.engine_debug_step = () => {
        if (studio.held) studio.held = { ...studio.held, line: studio.held.line + 1 };
        return debugState();
      };
      h.engine_debug_continue = () => {
        studio.held = null;
        return debugState();
      };
      // A run kept to be named as a test, and saved: as the door keeps and writes them.
      h.engine_keep_run = () => studio.step;
      h.engine_save_test = ({ name, shots }) => {
        (window as unknown as { __savedTest: unknown }).__savedTest = { name, shots };
        return {
          passed: true,
          runs: 2,
          failed: 0,
          run: "demo.toml",
          own: true,
          line: "",
          said: "",
          step: null,
          problem: null,
        };
      };
      h.engine_drop_run = () => null;
      h.engine_templates = () => ["platformer", "pong", "blank"].map((name) => ({ name, about: null }));
      h.engine_create_project = ({ dir }) => ({ folder: dir, scene: "level.toml", script: "main.luau" });
      const files: Record<string, string> = {
        [`${root}/game.toml`]: 'name = "First 2D"\nscene = "demo.toml"\nscripts = ["demo.luau"]\n',
        [`${root}/${script}`]: "-- the player\nlocal speed = 220\n",
        [`${root}/demo.toml`]: demo,
      };
      const readText = h.fs_read_text;
      h.fs_read_text = (args) => {
        const text = files[args.path as string];
        if (text !== undefined) return text;
        if (readText) return readText(args);
        throw { kind: "notFound", message: `${args.path as string} does not exist`, detail: null, data: null };
      };
      (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles = files;
      // What the stubs of the game's steps, files and saves (studioFixtureFiles.ts) share with these.
      (window as unknown as { __studioGame: StudioGame }).__studioGame = {
        ...{ studio, root, script, added, files, picture },
        startScene: () => ((world = initial()), (listed = entities)),
        addParts: (entity, parts, declared) => {
          for (const part of declared) {
            if (schemas.some((s) => s.name === part.name)) continue;
            schemas.push({ name: part.name, fields: part.fields.map(([name, ty, value]) => f(name, ty, value)) });
          }
          world[entity] = structuredClone(parts);
        },
      };
    },
    {
      openingRoot: options.root,
      frames: options.empty ? blankFrames(FRAME_STEPS) : frames(),
      tiles: readFileSync(join(here, "fixtures", "studio", "tiles.png")).toString("base64"),
      entities: options.empty
        ? []
        : [
            ...STUDIO_ENTITIES,
            ...Array.from({ length: options.crowd ?? 0 }, (_, i) => ({ id: `e${i + 20}.0`, name: null })),
            ...(options.stack
              ? [
                  { id: "e9.0", name: "lamp" },
                  { id: "e10.0", name: "shade" },
                  { id: "e11.0", name: "spot" },
                ]
              : []),
            ...(options.camera ? [{ id: "e12.0", name: "view" }] : []),
          ],
      script: STUDIO_SCRIPT,
      game: options.game ?? true,
      frostProblem: options.frostProblem,
      engine: PINNED_ENGINE,
      keys: options.keys === undefined ? [{ action: "jump", player: 0, key: "Space" }] : options.keys,
      scenes: options.scenes ?? false,
      stack: options.stack ?? false,
      camera: options.camera ?? false,
      pointer: options.pointer ?? null,
      demo: demoScene(options),
    },
  );
  // oxlint-disable-next-line no-await-in-loop -- each stub goes over the handlers the one before it set
  for (const stub of [stubGameFiles, serveStudioScenes, serveStudioSeries, stubAccept, stubMoments, stubPlayed])
    await stub(page);
}

/** Has the Studio feature look at the open folder again, as it does when a project opens. */
export async function detectStudioProject(page: Page) {
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ path);
    await executeAction("studio.game.detect");
  });
}

/** Something other than the person changes files of the stubbed game: they are on trial. */
export async function changeOnTrial(page: Page, names: string[]) {
  await page.evaluate((names) => {
    window.__studio.trial = names;
    window.__ipc.emit({ type: "fsChanged", created: [], modified: [], removed: [] });
  }, names);
}

/** A file of the stubbed game changes on disk (`name` relative to the project folder). */
export async function saveStudioFile(page: Page, name: string, text: string) {
  await page.evaluate(
    async ({ name, text }) => {
      const projectPath = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      const path = `${useProject.getState().project.root}/${name}`;
      (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles[path] = text;
      window.__ipc.emit({ type: "fsChanged", created: [], modified: [path], removed: [] });
    },
    { name, text },
  );
}

/**
 * Waits until the game's own test has said what it says, so a picture of the transport or the
 * dock never catches the line before or after it comes: once the game is up the run tests
 * itself, and its line ("The run is the test, and it passes") arrives a moment later. Settled
 * means no game is up, or the test is not running and has an answer; then one frame is drawn.
 */
export async function testLineSettled(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const store = "/src/features/studio/store.ts";
        const test = "/src/features/studio/gameTest.ts";
        const { useStudio } = await import(/* @vite-ignore */ store);
        const { useGameTest } = await import(/* @vite-ignore */ test);
        if (useStudio.getState().phase !== "ready") return true;
        const { running, result, failure } = useGameTest.getState();
        return !running && (result !== null || failure !== null);
      }),
    )
    .toBe(true);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
