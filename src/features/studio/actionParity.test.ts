/**
 * One way to do each thing. A control of the Studio or the start screen runs an action
 * with a stable id; it never calls the model itself. So whatever a click does, a shortcut,
 * the command search and an agent can do the same way, and it cannot drift.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { startActions } from "../start/actions";
import { studioActions } from "./actions";

const actions = [...studioActions(() => {}), ...startActions()];
const byId = new Map(actions.map((a) => [a.id, a]));

/** What each control does. `arg`: the action takes one, so the command search cannot run it bare. */
const CONTROLS: { control: string; id: string; arg?: true }[] = [
  { control: "Play / Pause button", id: "studio.game.playPause" },
  { control: "Step button", id: "studio.game.step" },
  { control: "Start the game button", id: "studio.game.start" },
  { control: "Step back", id: "studio.game.stepBack" },
  { control: "the speed button", id: "studio.game.speed" },
  { control: "the time rail", id: "studio.game.seek", arg: true },
  { control: "where the picked thing is written, and a double click on it", id: "studio.thing.openSource" },
  { control: "the Game tab", id: "studio.layout.studio" },
  { control: "the Code tab", id: "studio.layout.code" },
  { control: "a group of the list", id: "studio.things.expand", arg: true },
  { control: "Open line N on a stop", id: "studio.stop.open" },
  { control: "Fix it for me", id: "studio.stop.askAgent" },
  { control: "Try again", id: "studio.stop.retry" },
  { control: "the problems count under the game", id: "studio.showProblems" },
  { control: "the Tests tab in the dock line", id: "studio.tests.show" },
  { control: "the close button of the dock's Tests panel", id: "studio.dock.close" },
  {
    control: "the transport's \"The run differs from step N\", and Go there on the test's card",
    id: "studio.test.goToStep",
  },
  { control: "the script line on the test's card", id: "studio.test.openLine" },
  { control: "Accept on the test's card", id: "studio.test.accept" },
  { control: "Look, on the card of an Accept that kept its pictures", id: "studio.test.lookAtPictures" },
  { control: "Take the pictures, on that card", id: "studio.test.takePictures" },
  { control: "Record this run, Stop recording, Record again", id: "studio.run.record" },
  { control: "Save the test", id: "studio.run.saveTest" },
  { control: "Throw away", id: "studio.run.drop" },
  { control: "the + beside a test's shots", id: "studio.run.addShot" },
  { control: "a bar of the Step cost row", id: "studio.profiler.showStep", arg: true },
  { control: "a script in the Profiler", id: "studio.profiler.openScript", arg: true },
  { control: "a function or a call in the Profiler, at its line", id: "studio.profiler.openLine", arg: true },
  { control: "the Profiler's close button", id: "studio.profiler.close" },
  { control: "the engine's numbers at the foot of the window", id: "studio.profiler.frames" },
  { control: "Flame in the Profiler's head", id: "studio.profiler.flame" },
  { control: "Against the steps before, in the flame graph's head", id: "studio.profiler.flameCompare" },
  { control: "a node of the flame graph, or one of its lines", id: "studio.profiler.openLine", arg: true },
  { control: "The editor's own speed, in where a picture's time goes", id: "studio.self.show" },
  { control: "Count again, in the editor's own speed", id: "studio.self.restart" },
  { control: "Copy report, in the editor's own speed", id: "studio.self.copy" },
  {
    control: "Ask the agent, beside a spike, a worst step, a node of the flame graph or a lever",
    id: "studio.profiler.askAgent",
    arg: true,
  },
  { control: "Make a copy, under a lever's Try it in a copy", id: "studio.profiler.makeCopy", arg: true },
  { control: "Hold a copy to the game, under a lever", id: "studio.profiler.tryCopy", arg: true },
  { control: "Watch on the Why? card", id: "studio.watch.value" },
  { control: "the stop card's Watch a value field", id: "studio.pause.watch", arg: true },
  { control: "a watch emptied, or Delete on its row", id: "studio.pause.unwatch" },
  { control: "Why? on a watch of one field", id: "studio.pause.why", arg: true },
  { control: "the × on the watched value's row", id: "studio.watch.stop" },
  { control: "the close button of the problems", id: "studio.problems.close" },
  { control: "a problem's place, which opens its line", id: "studio.problems.open", arg: true },
  { control: "the Saves tab under the game", id: "studio.saves.show" },
  { control: "the close button of the saves", id: "studio.saves.close" },
  { control: "a value of a save", id: "studio.saves.set", arg: true },
  { control: "Clear, by a save's name", id: "studio.saves.clear", arg: true },
  { control: "Undo, on an emptied save", id: "studio.saves.undoClear", arg: true },
  { control: "one of the worst steps in the Profiler", id: "studio.game.seek", arg: true },
  { control: "a mark of the Events row", id: "studio.game.seek", arg: true },
  { control: "Try again when the engine is not ready", id: "studio.game.detect" },
  { control: "Choose the engine…, there and on the start screen", id: "studio.engine.choose" },
  { control: "a row of the Scene", id: "studio.selectEntity", arg: true },
  { control: "a click on the picture", id: "studio.pickAt", arg: true },
  { control: "an edit in the Inspector", id: "studio.setField", arg: true },
  { control: "Remove, by a part's name in the Inspector", id: "studio.part.remove", arg: true },
  { control: "a finished game on the right, a game's card, the arrows", id: "start.front", arg: true },
  { control: "the send of Say the game you want", id: "start.makeFromPrompt", arg: true },
  { control: "Continue, a game's card, the stage", id: "start.openRecent", arg: true },
  { control: "the name field", id: "start.nameGame", arg: true },
  { control: "Make it and play, Create", id: "start.createNamed" },
  { control: "Choose folder…", id: "start.chooseFolder" },
  { control: "Cancel", id: "start.cancelNaming" },
  { control: "a row of the target menu: Desktop, Web", id: "studio.target", arg: true },
  { control: "Play in a window", id: "studio.play.window" },
  { control: "Close the game's window", id: "studio.play.windowClose" },
  { control: "Play in the browser", id: "studio.play.browser" },
  { control: "Stop serving the game to the browser", id: "studio.play.browserStop" },
  { control: "This computer and The web under Export, Export again", id: "studio.export" },
  { control: "Export to another folder…", id: "studio.export.elsewhere" },
  { control: "the boxes under Choices", id: "studio.export.choice", arg: true },
  { control: "Check again, at the head of Before it leaves", id: "studio.export.check" },
  { control: "Export anyway, Export with those players", id: "studio.export.anyway" },
  { control: "Stop, while it exports", id: "studio.export.stop" },
  { control: "Back to the game, Show the last export, Go there", id: "studio.export.view" },
  { control: "Show the folder, and the folder's name", id: "studio.export.folder" },
  { control: "Play it, after an export", id: "studio.export.play" },
  { control: "a project file of the folder, in the game's menu", id: "studio.game.projectFile", arg: true },
  { control: "the step to the change after, in Code's tab strip", id: "studio.trial.placeAfter" },
  { control: "the step to the change before, in Code's tab strip", id: "studio.trial.placeBefore" },
  { control: "Rename… in a file's menu, and F2 on its row", id: "studio.file.rename" },
  { control: "Where it is named, in a file's menu", id: "studio.file.named" },
  { control: "Remove from the game, in a file's menu", id: "studio.file.remove" },
  { control: "Rename on the file's card", id: "studio.file.renameTo", arg: true },
  { control: "Remove on the file's card", id: "studio.file.removeNow", arg: true },
  { control: "a place that names a file, on its card", id: "studio.file.goToName", arg: true },
  { control: "Close its window, while the exported program plays", id: "studio.export.playStop" },
  { control: "Write an id, when saves need one; Open the project file, under …", id: "studio.export.projectFile" },
  { control: "Why? on a tuning number of the game's card", id: "studio.tuning.why", arg: true },
  { control: "Close, on a tuning number's Why? card", id: "studio.tuning.whyClose" },
  { control: "a tuning number dragged, moved by an arrow key or typed over", id: "studio.tuning.set", arg: true },
  { control: "Write it, on the line under the tuning numbers", id: "studio.tuning.write" },
  {
    control: "the frame a thing's clip shows, before the clip's choice, and a clip's row of the game's card",
    id: "studio.layout.animation",
    arg: true,
  },
  {
    control: "the focus mark at the end of a node's row in the Things tree, and Give it the focus in its Inspector",
    id: "studio.ui.focus",
    arg: true,
  },
  { control: "The interface, a switch of the picture's eye", id: "studio.view.interface" },
  { control: "a frame's tile of an atlas opened in Assets", id: "studio.atlas.frame", arg: true },
  { control: "the head of a table of the game's card", id: "studio.game.table", arg: true },
  { control: "the find field in the start screen's bar", id: "start.find" },
  { control: "the State tab of the dock line", id: "studio.state.show" },
  { control: "the State tab pressed again, and the panel's close button", id: "studio.state.close" },
  { control: "a table's line in the State panel", id: "studio.state.table", arg: true },
  { control: "a device of the device menu, and Play again in the phone's view", id: "studio.phone.play", arg: true },
  { control: "Fetch it and play, when the engine asks for Android's GameActivity", id: "studio.phone.fetch" },
  { control: "Stop, on the phone's bar", id: "studio.phone.stop" },
  { control: "Play, on the phone's bar after a play", id: "studio.phone.play", arg: true },
  { control: "Rotate, on the phone's bar", id: "studio.phone.rotate" },
  { control: "Home, on the phone's bar", id: "studio.phone.home" },
  { control: "Back, on the phone's bar", id: "studio.phone.back" },
  { control: "Screenshot, on the phone's bar", id: "studio.phone.screenshot" },
  { control: "the device of the phone's bar, and Look for phones again in its menu", id: "studio.phone.find" },
  { control: "the grip of the phone's bar, dragged or with an arrow key", id: "studio.phone.bar", arg: true },
  { control: "Back to the game, in the phone's view", id: "studio.phone.view" },
  { control: "Look for phones again, in the phone's view", id: "studio.phone.find" },
  { control: "Let agents play, on the phone's bar", id: "studio.phone.agents", arg: true },
  { control: "Open in the Simulator app, in the phone's view", id: "studio.phone.simulator" },
  { control: "the Fusion tab of the dock line, and Compiled code over a marked class", id: "studio.fusion.show" },
  {
    control: "a method in Fusion's panel, a line of its C#, a caller of a folded one",
    id: "studio.fusion.pick",
    arg: true,
  },
  { control: "WebAssembly, in Fusion's panel", id: "studio.fusion.wasm" },
  { control: "Machine code, in Fusion's panel", id: "studio.fusion.machine" },
];

/** Actions of the workbench the screens also run. */
const UPSTREAM = [
  "file.openProject",
  "file.openRecent",
  "agents.addAgent",
  "file.settings",
  "navigate.searchEverywhere",
  "agents.sessions",
  // The repository's menu in the bar opens the editor's own dialogs.
  "vcs.update",
  "vcs.commit",
  "vcs.push",
  "vcs.newBranch",
  // A game's project file that cannot be read opens as a file, to mend (start/GamesBelow.tsx).
  "file.openPaths",
];

/**
 * What a component may take from its feature's model: reads, and the wiring of the
 * devices themselves (the keyboard given to the game, whether the Display can be seen),
 * which are not things a person asks for.
 */
const NOT_COMMANDS: Record<string, string[]> = {
  "./store": ["useStudio", "keyChanged", "setKeyboard", "setShown"],
  "./layout": ["useStudioLayout", "StudioLayout"],
  "./surface": ["useSurface"],
  "./sound": ["useHearing"],
  "./model": [
    "useStart",
    "loadStart",
    "refreshEngine",
    "baseTemplate",
    "namingPath",
    "openedLabel",
    "tildify",
    "TEMPLATE_INFO",
    "EMPTY_TEMPLATE",
    // Reads of the landing: who stands in front, the shelf, the order of the finished games.
    "frontOf",
    "templateStill",
    "shelved",
    "offered",
    // Pure parts of the Studio's model.
    "boxOnPicture",
    "colorToHex",
    "displayToGame",
    "ENTITY_ROLE",
    "fieldKind",
    "fieldText",
    "shownText",
    "hexToColor",
    "parseField",
    "projectFolder",
    "projectPath",
    "relativeTo",
    "sameValue",
    "scrubValue",
    "timelineEnd",
    "OWN_KEYS",
    "controlOf",
    "FieldKind",
    "Reach",
    "INSPECTOR_WINDOW",
    "SCENE_WINDOW",
  ],
};

const components = ["src/features/studio", "src/features/start"].flatMap((folder) =>
  readdirSync(folder)
    .filter((name) => name.endsWith(".tsx") && !name.includes(".test."))
    .map((name) => `${folder}/${name}`),
);

describe("action parity", () => {
  it("has an action for every control, listed in the command search unless it needs an argument", () => {
    for (const { control, id, arg } of CONTROLS) {
      const action = byId.get(id);
      expect(action, `${control} runs ${id}`).toBeDefined();
      if (arg) expect(action!.description, `${id} says what its argument is`).toMatch(/Argument:/);
      else expect(action!.hidden ?? false, `${id} is in the command search`).toBe(false);
    }
  });

  it("reads an argument the way the registry hands it over", () => {
    // `run` gets one object; an action written as `run: (step) => …` would never see its argument.
    for (const file of [
      "src/features/studio/actions.ts",
      "src/features/studio/fileActions.ts",
      "src/features/start/actions.ts",
    ]) {
      const heads = [...readFileSync(file, "utf8").matchAll(/\brun:\s*(?:async\s*)?\(([^)]*)\)\s*=>/g)].map((m) =>
        m[1]!.trim(),
      );
      expect(heads.length).toBeGreaterThan(3);
      expect(heads.filter((head) => head !== "" && !/^\{\s*arg\s*\}$/.test(head))).toEqual([]);
    }
  });

  it("gives every action one id and a title", () => {
    expect(byId.size).toBe(actions.length);
    for (const action of actions) expect(action.title.trim(), action.id).not.toBe("");
  });

  // A person reads these in the keys list: sentence case, as everything else they read.
  // Capitals after the first word only for a layout's own name or a key.
  it("titles every action of ours (studio.*, start.*) in sentence case", () => {
    const named = new Set(["Studio", "Code"]);
    const shouting = actions
      .filter((a) => a.id.startsWith("studio.") || a.id.startsWith("start."))
      .filter((a) =>
        a.title
          .split(/\s+/)
          .slice(1)
          .some((word) => /^[A-Z]/.test(word) && !named.has(word.replace(/[^\w]+$/, "")) && !/^[A-Z]$/.test(word)),
      )
      .map((a) => `${a.id}: ${a.title}`);
    expect(shouting).toEqual([]);
  });

  it("lets no component call the model for a command", () => {
    expect(components.length).toBeGreaterThan(4);
    for (const file of components) {
      const source = readFileSync(file, "utf8");
      for (const [, names, from] of source.matchAll(
        /import\s*\{([^}]*)\}\s*from\s*"(\.\/(?:store|layout|model|surface))"/g,
      )) {
        const taken = names!
          .split(",")
          .map((name) => name.replace(/\btype\b/, "").trim())
          .filter(Boolean);
        const commands = taken.filter((name) => !NOT_COMMANDS[from!]!.includes(name));
        expect(commands, `${file} takes these from ${from}; run an action instead`).toEqual([]);
      }
    }
  });

  it("runs only actions that exist", () => {
    const run = new Set<string>();
    for (const file of components) {
      const source = readFileSync(file, "utf8");
      for (const [, id] of source.matchAll(/executeAction\(\s*"([^"]+)"/g)) run.add(id!);
      // A row of a menu names the action it runs.
      for (const [, id] of source.matchAll(/\baction:\s*"([^"]+)"/g)) run.add(id!);
      // The layout switch picks between its two ids.
      for (const [, id] of source.matchAll(/"(studio\.layout\.[a-z]+)"/g)) run.add(id!);
    }
    for (const id of run) expect(byId.has(id) || UPSTREAM.includes(id), `${id} is registered`).toBe(true);
    // And nothing in the table is a control that no longer exists.
    for (const { id } of CONTROLS) expect(run.has(id), `${id} is run by a control`).toBe(true);
  });
});
