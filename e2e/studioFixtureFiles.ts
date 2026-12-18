/**
 * The stubbed engine's steps, files and saves, beside `stubStudioEngine` and installed by it:
 * the change on trial (kept, put back, compared), the undo stack one step deep, a scene or
 * script added by the engine (from its stub, as a copy of a scene, or empty) and taken back by
 * undo, and the game's saves. They share the stub's state through `window.__studioGame`.
 */
import type { Page } from "@playwright/test";
import { stubTuningDoor } from "./studioFixtureDoor";
import { stubPinnedAnswers, type StudioLayer } from "./studioFixturePin";
import { stubWorldQuery } from "./studioFixtureQuery";
import type { StudioStub } from "./studioFixture";

/** What `stubStudioEngine` shares with these stubs. */
export interface StudioGame {
  studio: StudioStub;
  root: string;
  script: string;
  /** The scenes and scripts added to the game here, which a game loaded again lists. */
  added: { scenes: string[]; scripts: string[] };
  files: Record<string, string>;
  picture: (step: number) => Record<string, unknown>;
  /** The numbers of the game's `[tuning]`, as `game.info` lists them: none until a spec gives some. */
  tuning?: {
    name: string;
    value: number;
    default: number;
    min: number | null;
    max: number | null;
    step: number | null;
  }[];
  /**
   * What each script keeps at a step, as `script.state` answers (keys in the engine's order, by
   * name); left out, the one script keeps a score. Null: an engine that has no such command.
   */
  stateAt?: ((step: number) => Record<string, unknown>) | null;
  /** Each time a number was set while the game ran, as `input.history` lists them. */
  tuningSets?: { name: string; step: number; value: number }[];
  /**
   * The game's interface as `ui.tree` answers it (the step is the game's): none until a spec
   * gives one, as a game with no interface answers. Null: an engine that has no such command.
   */
  ui?: {
    focus: string | null;
    modal: string | null;
    nodes: {
      entity: string;
      name: string | null;
      parent: string | null;
      kind: string;
      x: number;
      y: number;
      w: number;
      h: number;
      shown: boolean;
      off: boolean;
      locked: boolean;
      text: string | null;
      value: number | string | boolean | null;
    }[];
  } | null;
  /** The game's `[layers]`, lowest number first: none until a spec names some (`nameLayers`). */
  layers?: StudioLayer[];
  /** True: the stub answers as an engine before the pin does (`olderEngine`, studioFixturePin.ts). */
  older?: boolean;
  /** Where each tuning number is named, as `graph.uses` answers for it. */
  tuningUses?: Record<string, { column: number; file: string; how: string; line: number }[]>;
  /** The game back in the scene it starts in, its things as they were. */
  startScene: () => void;
  /**
   * Gives a thing its parts as `world.get` answers them, declaring the parts the stub's schemas
   * lack as `world.components` lists them (each field its name, type and default).
   */
  addParts: (
    entity: string,
    parts: Record<string, Record<string, number | boolean | string>>,
    declared: { name: string; fields: [string, string, number | boolean | string][] }[],
  ) => void;
}

export async function stubGameFiles(page: Page) {
  await page.evaluate(() => {
    const { studio, root, script, added, files, picture, startScene } = (
      window as unknown as { __studioGame: StudioGame }
    ).__studioGame;
    const h = window.__ipc.handlers;
    // The kept game: the same moment, drawn as the game stood forty steps earlier.
    const before = () => ({ ...picture(Math.max(1, studio.step - 40)), step: studio.step });
    h.engine_trial_changes = () => studio.trial.map((path) => ({ path, kind: "changed" }));
    h.engine_trial_begin = () => {
      studio.playing = false;
      studio.comparing = true;
      return { before: before(), after: picture(studio.step) };
    };
    h.engine_trial_follow = () => before();
    h.engine_trial_end = () => {
      const was = studio.comparing;
      studio.comparing = false;
      return was;
    };
    h.engine_trial_keep = ({ paths }) => {
      if (paths) {
        const mine = (paths as string[]).map((path) => path.replace(`${root}/`, ""));
        studio.trial = studio.trial.filter((path) => !mine.includes(path));
        return null;
      }
      studio.trial = [];
      studio.comparing = false;
      studio.trialEnded = "kept";
      // A new step: what could be redone is gone.
      redoable = 0;
      return null;
    };
    let rejected: string[] = [];
    // One step deep is enough here; the stack itself is tested in the engine crate.
    let undoable = 0;
    let redoable = 0;
    const said = (undo: number, redo: number) => ({
      kind: undo || redo ? "putBack" : null,
      step: undo || redo ? 1 : 0,
      files: undo || redo ? rejected : [],
      undo,
      redo,
    });
    // With a step to undo, the host says which: here always the Not this one.
    h.engine_steps = () => ({ ...said(undoable, 0), redo: redoable });
    // Every step, the one Undo reaches and the one Redo reaches, as the host lists them.
    h.engine_steps_list = () =>
      undoable || redoable
        ? [{ step: 1, kind: "putBack", files: rejected, what: null, undone: redoable === 1, fromTop: 0 }]
        : [];
    h.engine_trial_redo = () => {
      if (!redoable) return { kind: null, step: 0, files: [], undo: undoable, redo: 0 };
      studio.trial = [];
      studio.trialEnded = "putBack";
      [undoable, redoable] = [1, 0];
      return said(1, 0);
    };
    h.engine_trial_undo = () => {
      studio.trial = rejected;
      studio.trialEnded = null;
      [undoable, redoable] = [0, 1];
      return said(0, 1);
    };
    h.engine_trial_discard = () => {
      const back = studio.trial;
      rejected = back;
      studio.trial = [];
      studio.comparing = false;
      studio.trialEnded = "putBack";
      [undoable, redoable] = [1, 0];
      return back;
    };
    // The game's saves, as the engine kept a saving game's under `frost serve`: for this
    // session only (no place), two slots of a launch count, a best and a setting.
    const saves: Record<string, unknown> = {
      profile: { best: 12, launches: 3 },
      settings: { keys: ["Space", "M"], loud: false },
    };
    const savesNow = () => JSON.stringify({ step: studio.step, place: null, slots: saves });
    h.engine_save_set = ({ slot, data }) => {
      if (!/^[a-z0-9_-]{1,32}$/.test(slot as string)) {
        throw { kind: "invalid", message: `E0450: the save was not kept: "${slot}" cannot be a slot's name.` };
      }
      if (data === null || data === undefined) delete saves[slot as string];
      else saves[slot as string] = JSON.parse(data as string);
      return savesNow();
    };
    const readBefore = h.engine_read!;
    const shared = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    // The loaded game, as the pinned engine's `game.info` answers: the fields of `engine_info`
    // and beside them the window and the tuning numbers.
    const gameInfo = () => {
      const said = h.engine_info!({}) as Record<string, unknown>;
      return JSON.stringify({
        actions: said.actions,
        background: 1382172,
        checksum: "e1aa154fa801bcbf",
        filter: "nearest",
        height: 540,
        players: said.players,
        project: said.project,
        scene: said.scene ?? "demo.toml",
        scenes: said.scenes ?? ["demo.toml"],
        scripts: said.scripts,
        seed: 0,
        step: studio.step,
        stopped: null,
        title: null,
        tuning: shared.tuning ?? [],
        ...(said.layers ? { layers: said.layers } : null),
        warnings: [],
        whole: true,
        width: 960,
      });
    };
    h.engine_read = (args) => {
      if (args.method === "save.list") return savesNow();
      if (args.method === "game.info") return gameInfo();
      if (args.method === "script.state") {
        if (shared.stateAt === null) {
          throw { kind: "unavailable", message: 'E0412: there is no command or method named "script.state".' };
        }
        const states = shared.stateAt ? shared.stateAt(studio.step) : { [script]: { score: 0 } };
        return JSON.stringify({ kinds: {}, states, step: studio.step });
      }
      const asked = JSON.parse((args.params as string) || "{}") as { kind?: string; name?: string };
      if (args.method === "graph.uses" && asked.kind === "tuning") {
        return JSON.stringify({ columns: "utf16", read: "text", uses: shared.tuningUses?.[asked.name ?? ""] ?? [] });
      }
      return readBefore(args);
    };
    // A new scene or script: its file beside the game's, its name in the list, as the engine
    // writes them. From its stub, or as the pinned engine's `project.add` also starts one: a
    // scene as a copy of one of the game's, byte for byte (`from`), a script with nothing in it
    // (`empty`); each add a change it numbers, which its own undo takes back.
    let change = 0;
    h.engine_add = ({ adding, name, from, empty }) => {
      // An engine before those starts: the door refuses them in words, and nothing is written.
      if (shared.older && (from || empty === true)) {
        const message = from
          ? "This engine starts a new scene empty: it cannot make one as a copy of another."
          : "This engine starts a new script with step and on_scene: it cannot make an empty one.";
        throw { kind: "unavailable", message, detail: null, data: null };
      }
      const stem = (name as string).trim().replace(/\.(toml|luau)$/, "");
      if (!/^[a-z0-9_]{1,64}$/.test(stem)) {
        throw { kind: "invalid", message: "A name is lowercase letters, digits and _", detail: null, data: null };
      }
      const file = `${stem}.${adding === "scene" ? "toml" : "luau"}`;
      const path = `${root}/${file}`;
      if (files[path] !== undefined || file === script) {
        throw { kind: "invalid", message: `The game has ${file} already`, detail: null, data: null };
      }
      if (adding === "scene") {
        added.scenes.push(file);
        const stub = `# The scene ${stem}: each table is a thing, by name, with its parts.\n`;
        files[path] = from ? files[`${root}/${from as string}`]! : stub;
      } else {
        added.scripts.push(file);
        const stub = `-- ${stem}: the engine runs \`step\` sixty times a second.\n\nfunction step(dt)\nend\n`;
        files[path] = empty === true ? "" : stub;
      }
      addedSteps.push({ adding: adding as string, file, text: files[path]! });
      undoneAdds.length = 0;
      return shared.older ? { file, path } : { file, path, change: ++change };
    };
    // A scene or script added is one step: undo has the engine take it back, redo add it again.
    const addedSteps: { adding: string; file: string; text: string }[] = [];
    const undoneAdds: typeof addedSteps = [];
    const listOf = (adding: string) => (adding === "scene" ? added.scenes : added.scripts);
    const stepsBefore = h.engine_steps!;
    h.engine_steps = (args) => {
      const last = addedSteps.at(-1);
      if (!last) return stepsBefore(args);
      return {
        kind: `file:${last.adding}`,
        step: 10 + addedSteps.length,
        files: [last.file],
        undo: addedSteps.length,
        redo: undoneAdds.length,
      };
    };
    const undoBefore = h.engine_trial_undo!;
    h.engine_trial_undo = (args) => {
      const step = addedSteps.pop();
      if (!step) return undoBefore(args);
      const list = listOf(step.adding);
      list.splice(list.indexOf(step.file), 1);
      delete files[`${root}/${step.file}`];
      // A scene taken back is no longer the one worked in: the game is in the one it starts in.
      if (step.adding === "scene" && studio.scene === step.file) {
        studio.scene = "demo.toml";
        startScene();
      }
      undoneAdds.push(step);
      return {
        kind: `file:${step.adding}`,
        step: 11 + addedSteps.length,
        files: [step.file],
        undo: addedSteps.length,
        redo: undoneAdds.length,
      };
    };
    const redoBefore = h.engine_trial_redo!;
    h.engine_trial_redo = (args) => {
      const step = undoneAdds.pop();
      if (!step) return redoBefore(args);
      listOf(step.adding).push(step.file);
      files[`${root}/${step.file}`] = step.text;
      addedSteps.push(step);
      return {
        kind: `file:${step.adding}`,
        step: 10 + addedSteps.length,
        files: [step.file],
        undo: addedSteps.length,
        redo: undoneAdds.length,
      };
    };
  });
  await stubPinnedAnswers(page);
  await stubTuningDoor(page);
  await stubWorldQuery(page);
}
