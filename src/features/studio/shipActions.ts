/**
 * The actions of where the game goes: the target, the game played away from the picture (the
 * engine's window, the browser), and Export with what it shows and offers.
 */
import type { StudioAction } from "./actions";
import { editorService } from "@/workbench/contributions";
import { setStudioLayout } from "./layout";
import { fileActions } from "./fileActions";
import { phoneActions } from "./phoneActions";
import { PROJECT_CONTEXT } from "./model";
import {
  checkAgain,
  closeExported,
  exportAnyway,
  exportElsewhere,
  exportGame,
  openServed,
  playAway,
  playExported,
  setChoice,
  setTarget,
  showExport,
  showExportFolder,
  stopAway,
  stopExport,
  useShip,
  type Target,
} from "./ship";
import { useStudio } from "./store";

/** A target as an action's argument names it. */
const targetOf = (arg: unknown): Target | null => (arg === "web" || arg === "desktop" ? arg : null);

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** Where the game goes: played away from the picture, and exported. */
export function shipActions(): StudioAction[] {
  return [
    {
      id: "studio.target",
      title: "Choose where the game goes",
      description: "What Play and Export lead with: this computer, or the web. Argument: desktop or web.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const target = targetOf(arg);
        if (target) setTarget(target);
      },
    },
    {
      id: "studio.play.window",
      title: "Play in a window",
      sentence: "Play in a window",
      description:
        "Plays the game in the engine's own window: its sound, gamepads and the machine's real speed. Saved scripts reach it as they are saved. Pressed again, the game starts over.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => playAway(false),
    },
    {
      id: "studio.play.windowClose",
      title: "Close the game's window",
      sentence: "Close the game's window",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => stopAway(false),
    },
    {
      id: "studio.play.browser",
      title: "Play in the browser",
      sentence: "Play in the browser",
      description:
        "The engine exports the game for the web, serves it on this computer and the browser opens it. Saved scripts reach the open tabs. While it is served, the browser is opened at it again.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => (useShip.getState().browser?.url ? openServed() : playAway(true)),
    },
    {
      id: "studio.play.browserStop",
      title: "Stop serving the game to the browser",
      sentence: "Stop serving the game to the browser",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => stopAway(true),
    },
    {
      id: "studio.export",
      // In the game's layouts ⌘E exports, ahead of what else a keymap gives it (Recent Files).
      keyWhen: PROJECT_CONTEXT,
      title: "Export the game",
      sentence: "Export the game",
      description:
        "Tests the game, then has the engine write it into the game's export folder: for this computer, the player and the game's files; for the web, a page any host serves. Argument: desktop or web (left out: where the game goes now).",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: ({ arg }) => {
        // The export takes the place of the game in the Game layout.
        setStudioLayout("studio");
        return exportGame(targetOf(arg) ?? useShip.getState().target);
      },
    },
    {
      id: "studio.export.choice",
      title: "Choose an option of the export",
      description:
        "One of the engine's options for the next export of a target. Argument: { target: desktop or web, choice: slim (players built here with only what the game uses) or recording (the recording goes along), on: true or false }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const chose = record(arg);
        const target = targetOf(chose?.target);
        const choice = chose?.choice === "slim" || chose?.choice === "recording" ? chose.choice : null;
        if (target && choice && typeof chose?.on === "boolean") setChoice(target, choice, chose.on);
      },
    },
    {
      id: "studio.export.check",
      title: "Check the game before it leaves",
      sentence: "Check the game before it leaves",
      description: "Runs the checks an export runs first again: the game's own test, and what its files cost.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => checkAgain(),
    },
    {
      id: "studio.export.elsewhere",
      title: "Export the game to another folder…",
      sentence: "Export the game to another folder",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        setStudioLayout("studio");
        return exportElsewhere(useShip.getState().target);
      },
    },
    {
      id: "studio.export.anyway",
      title: "Export the game all the same",
      sentence: "Export the game all the same",
      description:
        "Exports past a check that failed, and with players of another engine when the engine refused them for that.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        setStudioLayout("studio");
        return exportAnyway();
      },
    },
    {
      id: "studio.export.stop",
      title: "Stop the export",
      sentence: "Stop the export",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => stopExport(),
    },
    {
      id: "studio.export.view",
      title: "Show the export",
      sentence: "Show the export",
      description: "Shows the checks and the last export of each target in place of the game. Run again for the game.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        if (!useShip.getState().open) setStudioLayout("studio");
        showExport();
      },
    },
    {
      id: "studio.export.folder",
      title: "Show the exported folder",
      sentence: "Show the exported folder",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => showExportFolder(),
    },
    {
      id: "studio.export.play",
      title: "Play the exported game",
      sentence: "Play the exported game",
      description:
        "For this computer, starts the player the export wrote, from its folder. For the web, the engine serves the exported folder as it is and the browser opens it (an engine without `frost play` serves the game as Play in the Browser does).",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        if (useShip.getState().target !== "web") return playExported();
        // The export already plays in place: the browser opens at the same address.
        const served = useShip.getState().browser;
        return served?.exported && served.url ? openServed() : playAway(true, true);
      },
    },
    {
      id: "studio.export.playStop",
      title: "Close the exported game's window",
      sentence: "Close the exported game's window",
      description: "Closes the window of the player the export wrote, when it was started from the editor.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => closeExported(),
    },
    {
      id: "studio.export.projectFile",
      title: "Open the game's project file",
      sentence: "Open the game's project file",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const project = useStudio.getState().project;
        if (!project) return;
        setStudioLayout("code");
        await editorService().openFile(project, { focus: true, selection: { line: 0, col: 0 } });
      },
    },
    ...fileActions(),
    ...phoneActions(),
  ];
}
