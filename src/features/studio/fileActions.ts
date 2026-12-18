/**
 * The actions of what is added to the game and of its saves, each written in the game's files
 * or through the engine: a new thing in the scene, a new scene or script (named on the name
 * card, written by the engine), a file brought in among the assets; and the saves in the
 * dock, each value changed and each slot emptied through the engine.
 */
import type { StudioAction } from "./actions";
import { executeAction } from "@/platform/actions";
import { notifications } from "@/workbench/contributions";
import { OVER_GAME_CONTEXT, PAINTING_CONTEXT, RUNNING_CONTEXT, TYPING_CONTEXT } from "./actions";
import { addScene, addScript } from "./adding";
import { showSaves, useDock } from "./dock";
import { PROJECT_CONTEXT } from "./model";
import { addSheetThing } from "./newMap";
import { addThing, chooseThing } from "./newThing";
import { duplicatePicked } from "./things";
import { askName, closeNaming, refuseName, useNaming } from "./naming";
import { clearSave, readSaves, setSaveValue, undoClear, type SaveValue } from "./saves";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** What adding a scene or script came to: the name card shuts, or says what stood in the way. */
function said(refused: string | null): void {
  if (refused === null) return closeNaming();
  if (useNaming.getState().kind) refuseName(refused);
  else notifications().notify({ level: "error", title: refused });
}

export function fileActions(): StudioAction[] {
  return [
    {
      id: "studio.thing.addEmpty",
      keyWhen: `${OVER_GAME_CONTEXT} && !${PAINTING_CONTEXT} && !${TYPING_CONTEXT}`,
      title: "Add an empty thing",
      sentence: "Add an empty thing",
      description:
        "Makes an empty thing (a place and nothing else) in the scene where the middle of the game's view is, as Add a Thing does with { empty: true }. One step: undo takes it out.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async () => {
        await executeAction("studio.thing.add", { empty: true });
      },
    },
    {
      id: "studio.thing.add",
      title: "Add a thing",
      sentence: "Add a thing to the scene",
      description:
        "Makes a new thing in the scene where the middle of the game's view is: an empty one (a place and nothing else), a sprite of one of the game's pictures, or a copy of the picked thing. It is written at the end of the scene file under a name no other thing has, the running game has it at once, and it is picked. One step: undo takes it out. Argument: { empty: true }, { image } (a picture's path in the game's folder) or { copy: true }, and { at: { x, y } } for where in the world; with { image, at, cell: { x, y, w, h } } the sprite shows that cell of the picture; with none, the choice opens.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async ({ arg }) => {
        const a = record(arg);
        const at = record(a?.at);
        const where = typeof at?.x === "number" && typeof at.y === "number" ? { x: at.x, y: at.y } : undefined;
        if (a?.copy === true) return duplicatePicked();
        const cell = record(a?.cell);
        if (
          typeof a?.image === "string" &&
          where &&
          cell &&
          [cell.x, cell.y, cell.w, cell.h].every((n) => typeof n === "number")
        )
          return addSheetThing(a.image, where, cell as { x: number; y: number; w: number; h: number });
        if (typeof a?.image === "string") return addThing(a.image, where);
        if (a?.empty === true) return addThing(null, where);
        // No choice given: it opens where it was asked from, else in the middle of the window.
        const menu = record(a?.menu);
        await chooseThing(
          typeof menu?.x === "number" && typeof menu.y === "number"
            ? { x: menu.x, y: menu.y }
            : { x: window.innerWidth / 2, y: window.innerHeight / 3 },
        );
      },
    },
    {
      id: "studio.saves.show",
      title: "Show the game's saves",
      sentence: "Show the game's saves",
      description:
        "Opens the game's saves in the dock: every slot the game keeps between runs, with its values, as the engine lists them; each value can be changed and each slot emptied there.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async () => {
        showSaves();
        await readSaves();
      },
    },
    {
      id: "studio.saves.undoClear",
      title: "Put back an emptied save",
      description:
        "Has the engine write back what a slot of the game's saves held before it was emptied here, as a script's save.set would. Argument: the slot's name, or { slot }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const slot = typeof arg === "string" ? arg : record(arg)?.slot;
        if (typeof slot === "string") await undoClear(slot);
      },
    },
    {
      id: "studio.saves.close",
      title: "Close the saves",
      sentence: "Close the saves",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        if (useDock.getState().panel === "saves") useDock.setState({ panel: null });
      },
    },
    {
      id: "studio.saves.set",
      title: "Change a value of a save",
      description:
        "Makes one value of one of the game's saves another, through the engine, as a script's save.set would; the rest of the slot stays. Not input: no recording carries it. Argument: { slot, path, value }, the path being the keys from the slot's table down (a number is a place in a list, from 0).",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const got = record(arg);
        const path = got?.path;
        if (typeof got?.slot !== "string" || !Array.isArray(path) || got.value === undefined) return;
        await setSaveValue(got.slot, path as (string | number)[], got.value as SaveValue);
      },
    },
    {
      id: "studio.saves.clear",
      title: "Empty a save",
      description:
        "Empties one slot of the game's saves, through the engine, as a script's save.delete would. Argument: the slot's name, or { slot }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const slot = typeof arg === "string" ? arg : record(arg)?.slot;
        if (typeof slot === "string") await clearSave(slot);
      },
    },
    {
      id: "studio.scene.new",
      title: "New scene",
      sentence: "Add a new scene",
      description:
        "Adds a scene to the game, by the engine: its file beside the game's other scenes and its name in game.toml's scenes; the game is loaded again and the new scene opened at its start. It is empty, or with { name, from } a copy of the scene `from` (as game.toml names it), which is not changed, when the engine makes copies. One step: undo has the engine take it back. Argument (optional): its name, or { name, from }; without one, it is asked.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async ({ arg }) => {
        const name = typeof arg === "string" ? arg : record(arg)?.name;
        const from = record(arg)?.from;
        if (typeof name === "string") return said(await addScene(name, typeof from === "string" ? from : null));
        askName("scene");
      },
    },
    {
      id: "studio.script.new",
      title: "New script",
      sentence: "Add a new script",
      description:
        "Adds a script to the game, by the engine: its file, with an empty step, beside the game's other scripts and its name at the end of game.toml's scripts; the game is loaded again, running it, and the script opened in Code. With { name, empty: true } the file has nothing in it, when the engine makes one so. One step: undo has the engine take it back while it is still as written. Argument (optional): its name, or { name, empty }; without one, it is asked.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: async ({ arg }) => {
        const name = typeof arg === "string" ? arg : record(arg)?.name;
        if (typeof name === "string") return said(await addScript(name, record(arg)?.empty === true));
        askName("script");
      },
    },
  ];
}
