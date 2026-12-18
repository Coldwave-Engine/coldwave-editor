/**
 * The stubbed engine's side of an animation's clips, on top of `stubStudioEngine`: a game whose
 * project file declares four clips on one sheet, a thing that plays them as its script sets
 * them, and the host's command that writes a clip's line as one step of the undo stack.
 *
 * The answers are shaped as the pinned engine (r185) gave them for a game of this kind, played
 * 120 steps under `frost serve` (the thing idle to step 29, set to `run` at step 30 and to `land`
 * at step 90): `world.query {with: ["Clip"], fields: ["Clip.name", "Clip.frame"]}`,
 * `world.series` of `Clip.name` by the thing's id, `graph.uses` of the `Clip` part and of its
 * `name` field, `events.since` (footstep at steps 41, 59 and 78 with the frame as its value,
 * landed at 101), and the refusal of a clip that starts past 16384 pixels (E0408).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import type { StudioGame } from "./studioFixtureFiles";

const here = dirname(fileURLToPath(import.meta.url));

/** The project file: the frame's four clips on art/hero.png, each a row of 12 × 17 frames. */
export const CLIPS_TOML = [
  'title = "Ballast"',
  'scene = "demo.toml"',
  'scripts = ["demo.luau"]',
  "",
  "[window]",
  "size = [960, 540]",
  "",
  "# The hero's clips.",
  "[clips]",
  'idle = { image = "art/hero.png", frame = [12, 17], at = [0, 0], count = 2, fps = 4 }',
  'run = { image = "art/hero.png", frame = [12, 17], at = [0, 17], count = 6, events = [{ frame = 2, name = "footstep" }, { frame = 5, name = "footstep" }] }   # the run',
  'jump = { image = "art/hero.png", frame = [12, 17], at = [0, 34], count = 3, fps = 12, loop = false }',
  'land = { image = "art/hero.png", frame = [12, 17], at = [0, 51], count = 2, fps = 12, loop = false, end = "landed" }',
  "",
].join("\n");

const SCENE = [
  "# the first level",
  "[ground]",
  "Solid = {}",
  "",
  "[player]",
  "Player = { grounded = true }",
  'Sprite = { image = "art/hero.png" }',
  'Clip = { name = "idle" }',
  "",
].join("\n");

const SCRIPT = [
  "function step(dt)",
  '    local hero = find("player")',
  "    local n = (state.n or 0) + 1",
  "    state.n = n",
  "    if n == 30 then",
  '        set(hero, "Clip", "name", "run")',
  '        set(hero, "Clip", "time", 0)',
  "    end",
  "    if n == 90 then",
  '        set(hero, "Clip", "name", "land")',
  '        set(hero, "Clip", "time", 0)',
  "    end",
  "end",
  "",
].join("\n");

/** What a spec may set on the stub: `refuse` makes the next write fail as the host says a refusal. */
export interface ClipsStub {
  /** Every write asked of the host, in order. */
  writes: { name: string; value: string }[];
  /** No thing has a `Clip` in the running game. */
  nobody: boolean;
  /**
   * The engine answers `graph.uses {kind: "clip"}` (r188). Left false it refuses the kind as
   * r185 does (E0413), and who plays a clip is found from the lines that name the `Clip` part.
   */
  says: boolean;
}

declare global {
  interface Window {
    __clips: ClipsStub;
  }
}

/** Installs the clips' game over the stubbed engine; call after `stubStudioEngine`, before the project is detected. */
export async function stubClips(page: Page, project: string = CLIPS_TOML, says = false) {
  const row = readFileSync(join(here, "fixtures", "studio", "hero.png")).toString("base64");
  await page.evaluate(
    async ({ row, project, scene, script, says }) => {
      const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
      const { studio, root, files } = game;
      const h = window.__ipc.handlers;
      const clips: ClipsStub = { writes: [], nobody: false, says };
      window.__clips = clips;
      files[`${root}/game.toml`] = project;
      files[`${root}/demo.toml`] = scene;
      files[`${root}/demo.luau`] = script;

      // The sheet: the fixture's row of six frames, laid out as the four clips' rows.
      const image = new Image();
      await new Promise((loaded) => {
        image.onload = loaded;
        image.src = `data:image/png;base64,${row}`;
      });
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [72, 68];
      const pen = canvas.getContext("2d")!;
      [2, 6, 3, 2].forEach((count, at) => pen.drawImage(image, 0, 0, count * 12, 17, 0, at * 17, count * 12, 17));
      const sheet = canvas.toDataURL("image/png");
      const readImage = h.fs_read_image!;
      h.fs_read_image = (args) => (args.path === `${root}/art/hero.png` ? sheet : readImage(args));
      const entry = (path: string, name: string, kind: "file" | "dir") => ({
        name,
        path: `${path}/${name}`,
        kind,
        size: 1,
        mtimeMs: null,
        ignored: false,
        excluded: false,
        hidden: false,
      });
      const readDir = h.fs_read_dir!;
      h.fs_read_dir = (args) => {
        if (args.path === `${root}/art`) return [entry(`${root}/art`, "hero.png", "file")];
        const listed = readDir(args) as unknown[];
        return args.path === root ? [entry(root, "art", "dir"), ...listed] : listed;
      };

      // The thing's clip step by step, as its script sets it; the frame as the engine counted it.
      const clipAt = (step: number) => (step < 30 ? "idle" : step < 90 ? "run" : "land");
      const frameAt = (step: number) =>
        step < 30
          ? Math.floor(step / 15) % 2
          : step < 90
            ? Math.floor((step - 29) / 6) % 6
            : Math.min(1, Math.floor((step - 90) / 5));
      studio.events.push(
        { step: 41, name: "footstep", entity: "e3.0", other: null },
        { step: 59, name: "footstep", entity: "e3.0", other: null },
        { step: 78, name: "footstep", entity: "e3.0", other: null },
        { step: 101, name: "landed", entity: "e3.0", other: null },
      );
      const read = h.engine_read!;
      h.engine_read = (args) => {
        const asked = JSON.parse((args.params as string) || "{}") as Record<string, unknown>;
        if (args.method === "graph.uses" && asked.kind === "clip") {
          if (!clips.says) {
            throw {
              kind: "invalid",
              message: 'E0413: graph.uses: "kind" is "clip": one of part, field, thing, event, action and tuning.',
              detail: null,
              data: null,
            };
          }
          // As r188 answered each clip of this game: where the project declares it, and who plays it.
          const declared = { idle: 10, run: 11, jump: 12, land: 13 }[asked.name as string];
          const uses = [
            ...(asked.name === "run" ? [{ column: 36, file: "demo.luau", how: "set", line: 6 }] : []),
            ...(asked.name === "land" ? [{ column: 36, file: "demo.luau", how: "set", line: 10 }] : []),
            ...(declared ? [{ column: 1, file: "game.toml", how: "project", line: declared }] : []),
            ...(asked.name === "idle" ? [{ column: 18, file: "demo.toml", how: "scene", line: 8 }] : []),
          ];
          return JSON.stringify({ columns: "utf16", read: "text", uses });
        }
        if (args.method === "graph.uses" && asked.kind === "part" && asked.name === "Clip") {
          return JSON.stringify({
            columns: "utf16",
            read: "text",
            uses: [
              { column: 20, file: "demo.luau", how: "set", line: 6 },
              { column: 20, file: "demo.luau", how: "set", line: 7 },
              { column: 20, file: "demo.luau", how: "set", line: 10 },
              { column: 20, file: "demo.luau", how: "set", line: 11 },
              { column: 1, file: "demo.toml", how: "scene", line: 8 },
            ],
          });
        }
        if (args.method === "graph.uses" && asked.kind === "field" && asked.part === "Clip") {
          return JSON.stringify({
            columns: "utf16",
            read: "text",
            uses: [
              { column: 28, file: "demo.luau", how: "set", line: 6 },
              { column: 28, file: "demo.luau", how: "set", line: 10 },
              { column: 10, file: "demo.toml", how: "scene", line: 8 },
            ],
          });
        }
        if (args.method === "world.query" && Array.isArray(asked.with) && asked.with.includes("Clip")) {
          const entities = clips.nobody
            ? []
            : [
                {
                  components: { Clip: { frame: frameAt(studio.step), name: clipAt(studio.step) } },
                  id: "e3.0",
                  name: "player",
                },
              ];
          return JSON.stringify({ entities, step: studio.step, total: entities.length });
        }
        if (args.method === "world.series" && asked.component === "Clip" && asked.field === "name") {
          const [from, to] = [Number(asked.from ?? 0), Number(asked.to ?? studio.step)];
          const mine = ["e3.0", "player"].includes(String(asked.entity));
          const values = Array.from({ length: to - from + 1 }, (_, i) => ({
            step: from + i,
            value: mine ? clipAt(from + i) : null,
          }));
          return JSON.stringify({
            against: null,
            buckets: null,
            from,
            played_from: 0,
            run: null,
            step: studio.step,
            to,
            values,
          });
        }
        return read(args);
      };

      // The host's write: the clip's own line of the project file, one step of the undo stack.
      const steps: { before: string; after: string }[] = [];
      const undone: typeof steps = [];
      const path = `${root}/game.toml`;
      h.engine_clip_write = ({ name, value }) => {
        clips.writes.push({ name: name as string, value: value as string });
        const lines = files[path]!.split("\n");
        const head = lines.findIndex((line) => line.trim() === "[clips]");
        let at = lines.findIndex((line, i) => i > head && new RegExp(`^${name as string}\\s*=`).test(line));
        // What the engine refuses is not written: its sentence, as the host passes it on.
        const far = /\bat = \[(\d+),/.exec(value as string);
        if (far && Number(far[1]) > 16384) {
          const line = at < 0 ? lines.length : at + 1;
          throw {
            kind: "invalid",
            message: `game.toml: E0408 line ${line}: \`clips.${name as string}.at[0]\` is ${far[1]}, but a number of image pixels is a whole number from 0 to 16384.`,
            detail: null,
            data: null,
          };
        }
        const before = files[path]!;
        if (at >= 0) {
          const written = /^([^=]*=\s*)(\{.*\})(\s*(#.*)?)$/.exec(lines[at]!)!;
          lines[at] = `${written[1]}${value as string}${written[3]}`;
        } else {
          let last = lines.length - 1;
          while (last > head && !lines[last]!.trim()) last--;
          at = last + 1;
          lines.splice(at, 0, `${name as string} = ${value as string}`);
        }
        const after = lines.join("\n");
        if (after === before) return { step: 0, file: "game.toml", line: at + 1 };
        files[path] = after;
        steps.push({ before, after });
        undone.length = 0;
        return { step: 20 + steps.length, file: "game.toml", line: at + 1 };
      };
      const said = (kind: string | null, step: number) => ({
        kind,
        step,
        files: kind ? ["game.toml"] : [],
        undo: steps.length,
        redo: undone.length,
        live: false,
      });
      const stepsBefore = h.engine_steps!;
      h.engine_steps = (args) =>
        steps.length || undone.length ? said(steps.length ? "files" : null, 20 + steps.length) : stepsBefore(args);
      const undoBefore = h.engine_trial_undo!;
      h.engine_trial_undo = (args) => {
        const step = steps.pop();
        if (!step) return undoBefore(args);
        files[path] = step.before;
        undone.push(step);
        return said("files", 21 + steps.length);
      };
      const redoBefore = h.engine_trial_redo!;
      h.engine_trial_redo = (args) => {
        const step = undone.pop();
        if (!step) return redoBefore(args);
        files[path] = step.after;
        steps.push(step);
        return said("files", 20 + steps.length);
      };
    },
    { row, project, scene: SCENE, script: SCRIPT, says },
  );
}

/** Arranges the window for an animation's clips, as the palette's "Animation layout" does. */
export async function openAnimation(page: Page, clip?: string) {
  await page.evaluate(async (clip) => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.layout.animation", clip ? { clip } : undefined);
  }, clip);
}

/** Plays the stubbed game to a step and holds it there. */
export async function playedTo(page: Page, step: number) {
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await page.evaluate((step) => window.__studio.frame(step), step);
  await game.getByRole("button", { name: "Pause", exact: true }).click();
}
