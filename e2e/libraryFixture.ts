/**
 * A game's folder for the assets browser, over the stubbed engine (`stubStudioEngine` with
 * `scenes`): the project file naming its two scenes and a clip, a script, a sheet the scene
 * cuts cells from, a sheet whose frames are found by the gaps between them, the floor's
 * tileset, a picture nothing uses, two sounds (real WAV bytes, so the
 * browser draws their waves), and copies and deletions that change the folder. Install after
 * `stubStudioEngine` and before the project is detected.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));

/** A sound of `seconds`: a tone that dies away, 8 kHz mono 8-bit, as a WAV file in base64. */
function wav(seconds: number, pitch: number): string {
  const rate = 8000;
  const n = Math.round(rate * seconds);
  const data = Buffer.alloc(44 + n);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + n, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate, 28);
  data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34);
  data.write("data", 36);
  data.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++)
    data[44 + i] = 128 + Math.round(120 * Math.exp((-4 * i) / n) * Math.sin((2 * Math.PI * pitch * i) / rate));
  return data.toString("base64");
}

/**
 * With `cooked`, the game also has an atlas cut from the hero's sheet (`art/hero.atlas.toml`,
 * named in the project's `images`) and a model (`crate.glb`, in its `models`): what the Assets
 * tab opens. The engine's answers for them are `stubCookedAnswers`'.
 */
export async function stubGameFolder(page: Page, { cooked = false }: { cooked?: boolean } = {}) {
  await page.evaluate(
    async ({ tiles, walker, hero, slime, jump, coin, cooked }) => {
      const projectPath = "/src/platform/project.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      const root: string = useProject.getState().project.root;
      const day = (d: number, h: number, m: number) => new Date(2026, 10, d, h, m).getTime();
      // Path in the folder to [size, changed]; pictures and sounds have bytes too.
      const files: Record<string, [number, number]> = {
        "game.toml": [212, day(20, 10, 0)],
        "demo.toml": [180, day(23, 18, 12)],
        "bridge.toml": [640, day(22, 9, 30)],
        "demo.luau": [41, day(24, 9, 5)],
        "walker.png": [3120, day(23, 18, 12)],
        "art/hero.png": [512, day(23, 17, 40)],
        "art/slime.png": [412, day(23, 18, 0)],
        "art/tiles.png": [1460, day(21, 12, 0)],
        "art/glow.png": [412, day(19, 8, 40)],
        "sounds/jump.wav": [jump.length * 0.75, day(18, 11, 0)],
        "sounds/coin.wav": [coin.length * 0.75, day(18, 11, 2)],
        // The engine's exports: copies of the game the editor never shows as its files.
        "export/desktop/game/demo.luau": [41, day(24, 9, 6)],
        "export/web/game/art/hero.png": [512, day(24, 9, 6)],
        ...(cooked
          ? ({ "art/hero.atlas.toml": [86, day(24, 10, 0)], "crate.glb": [1664, day(24, 10, 4)] } as Record<
              string,
              [number, number]
            >)
          : {}),
      };
      const bytes: Record<string, string> = {
        "walker.png": `data:image/png;base64,${walker}`,
        "art/tiles.png": `data:image/png;base64,${tiles}`,
        "art/hero.png": `data:image/png;base64,${hero}`,
        "export/web/game/art/hero.png": `data:image/png;base64,${hero}`,
        "art/slime.png": `data:image/png;base64,${slime}`,
        "art/glow.png": `data:image/png;base64,${walker}`,
        "sounds/jump.wav": `data:audio/wav;base64,${jump}`,
        "sounds/coin.wav": `data:audio/wav;base64,${coin}`,
      };
      const texts: Record<string, string> = {
        "game.toml": [
          'name = "First 2D"',
          'scene = "demo.toml"',
          'scenes = ["bridge.toml"]',
          'scripts = ["demo.luau"]',
          ...(cooked ? ['images = ["art/hero.atlas.toml"]', 'models = ["crate.glb"]'] : []),
          "",
          "[clips]",
          'hop = { image = "art/slime.png", at = [0, 0], count = 4, fps = 6, loop = true }',
          "",
          "[input.keys]",
          'jump = ["Space", "Up"]',
          "",
        ].join("\n"),
        "demo.toml": [
          "# the first level",
          "[ground]",
          "Solid = {}",
          "",
          "[player]",
          "Player = { grounded = true }",
          "",
          "[walker]",
          'Sprite = { image = "walker.png" }',
          "",
          "[hero]",
          'Sprite = { image = "art/hero.png", src_w = 12, src_h = 17 }',
          // The stubbed engine's other named things, each a table of the scene, at its end.
          "",
          "[platform]",
          "Solid = {}",
          "",
          "[note_1]",
          "Note = {}",
          "",
          "[note_2]",
          "Note = {}",
          "",
          "[score]",
          'Text = { text = "Notes 0" }',
          "",
        ].join("\n"),
        "demo.luau": '-- the player\nlocal speed = 220\nsound.play("sounds/jump.wav")\n',
        "art/hero.atlas.toml":
          'sheet = "hero.png"\ngrid = [12, 17]\nnames = ["idle", "run_0", "run_1", "run_2", "run_3", "jump"]\n',
        "export/desktop/game/demo.luau": '-- the player\nlocal speed = 220\nsound.play("sounds/jump.wav")\n',
      };
      const h = window.__ipc.handlers;
      // What the export copies, as the engine counts it: every file of the folder.
      const shipped = Object.entries(files).map(([path, [size]]) => ({ path, bytes: size }));
      h.engine_costs = () => ({
        bytes: shipped.reduce((sum, f) => sum + f.bytes, 0),
        gzip: 0,
        kinds: [],
        files: shipped.map((f) => ({ ...f, kind: "other", gzip: f.bytes, hint: null, hintBytes: null })),
        largest: [],
      });
      const readText = h.fs_read_text;
      h.fs_read_text = (args) => {
        const path = (args.path as string).slice(root.length + 1);
        return texts[path] ?? readText!(args);
      };
      const readImage = h.fs_read_image;
      h.fs_read_image = (args) => {
        const path = (args.path as string).slice(root.length + 1);
        return bytes[path] && !path.endsWith(".wav") ? bytes[path] : readImage!(args);
      };
      h.engine_sound = ({ name }) => {
        const got = bytes[name as string];
        if (!got) throw { kind: "notFound", message: `${name as string} does not exist`, detail: null, data: null };
        return got;
      };
      h.fs_read_dir = ({ path }) => {
        const under = path === root ? "" : (path as string).slice(root.length + 1);
        const seen = new Map<string, "file" | "dir">();
        for (const file of Object.keys(files)) {
          if (under && !file.startsWith(`${under}/`)) continue;
          const rest = under ? file.slice(under.length + 1) : file;
          const [head, ...tail] = rest.split("/");
          seen.set(head!, tail.length ? "dir" : "file");
        }
        if (!seen.size && under)
          throw { kind: "notFound", message: `${path as string} does not exist`, detail: null, data: null };
        return [...seen].map(([name, kind]) => {
          const full = under ? `${under}/${name}` : name;
          return {
            name,
            path: `${root}/${full}`,
            kind,
            size: kind === "file" ? files[full]![0] : 0,
            mtimeMs: kind === "file" ? files[full]![1] : null,
            ignored: false,
            excluded: false,
            hidden: false,
          };
        });
      };
      // Bringing a file in copies it; taking it out deletes it.
      const copied: string[] = [];
      (window as unknown as { __studioCopied: string[] }).__studioCopied = copied;
      h.fs_copy = ({ from, to }) => {
        const path = (to as string).slice(root.length + 1);
        files[path] = [560, Date.now()];
        bytes[path] = bytes["art/slime.png"]!;
        copied.push(`${from as string} -> ${path}`);
        return null;
      };
      h.fs_delete = ({ path }) => {
        const inside = (path as string).slice(root.length + 1);
        delete files[inside];
        copied.push(`deleted ${inside}`);
        return null;
      };
    },
    {
      tiles: readFileSync(join(here, "fixtures", "studio", "tiles.png")).toString("base64"),
      walker: readFileSync(join(here, "fixtures", "studio", "frame_00001.png")).toString("base64"),
      hero: readFileSync(join(here, "fixtures", "studio", "hero.png")).toString("base64"),
      slime: readFileSync(join(here, "fixtures", "studio", "slime.png")).toString("base64"),
      jump: wav(0.18, 440),
      coin: wav(0.24, 880),
      cooked,
    },
  );
}
