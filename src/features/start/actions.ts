import { cancelDeparture } from "@/platform/travel";
/**
 * Everything the start screen can be told to do, each under a stable id. Its buttons run
 * these and nothing else (`actionParity.test.ts` in the Studio feature's sibling here), so a
 * click, the command search and an agent take the same way.
 */
import { executeAction, type Action } from "@/platform/actions";
import {
  askName,
  cancelNaming,
  EMPTY_TEMPLATE,
  createInChosenFolder,
  createNamed,
  openRecentProject,
  setBaseTemplate,
  setFront,
  setGameName,
  useStart,
} from "./model";
import { closeStartFind, openStartFind, useStartFind } from "./find";
import { playTemplate, stopPlaying } from "./play";

const naming = () => useStart.getState().naming !== null;

export function startActions(): Action[] {
  return [
    {
      id: "start.newGame",
      title: "New game…",
      description: "Creates a game from a template and opens it. Argument: a template id; none is the empty game.",
      category: "File",
      icon: "plus",
      keywords: ["template", "project", "create"],
      run: async ({ arg }) => {
        // The name is asked on the start screen, or in a dialog over an open project.
        await askName(typeof arg === "string" ? { kind: "template", template: arg } : { kind: "new" });
      },
    },
    {
      id: "start.find",
      title: "Find a game, a template or an action",
      description:
        "Opens the start screen's find under its bar's field, and shuts it again: your games, the finished games and the editor's actions.",
      category: "File",
      when: "!projectOpen",
      run: () => (useStartFind.getState().open ? closeStartFind() : openStartFind()),
    },
    {
      id: "start.makeFromPrompt",
      title: "New game from a description",
      description:
        "Makes a game from the base template and hands the description to an agent. Argument: the description.",
      category: "File",
      hidden: true,
      run: async ({ arg }) => {
        if (typeof arg !== "string") return;
        await askName({ kind: "prompt", prompt: arg });
      },
    },
    {
      id: "start.setBaseTemplate",
      title: "Choose the template a described game starts from",
      description: "Argument: a template id.",
      category: "File",
      hidden: true,
      run: ({ arg }) => {
        if (typeof arg === "string") setBaseTemplate(arg);
      },
    },
    {
      id: "start.openRecent",
      title: "Open a recent game",
      description:
        "Argument: { path, name } of a recent project, and `left`: back where it was left, or `step`: that step of the session it was left in.",
      category: "File",
      hidden: true,
      run: async ({ arg }) => {
        const project =
          typeof arg === "object" && arg !== null
            ? (arg as { path?: unknown; name?: unknown; step?: unknown; left?: unknown })
            : null;
        if (typeof project?.path === "string") {
          // The game's own view puts it back where it was left, or at that step of the same session.
          if (typeof project.step === "number")
            await executeAction("studio.game.openWhereLeft", { folder: project.path, step: project.step });
          else if (project.left === true) await executeAction("studio.game.openWhereLeft", { folder: project.path });
          const opened = await openRecentProject({
            path: project.path,
            name: typeof project.name === "string" ? project.name : "",
          });
          if (!opened) cancelDeparture();
        }
      },
    },
    {
      id: "start.makeHere",
      title: "Make a game in a folder that holds none",
      description:
        "Puts the empty game in front and asks its name, to be made in the folder given (its path) in place of the games folder: what a folder opened with no game in it offers.",
      category: "File",
      hidden: true,
      run: async ({ arg }) => {
        if (typeof arg !== "string" || !arg) return;
        // The empty game stands in front, its name asked there, with the folder it goes into.
        const { empty, templates } = useStart.getState();
        const template = empty ? EMPTY_TEMPLATE : templates[0];
        if (!template) return;
        // Named first, then put in front: in front with no name yet, it would be named for the games folder.
        await askName({ kind: "template", template }, false, arg);
        if (useStart.getState().naming?.folder === arg) setFront({ template });
      },
    },
    {
      id: "start.front",
      title: "Put a game in front on the landing",
      description:
        "Argument: { game } (a folder of one of your games) or { template } (a finished game's name). A finished game put in front waits for a name to be made by; with `pin: false` it only gets its name, and stays in front only while nothing else would.",
      category: "File",
      hidden: true,
      run: async ({ arg }) => {
        const at =
          typeof arg === "object" && arg !== null
            ? (arg as { game?: unknown; template?: unknown; pin?: unknown })
            : null;
        if (typeof at?.game === "string") setFront({ game: at.game });
        else if (typeof at?.template === "string") {
          if (at.pin !== false) setFront({ template: at.template });
          if (useStart.getState().naming?.template !== at.template)
            await askName({ kind: "template", template: at.template }, true);
        }
      },
    },
    {
      id: "start.play",
      title: "Play a finished game on the landing",
      description:
        "Argument: a finished game's name. It plays on the stage before anything is made: the engine serves a copy in a folder of the editor's own, and nothing is written where your games are. With no argument, the one playing stops.",
      category: "File",
      hidden: true,
      run: async ({ arg }) => {
        if (typeof arg === "string") await playTemplate(arg);
        else await stopPlaying();
      },
    },
    {
      id: "start.nameGame",
      title: "Name the game being made",
      description: "Argument: the name, which is also the folder's.",
      category: "File",
      hidden: true,
      enabled: naming,
      run: ({ arg }) => {
        if (typeof arg === "string") setGameName(arg);
      },
    },
    {
      id: "start.createNamed",
      title: "Create the game being named",
      category: "File",
      enabled: naming,
      run: async () => void (await createNamed()),
    },
    {
      id: "start.chooseFolder",
      title: "Choose a folder for the game being named…",
      category: "File",
      enabled: naming,
      run: async () => void (await createInChosenFolder()),
    },
    {
      id: "start.cancelNaming",
      title: "Do not make the game being named",
      category: "File",
      enabled: naming,
      run: () => cancelNaming(),
    },
  ];
}
