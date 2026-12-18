/**
 * The landing over a stubbed desktop: five games of the person's (ballast in front, left at
 * step 384; lantern-run's files changed since), the seven finished games (eight with embers), the pinned engine r556.
 *
 * The pictures are the engine's own when HOME_PICTURES names a folder of them (`first-ID.png`
 * and `strip-ID/frame_NNNNN.png` per template, as `frost run --headless` draws them); without
 * it, each is a flat colour of its own, which is all the tests need.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { HOME_AGENT } from "./homeAgent";
import { stubDesktop } from "./fixtures";
import { stubPlayed } from "./playedFixture";
import type { FoundDisk } from "./foundFixture";

export const HOME = "/Users/dev";
export const GAMES = `${HOME}/Documents/Coldwave`;
const IDS = ["arena", "ballast", "blank", "breaker", "platformer", "pong", "shooter"];

/**
 * The person's games: folder name, the template its pictures are, when, its recorded run, the
 * moment it was left and what the editor knew of it then (its test, its changes on trial).
 * lantern-run's files changed since it was left.
 */
export const SHELF = [
  {
    name: "ballast",
    of: "ballast",
    agoMs: 18 * 60_000,
    run: 600,
    step: 384,
    scene: "room1",
    notes: {
      trial: 2,
      trialFile: "ball.luau",
      test: { passed: true, runs: 3, failed: 0, step: null, line: "", own: true },
    },
  },
  {
    name: "lantern-run",
    of: "platformer",
    agoMs: 26 * 3_600_000,
    run: 3509,
    step: 1872,
    scene: "level",
    notes: { trial: 0, trialFile: null, test: null },
    changed: { file: "lift.luau", agoMs: 23 * 3_600_000 },
  },
  {
    name: "brickyard",
    of: "breaker",
    agoMs: 4 * 86_400_000,
    run: 7236,
    step: 4344,
    scene: "level2",
    notes: {
      trial: 0,
      trialFile: null,
      test: { passed: false, runs: 4, failed: 1, step: 131, line: "ball.Transform.x is 131.5, was 131.0", own: false },
    },
  },
  {
    name: "night-yard",
    of: "shooter",
    agoMs: 10 * 86_400_000,
    run: 4098,
    step: 3120,
    scene: "yard",
    notes: { trial: 0, trialFile: null, test: { passed: true, runs: 5, failed: 0, step: null, line: "", own: false } },
  },
  {
    name: "two-up",
    of: "pong",
    agoMs: 21 * 86_400_000,
    run: 2124,
    step: 768,
    scene: "court",
    notes: { trial: 0, trialFile: null, test: { passed: true, runs: 2, failed: 0, step: null, line: "", own: false } },
  },
];

type Pictures = Record<string, { first: string; strip: { step: number; url: string }[] }>;

const png = (file: string) => `data:image/png;base64,${readFileSync(file).toString("base64")}`;

/** The engine's pictures of each template, when there is a folder of them. */
function enginePictures(): Pictures | null {
  const dir = process.env.HOME_PICTURES;
  if (!dir || !existsSync(dir)) return null;
  const out: Pictures = {};
  for (const id of IDS) {
    const strip = join(dir, `strip-${id}`);
    out[id] = {
      first: png(join(dir, `first-${id}.png`)),
      strip: existsSync(strip)
        ? readdirSync(strip)
            .filter((f) => /^frame_\d+\.png$/.test(f))
            .sort()
            .map((f) => ({ step: Number(f.slice(6, 11)), url: png(join(strip, f)) }))
        : [],
    };
  }
  return out;
}

export interface HomeOptions {
  /** No games of the person's yet: the first-run landing. */
  noGames?: boolean;
  /** No engine found. */
  noEngine?: boolean;
  /** The engine inside the app is damaged: one of its files does not match its number (no game runs). */
  damaged?: boolean;
  /**
   * The engine answers only when `answerEngine` is called, and the templates and their
   * pictures are the ones kept from the last run of the app: the first paint.
   */
  engineLate?: boolean;
  /**
   * No picture was kept by the last run (the app was closed before any was drawn): every
   * picture's place is an empty well until the engine draws it.
   */
  nothingKept?: boolean;
  /** Coldwave's own trust question is asked (of ~/Downloads/boss-rush, a game from elsewhere). */
  askTrust?: boolean;
  /** boss-rush, from elsewhere, was opened with only its files read: it stands in front, not run. */
  unrun?: boolean;
  /** The game in front has no recorded run: its test played nothing (the engine's `no_replay`). */
  noRun?: boolean;
  /** The engine also has embers, its 3D template, as r274 has it; "drawing": its picture is not drawn yet. */
  embers?: "drawn" | "drawing";
  /** No coding agent is installed. */
  noAgent?: boolean;
  /** One of your games whose folder is gone from disk (moved or deleted), by name. */
  gone?: string;
  /** Games of the person's on disk that the editor never opened, found by the start screen's look (foundFixture.ts). */
  found?: FoundDisk;
  /** Where the start screen asks for the game (the engine setting `startComposer`); left out, its default. */
  place?: "landing" | "panel" | "focused" | "sidebar" | "creative";
  /** The agent reports its model, effort and mode, as the composer's row says them. */
  agentSettings?: boolean;
}

/**
 * The settings an agent reports (ACP config options): its model, how hard it thinks, its mode.
 * The mode is in the agent's own words, as a real one reports it: the row says it in ours.
 */
const AGENT_SETTINGS = [
  ["model", "Model", "model", "opus-5-5", "Opus 5.5"],
  ["effort", "Effort", "thought_level", "medium", "Medium"],
  ["mode", "Mode", "mode", "acceptEdits", "Accept edits"],
].map(([id, name, category, value, said]) => ({
  id: id!,
  name: name!,
  description: null,
  category: category!,
  current: value!,
  values: [{ value: value!, name: said!, description: null }],
  via: "option" as const,
}));

/** A game from elsewhere, never answered for: the trust question's folder. */
export const FROM_ELSEWHERE = `${HOME}/Downloads/boss-rush`;

/** Lets the engine of `stubHome({ engineLate: true })` answer. */
export async function answerEngine(page: Page) {
  await page.evaluate(() => (window as unknown as { __answerEngine: () => void }).__answerEngine());
}

export async function stubHome(page: Page, options: HomeOptions = {}) {
  await stubDesktop(page);
  await stubPlayed(page);
  const pictures = enginePictures();
  await page.evaluate(
    async ({
      home,
      agent,
      games,
      shelf,
      ids,
      pictures,
      noGames,
      noEngine,
      damaged,
      engineLate,
      nothingKept,
      askTrust,
      elsewhere,
      unrun,
      embersDrawing,
      noAgent,
      goneGame,
      found,
      place,
    }) => {
      const projectPath = "/src/platform/project.ts";
      const trustPath = "/src/platform/projectTrust.ts";
      const { useProject } = await import(/* @vite-ignore */ projectPath);
      if (!askTrust) (await import(/* @vite-ignore */ trustPath)).provideProjectTrustPrompt(async () => true);
      const initial = useProject.getState().project;
      // A flat picture of its own for each template, when the engine's are not given.
      const flat = (seed: number, shade = 0) => {
        const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
        const pen = canvas.getContext("2d")!;
        pen.fillStyle = `hsl(${(seed * 47) % 360} 30% ${22 + shade}%)`;
        pen.fillRect(0, 0, 320, 180);
        return canvas.toDataURL("image/png");
      };
      const look = (id: string) => {
        const i = ids.indexOf(id);
        return (
          pictures?.[id] ?? {
            first: flat(i),
            strip:
              id === "pong" || id === "blank" ? [] : [60, 600, 1200].map((step, k) => ({ step, url: flat(i, k * 8) })),
          }
        );
      };
      const now = Date.now();
      // The session a game was left in, as pictures: here, its template's run up to that step.
      const session = (g: (typeof shelf)[number]) => look(g.of).strip.filter((p) => p.step <= g.step);
      // Each game's kept picture is the moment it was left: the last of those.
      for (const g of noGames || nothingKept ? [] : shelf) {
        localStorage.setItem(`coldwave.picture:${games}/${g.name}`, session(g).at(-1)?.url ?? look(g.of).first);
      }
      const h = window.__ipc.handlers;
      // Each template's recorded run, in steps, as the engine r80 has them.
      const runs: Record<string, number> = {
        arena: 3732,
        ballast: 2009,
        blank: 60,
        breaker: 7236,
        platformer: 3509,
        pong: 2124,
        shooter: 4098,
      };
      // Until answered, what needs the engine waits for it.
      let answer: () => void = () => {};
      const answered = engineLate ? new Promise<void>((resolve) => (answer = resolve)) : Promise.resolve();
      (window as unknown as { __answerEngine: () => void }).__answerEngine = () => answer();
      // What the last run of the app kept: there before the engine answers, and with no engine at all
      // for a person who has games (they were made with one).
      if (engineLate || (noEngine && !noGames)) {
        const still = (id: string) => {
          const { first, strip } = look(id);
          return (strip.find((p) => p.step >= 120) ?? strip[strip.length - 1])?.url ?? first;
        };
        localStorage.setItem(
          "coldwave.start.kept",
          JSON.stringify({
            templates: ids.map((name) => ({ name, about: null })),
            pictures: nothingKept ? {} : Object.fromEntries(ids.map((id) => [id, still(id)])),
          }),
        );
      }
      // With no engine the host has no tool to ask for its finished games, and says so.
      h.engine_templates = () => {
        if (noEngine) throw { kind: "unavailable", message: "The engine is not installed", detail: null };
        return ids.map((name) => ({ name, about: null }));
      };
      h.engine_template_look = ({ template }) => {
        if (template === "embers" && embersDrawing) return new Promise(() => {});
        const { first, strip } = look(String(template));
        return { picture: first, strip, runSteps: runs[String(template)] ?? null };
      };
      h.recent_projects = () =>
        (unrun ? [{ path: elsewhere, name: "boss-rush", openedAtMs: now - 3 * 60_000, branch: null }] : []).concat(
          noGames
            ? []
            : shelf.map((g) => ({ path: `${games}/${g.name}`, name: g.name, openedAtMs: now - g.agoMs, branch: null })),
        );
      h.engine_shelf = ({ paths }) =>
        (paths as string[]).map((path) => {
          const g = shelf.find((s) => path.endsWith(`/${s.name}`));
          if (!g) return { moment: null, runSteps: null, projects: ["game.toml"] };
          return {
            moment: { step: g.step, scene: g.scene, seconds: g.step / 60, keptAtMs: now - g.agoMs, notes: g.notes },
            runSteps: g.run,
            // two-up holds two games, as the frame's card says.
            projects: g.name === "two-up" ? ["game.toml", "game3d.toml"] : ["game.toml"],
          };
        });
      // What Continue replays: the session up to the moment it was left, or that the files
      // changed since.
      h.engine_run_strip = ({ path }) => {
        const g = shelf.find((s) => String(path).endsWith(`/${s.name}`));
        const none = { pictures: [], changed: false, changedFile: null, changedAtMs: null };
        if (!g) return none;
        if (g.changed)
          return { ...none, changed: true, changedFile: g.changed.file, changedAtMs: now - g.changed.agoMs };
        return { ...none, pictures: session(g) };
      };
      // A game with no picture kept is drawn by the engine: the moment it was left.
      h.engine_first_picture = ({ path }) => {
        const g = shelf.find((s) => String(path).endsWith(`/${s.name}`));
        return nothingKept && g ? (session(g).at(-1)?.url ?? look(g.of).first) : null;
      };
      // A finished game playing on the stage: the engine serves a copy, and its pictures come
      // through the play channel (here, its run two seconds in).
      let played = "";
      h.engine_play_template = ({ template }) => {
        played = String(template);
        return {
          info: {
            project: "game.toml",
            step: 0,
            checksum: "0",
            scripts: ["main.luau"],
            actions: ["move_x", "move_y", "shoot"],
            players: 1,
            // The scenes each finished game's project lists, as engine r185 says them.
            scenes: (
              {
                platformer: ["level.toml"],
                ballast: ["room1.toml", "room2.toml", "room3.toml"],
                breaker: ["level1.toml", "level2.toml", "level3.toml"],
                arena: ["arena.toml"],
                pong: ["court.toml"],
                blank: ["scene.toml"],
              } as Record<string, string[]>
            )[played] ?? ["title.toml", "yard.toml", "dusk.toml"],
            scene: null,
          },
          pictures: 18,
          madeMs: 310,
          runSteps: runs[played] ?? null,
          game: `/engine-play/main/${played}/game.toml`,
        };
      };
      h.engine_keys = () => ({
        keys: [
          { action: "move_x", player: 0, key: null, negative: "A", positive: "D" },
          { action: "move_y", player: 0, key: null, negative: "S", positive: "W" },
          { action: "shoot", player: 0, key: "MouseLeft", negative: null, positive: null },
        ],
        names: ["W", "A", "S", "D"]
          .map((name) => ({ name, code: `Key${name}` }))
          .concat([{ name: "MouseLeft", code: "MouseLeft" }]),
        pointer: { player: 0, x: "aim_x", y: "aim_y" },
      });
      h.engine_show = h.engine_picture_taken = () => null;
      h.engine_play = ({ onEvent }) => {
        const { first, strip } = look(played);
        const url = (strip.find((p) => p.step >= 120) ?? strip[strip.length - 1])?.url ?? first;
        window.__ipc.send(onEvent, {
          kind: "frame",
          step: 132,
          width: 640,
          height: 360,
          png: url.split(",")[1],
          ms: 1,
          sentAt: Date.now(),
          view: null,
        });
        return null;
      };
      h.engine_set_input = () => null;
      // What Make it does after the copy, against the copy playing: check and test, timed.
      const madeCheck = () => ({
        errors: 0,
        test: {
          passed: true,
          runs: 1,
          failed: 0,
          run: "game.toml",
          own: true,
          line: "4098 steps",
          said: "ok",
          step: null,
          problem: null,
        },
        ms: 640,
      });
      h.engine_play_template_test = madeCheck;
      h.engine_check_made = madeCheck;
      h.engine_stop = () => true;
      h["plugin:path|resolve_directory"] = () => home;
      // The person's games are trusted (the editor made them); the folder from elsewhere is not decided.
      const trustAnswers = new Map<string, boolean>(unrun ? [[elsewhere, false]] : []);
      h.project_trust_status = ({ path }) => ({
        root: path,
        trusted: path === elsewhere ? (trustAnswers.get(path) ?? false) : true,
        decided: path === elsewhere ? trustAnswers.has(path) : true,
      });
      h.project_trust_set = ({ path, trusted }) => {
        trustAnswers.set(String(path), Boolean(trusted));
        return null;
      };
      h.project_current = () => null;
      h.fs_read_text = (args) => {
        if (args.path === `${elsewhere}/game.toml`)
          return 'name = "Boss Rush"\nscene = "arena.toml"\nscripts = ["main.luau"]\nlibraries = ["boss.luau", "waves.luau", "hud.luau", "sound.luau", "arena.luau"]\nscenes = ["arena.toml", "boss.toml", "end.toml"]\n';
        throw { kind: "notFound", message: `${String(args.path)} does not exist`, detail: null };
      };
      // The engine door's list of a folder's project files: the folder from elsewhere holds
      // game.toml, naming three scenes.
      h.engine_project_files = (args) =>
        args.path === elsewhere
          ? { files: [{ file: "game.toml", space: "2d", scenes: 3 }], open: "game.toml" }
          : { files: [], open: null };
      h.fs_read_dir = (args) => {
        if (args.path === elsewhere)
          return ["main.luau", "boss.luau", "waves.luau", "hud.luau", "sound.luau", "arena.luau", "game.toml"].map(
            (name) => ({ name, kind: "file", path: `${elsewhere}/${name}`, size: 0, mtimeMs: null, ignored: false }),
          );
        if (args.path === games) return shelf.map((g) => ({ name: g.name, kind: "dir" }));
        // Each of your games' folders is on disk, but the one gone from it.
        const mine = shelf.find((g) => args.path === `${games}/${g.name}`);
        if (mine && mine.name !== goneGame)
          return [{ name: "game.toml", kind: "file", path: `${games}/${mine.name}/game.toml`, size: 0, mtimeMs: null }];
        throw { kind: "notFound", message: `${String(args.path)} does not exist`, detail: null };
      };
      h.engine_status = () => ({
        project: null,
        frost: noEngine ? null : "/opt/engine/frost",
        frostProblem: damaged
          ? "The engine inside the app is damaged: players/web/gpu/coldwave.wasm does not match its number, so no game can run"
          : noEngine
            ? "The engine is not installed"
            : null,
        frostFrom: null,
        // The pinned engine the gate tests against (docs/fork/verify.md).
        frostVersion: noEngine ? null : "0.5.0 r556 (commit 72e3d52d8764, source c6147a1ccfceb6c5)",
        running: false,
        playing: false,
        damaged: damaged
          ? {
              file: "players/web/gpu/coldwave.wasm",
              expected: "7a41f0c2d1e5a3b4c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d",
              found: "3c0e9d17aa00bb11cc22dd33ee44ff5566778899aabbccddeeff001122334455",
              version: "frost 0.0.1 r289 (commit 81e5253ccd10, source 386173fd22c5102c)",
            }
          : null,
      });
      h.agent_providers = () => (noAgent ? [] : [agent]);
      h.engine_create_project = (args) => ({ folder: args.dir, scene: "room1.toml", script: "main.luau" });
      h.open_project = (args) => ({
        ...initial,
        root: args.path,
        name: String(args.path).split("/").pop(),
        trusted: true,
      });
      for (const name of [
        "engine_templates",
        "engine_template_look",
        "engine_run_strip",
        "engine_status",
        "engine_first_picture",
      ]) {
        const handler = h[name]!;
        h[name] = async (args) => {
          await answered;
          return handler(args);
        };
      }
      // The person's disk, where the start screen looks for games: answered from it first.
      if (found) {
        const entry = (path: string, name: string) => {
          const at = `${path}/${name.replace(/\/$/, "")}`;
          const dir = name.endsWith("/");
          return {
            name: name.replace(/\/$/, ""),
            path: at,
            kind: dir ? "dir" : "file",
            size: 0,
            ignored: false,
            mtimeMs: dir ? null : (found.texts[at]?.mtimeMs ?? null),
          };
        };
        const isProject = (at: string) => /^\s*scene\s*=\s*"/m.test(found.texts[at]?.text ?? "");
        const projects = (path: string) =>
          (found.dirs[path] ?? [])
            .filter((n) => isProject(`${path}/${n}`))
            .map((file) => ({ file, space: "2d", scenes: 1 }));
        const [readDir, projectFiles, readText] = [h.fs_read_dir!, h.engine_project_files!, h.fs_read_text!];
        h.fs_read_dir = (args) => {
          const names = found.dirs[String(args.path)];
          return names ? names.map((n) => entry(String(args.path), n)) : readDir(args);
        };
        h.engine_project_files = (args) => {
          const path = String(args.path);
          if (!(path in found.dirs)) return projectFiles(args);
          const files = projects(path);
          const below = files.length
            ? []
            : (found.dirs[path] ?? [])
                .filter((n) => n.endsWith("/") && projects(`${path}/${n.slice(0, -1)}`).length)
                .map((n) => ({ name: n.slice(0, -1), path: `${path}/${n.slice(0, -1)}` }));
          return { files, open: files[0]?.file ?? null, below };
        };
        h.fs_read_text = (args) => found.texts[String(args.path)]?.text ?? readText(args);
        h.fs_resolve_reference = ({ from, value }) => `${String(from).replace(/\/[^/]*$/, "")}/${String(value)}`;
        h.fs_read_image = ({ path }) => {
          const named = found.images[String(path)];
          if (!named) throw { kind: "notFound", message: `${String(path)} does not exist`, detail: null };
          return look(named).first;
        };
        for (const [path, of] of Object.entries(found.kept))
          localStorage.setItem(`coldwave.picture:${path}`, look(of).first);
      }
      if (place) {
        const settings = useProject.getState().settings ?? {};
        const plugins = { ...settings.plugins, "coldwave-engine": { startComposer: place } };
        useProject.setState({ settings: { ...settings, plugins } });
      }
      useProject.setState({ project: null, lightEdit: false });
    },
    {
      agent: {
        ...HOME_AGENT,
        name: "Claude Code",
        // The model and the mode are the agent's; how hard it thinks, the model's (ACP `thought_level`).
        config: options.agentSettings ? AGENT_SETTINGS.filter((o) => o.category !== "thought_level") : [],
        ...(options.agentSettings
          ? { thoughtLevels: { "opus-5-5": AGENT_SETTINGS.filter((o) => o.category === "thought_level") } }
          : {}),
      },
      home: HOME,
      games: GAMES,
      shelf: options.noRun
        ? SHELF.map((game, at) => {
            const test = { passed: true, runs: 1, failed: 0, noReplay: 1, step: null, line: "", own: false };
            return at === 0 ? { ...game, notes: { trial: 0, trialFile: null, test } } : game;
          })
        : SHELF,
      ids: options.embers ? [...IDS, "embers"] : IDS,
      pictures,
      noGames: options.noGames ?? false,
      noEngine: (options.noEngine ?? false) || (options.damaged ?? false),
      damaged: options.damaged ?? false,
      engineLate: options.engineLate ?? false,
      nothingKept: options.nothingKept ?? false,
      askTrust: options.askTrust ?? false,
      unrun: options.unrun ?? false,
      elsewhere: FROM_ELSEWHERE,
      embersDrawing: options.embers === "drawing",
      noAgent: options.noAgent ?? false,
      goneGame: options.gone ?? null,
      found: options.found ?? null,
      place: options.place ?? null,
    },
  );
}

/** Puts the page in a theme, as a person's setting does. */
export async function theme(page: Page, theme: "dark" | "light") {
  await page.evaluate(async (theme) => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
  }, theme);
}
