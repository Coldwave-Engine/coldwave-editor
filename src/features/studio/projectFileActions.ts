/**
 * The actions about the game's files: the game opened with another project file of its folder,
 * and a file of the game renamed, looked up (where the game names it) and removed, each asked
 * on a card first and done through the engine.
 */
import { asPlace, decidePlace } from "./trialPlace";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import {
  askFile,
  closeFileCard,
  fileAtHand,
  fromCard,
  goToPlace,
  removeFile,
  renameAgain,
  renameFile,
  takeRenameBack,
} from "./gameFile";
import { PROJECT_CONTEXT } from "./model";
import { RUNNING_CONTEXT, type StudioAction } from "./actions";
import { detectProject } from "./store";
import { stepPlace } from "./trialPlaces";
import { CODE_TEXT, ON_TRIAL_CONTEXT } from "./codeKeys";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** The file an action is about: the one its argument names, else the one at hand. */
const fileOf = (arg: unknown): string | null => {
  const path = record(arg)?.path;
  return typeof path === "string" && path ? path : fileAtHand();
};
const numberOf = (arg: unknown): number | undefined => {
  const change = record(arg)?.change;
  return typeof change === "number" ? change : undefined;
};

export function projectFileActions(): StudioAction[] {
  return [
    {
      id: "studio.file.rename",
      title: "Rename a file of the game…",
      sentence: "Rename a file of the game",
      description:
        "Opens the card that renames or moves a file of the game: it says first which names the engine would write over (file and line, as it was and as it would be) and which places it would leave and why, then renames. The game is loaded again from its files and starts at step 0. Argument: { path }, the file's path in the game's folder; with none, the file in front in Code or picked among the assets.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const file = fileOf(arg);
        if (file) askFile("rename", file);
      },
    },
    {
      id: "studio.file.named",
      title: "Show where a file of the game is named",
      sentence: "Show where a file of the game is named",
      description:
        "Lists every place in the game that names a file (the project file's lists, a scene's fields, a script's calls), each going to its line. Argument: { path }, the file's path in the game's folder; with none, the file in front in Code or picked among the assets.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const file = fileOf(arg);
        if (file) askFile("named", file);
      },
    },
    {
      id: "studio.file.remove",
      title: "Remove a file from the game…",
      sentence: "Remove a file from the game",
      description:
        "Opens the card that removes a file from the game: it says first where the file is still named, and the engine removes it only when nothing but the project file's lists names it. One step: undo puts the file back. Argument: { path }, the file's path in the game's folder; with none, the file in front in Code or picked among the assets.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const file = fileOf(arg);
        if (file) askFile("remove", file);
      },
    },
    {
      id: "studio.file.renameTo",
      title: "Rename a file of the game to a name",
      description:
        "Renames or moves a file of the game and writes its new name wherever the game names it. Refused in the engine's words, which the open card then says. Argument: { from, to } (paths in the game's folder) and { force: true } to rename although some places cannot be written over.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const a = record(arg);
        const { from, to } = a ?? {};
        if (typeof from === "string" && typeof to === "string")
          await fromCard(() => renameFile(from, to, a?.force === true));
      },
    },
    {
      id: "studio.file.removeNow",
      title: "Remove a file from the game now",
      description:
        "Removes a file from the game: it leaves the project file's lists and is deleted, as one step that undo takes back. Refused in the engine's words, which the open card then says, while anything else names it. Argument: { path }, the file's path in the game's folder.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const path = record(arg)?.path;
        if (typeof path === "string") await fromCard(() => removeFile(path));
      },
    },
    {
      id: "studio.file.goToName",
      title: "Go to a place that names a file",
      description:
        "Opens a file of the game in Code at a line, the caret where a name begins. Argument: { path, line, column }, the line and the column from 1.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const a = record(arg);
        if (typeof a?.path !== "string" || typeof a.line !== "number") return;
        closeFileCard();
        await goToPlace(a.path, a.line, typeof a.column === "number" ? a.column : 1);
      },
    },
    {
      id: "studio.file.renameBack",
      title: "Take back the last rename of a file",
      sentence: "Take back the last rename of a file",
      description:
        "Takes back the latest rename of a file of the game: every file is as it was, byte for byte, and the game is loaded again. Refused by the engine when a file is no longer as the rename left it.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => takeRenameBack(numberOf(arg)),
    },
    {
      id: "studio.file.renameAgain",
      title: "Make the last rename of a file again",
      sentence: "Make the last rename of a file again",
      description: "Makes again the rename of a file of the game that was last taken back.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => renameAgain(numberOf(arg)),
    },
    {
      id: "studio.trial.placeAfter",
      keyWhen: `${CODE_TEXT} && ${ON_TRIAL_CONTEXT}`,
      title: "Go to the change on trial after this one",
      sentence: "Go to the change on trial after this one",
      description:
        "In Code, puts the caret at the next place the file in front differs on trial; after the file's last place, opens the next file on trial.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => stepPlace(1),
    },
    {
      id: "studio.trial.placeBefore",
      keyWhen: `${CODE_TEXT} && ${ON_TRIAL_CONTEXT}`,
      title: "Go to the change on trial before this one",
      sentence: "Go to the change on trial before this one",
      description:
        "In Code, puts the caret at the place before the caret's where the file in front differs on trial; before the file's first place, opens the file on trial before it.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => stepPlace(-1),
    },
    {
      id: "studio.trial.keepPlace",
      title: "Keep one change of a file",
      sentence: false,
      description:
        "Keeps one change of a file on trial: it becomes the game, and the file's other changes stay on trial. One step that Undo takes back. Only with a host that decides a change by itself. Argument: `path` (relative to the game's folder), `at` and `added` (the change's lines in the file) and `was` and `removed` (the kept lines they stand for).",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const said = asPlace(arg);
        return said ? decidePlace("kept", said.path, said.place) : undefined;
      },
    },
    {
      id: "studio.trial.putBackPlace",
      title: "Not this one: put one change of a file back",
      sentence: false,
      description:
        "Puts one change of a file on trial back as it was kept; the file's other changes stay on trial. One step that Undo takes back. Only with a host that decides a change by itself. Argument: `path` (relative to the game's folder), `at` and `added` (the change's lines in the file) and `was` and `removed` (the kept lines they stand for).",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: ({ arg }) => {
        const said = asPlace(arg);
        return said ? decidePlace("putBack", said.path, said.place) : undefined;
      },
    },
    {
      id: "studio.game.projectFile",
      title: "Open the game with another project file",
      description:
        "Opens the game with another project file its folder holds (game3d.toml beside game.toml), here and from the start screen from then on. Argument: the project file's name.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const root = useProject.getState().project?.root ?? null;
        if (typeof arg !== "string" || !root) return;
        await call(commands.engineChooseProjectFile(arg));
        // The game is found again in its folder, now with that file, and starts on it.
        await detectProject(root);
      },
    },
  ];
}
