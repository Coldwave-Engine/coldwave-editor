/**
 * The actions of a game's script in front: every place the game names what the caret is on
 * (⌥F7), renaming it there (⇧F6), the engine's reference page of it, and the fix the engine's
 * check names for the problem at the caret (⌥↵ offers the same). Each key is the script's only
 * while a script has the focus, so in any other file the preset's own use of it is as it was.
 */
import { activeEditor } from "@/editor/api";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import type { StudioAction } from "./actions";
import { applyFixAt, problemsOf } from "./codeProblems";
import { PROJECT_CONTEXT, projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";
import { luauApi } from "./luau";
import { findGameUses, renameGameName } from "./luauGo";
import { gameNameAt } from "./luauNames";
import { showReference } from "./luauReference";

/** The editor's one way to ask the agent about something it found (askAgent.ts). */
const ASK_AGENT = "studio.agent.ask";

/** A game's script has the focus. */
export const SCRIPT_TEXT = "editorLangId == 'luau' && editorTextFocus";

function script() {
  const handle = activeEditor();
  return handle && handle.ctx.language === "luau" ? handle : null;
}

export function luauActions(): StudioAction[] {
  return [
    {
      id: "studio.code.uses",
      keyWhen: SCRIPT_TEXT,
      title: "Find where the game names it",
      sentence: "Find every place the game names what the caret is on",
      description:
        "In a script, lists every place in the game that names what the caret is on, as the engine reads the game's files: a part, a field, a thing, an event, an input action or a tuning number in the scripts, the scenes and the project file; a file wherever the game names it; a name of the script in its own text.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const at = script();
        if (at) await findGameUses(luauApi(), at.view, at.ctx.path);
      },
    },
    {
      id: "studio.code.rename",
      keyWhen: SCRIPT_TEXT,
      title: "Rename it wherever the game names it…",
      sentence: "Rename what the caret is on wherever the game names it",
      description:
        "In a script, renames what the caret is on at every place the game names it: a part or field the project declares, a thing, an event, an input action or a tuning number in the scripts, the scenes and the project file, or a name of the script; a file is renamed by the engine, which moves it. The files are saved together, so the game loads them renamed.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const at = script();
        if (at) await renameGameName(luauApi(), at.view, at.ctx.path);
      },
    },
    {
      id: "studio.code.reference",
      title: "Read it in the engine's reference",
      sentence: "Read what the caret is on in the engine's reference",
      description:
        "In a script, opens the engine's reference page of the call, part or field the caret is on, beside the caret.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const at = script();
        if (!at) return;
        const { state } = at.view;
        const head = state.selection.main.head;
        const named = gameNameAt(luauApi(), state.doc.toString(), head);
        const word = state.wordAt(head);
        const dotted = word ? /[\w.]*$/.exec(state.sliceDoc(Math.max(0, word.from - 40), word.to))![0] : "";
        const entry =
          named?.kind === "field" ? `${named.part}.${named.name}` : named?.kind === "part" ? named.name : dotted;
        if (entry) await showReference(at.view, entry);
      },
    },
    {
      id: "studio.code.fix",
      title: "Fix as the engine says",
      sentence: "Make the fix the engine's check names for the problem at the caret",
      description:
        "In a script or the project file, makes the fix the engine's check names in the message of the problem at the caret's line (a name it means, a local moved into state, a sound or a tuning number listed in the project file), then saves, so the game is checked again.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const at = activeEditor();
        if (at)
          await applyFixAt(at.view, at.ctx.path, at.view.state.doc.lineAt(at.view.state.selection.main.head).number);
      },
    },
    {
      id: "studio.code.askProblem",
      title: "Ask the agent about the problem at the caret",
      sentence: "Ask the agent about the problem at the caret",
      description:
        "Puts the problem the engine's check found on a line (the caret's, or { path, line } with the line from 1) into the message being written to the agent, as every ask of the editor does (studio.agent.ask): the ask in words, a tag that carries the file and the line, and the engine's message whole. Nothing is sent; the fix by hand stays where it is.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        const a = (typeof arg === "object" && arg !== null ? arg : {}) as { path?: unknown; line?: unknown };
        const front = activeEditor();
        const path = typeof a.path === "string" ? a.path : front?.ctx.path;
        const line =
          typeof a.line === "number"
            ? a.line
            : front
              ? front.view.state.doc.lineAt(front.view.state.selection.main.head).number
              : 0;
        const { project } = useStudio.getState();
        const problem = path ? problemsOf(path).get(line)?.[0] : undefined;
        const file = path && project ? relativeTo(projectFolder(project), path) : null;
        if (!problem || !file) return;
        const at = `${file}:${line}`;
        const words = tx`Fix what the engine's check found at ${at}`;
        // The editor's one way to ask the agent (studio.agent.ask): the words, the line and the
        // engine's message, each a tag in the composer.
        await executeAction(ASK_AGENT, {
          words,
          at,
          said: { label: problem.code ?? tx("The engine's check"), text: problem.message },
        });
      },
    },
  ];
}
