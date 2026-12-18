/**
 * Code's own keys: ⌥W Why? on the value under the
 * caret, ⌥K and ⌥N Keep and Not this one for the change under the caret, ⌥↓ and ⌥↑ the next and
 * the previous change on trial (studio.trial.placeAfter and placeBefore), ⌘L the line pointed at
 * in the conversation. Each is the key of an action, so the palette and the key run the same
 * thing; each key is the text's only while the text in Code has the focus (`CODE_TEXT`), so
 * elsewhere a preset's own use of it (⌘L Go to Line, ⌥↑ Extend Selection) is as it was.
 */
import { activeEditor } from "@/editor/api";
import { executeAction } from "@/platform/actions";
import { setContext } from "@/platform/context";
import { tx } from "@/platform/i18n";
import { appendAgentContextToDraft } from "@/workbench/contributions";
import { composerInHand, RUNNING_CONTEXT, type StudioAction } from "./actions";
import { hunkAt } from "./codeAt";
import { peekWhy } from "./codePeek";
import { GAME_CONTEXT } from "./context";
import { trialText } from "./door";
import { PROJECT_CONTEXT, projectFolder, relativeTo } from "./model";
import { happened } from "./saying";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import { hunksOf } from "./trialDiff";
import { diffLines } from "./trialFiles";
import { decidesPlaces } from "./trialPlace";

/** The text in Code has the focus: Code's keys are its. */
export const CODE_TEXT = "studio.layout == 'code' && editorTextFocus";
/** Something of the game is on trial. */
export const ON_TRIAL_CONTEXT = "studio.onTrial";

const say = (key: string, what: string) => happened({ key: `code:${key}:${Date.now()}`, what });

/** The file in front as the game names it, its text, and the caret's line (from 1). */
function front(): { name: string; text: string; line: number; to: number } | null {
  const handle = activeEditor();
  const { project } = useStudio.getState();
  const name = handle && project ? relativeTo(projectFolder(project), handle.ctx.path) : null;
  if (!handle || name === null) return null;
  const { state } = handle.view;
  const sel = state.selection.main;
  // A selection ending at a line's start does not take that line.
  const end = sel.to > sel.from && state.doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
  return {
    name,
    text: state.doc.toString(),
    line: state.doc.lineAt(sel.from).number,
    to: state.doc.lineAt(Math.max(sel.from, end)).number,
  };
}

/**
 * Keeps (`kept`) or puts back the change on trial the caret stands in, as its head's buttons
 * would: the change alone where the host decides one by itself and the file differs in several
 * places, else the file.
 */
export async function decideHere(kind: "kept" | "putBack"): Promise<void> {
  const at = front();
  const name = at && useTrial.getState().changes.some((c) => c.path === at.name) ? at.name : null;
  if (!at || !name) return say("noTrial", tx("Nothing of this file is on trial"));
  const said = await trialText(name).catch(() => null);
  if (!said || !said.text) return say("noText", tx("This file's change is not text: decide it in the conversation"));
  const hunks = hunksOf(diffLines(said.before ?? "", at.text));
  const hunk = hunkAt(hunks, at.line);
  if (!hunk) return say("notHere", tx("The caret is not in a change on trial"));
  const place = hunks.length > 1 && decidesPlaces();
  if (place) {
    const one = { path: name, at: hunk.at, added: hunk.added, was: hunk.was, removed: hunk.removed.length };
    await executeAction(kind === "kept" ? "studio.trial.keepPlace" : "studio.trial.putBackPlace", one);
  } else await executeAction(kind === "kept" ? "studio.trial.keepFile" : "studio.trial.putBackFile", { path: name });
}

/** The caret's line (or the selected lines) of the file in front, pointed at in the conversation. */
export async function pointAtLine(): Promise<boolean> {
  const at = front();
  if (!at) return false;
  const lines = at.to > at.line ? `${at.line}-${at.to}` : String(at.line);
  await appendAgentContextToDraft({
    text: "",
    references: [{ providerId: GAME_CONTEXT, id: `line:${at.name}:${lines}` }],
  });
  composerInHand();
  return true;
}

export function codeKeyActions(): StudioAction[] {
  return [
    {
      id: "studio.code.why",
      keyWhen: CODE_TEXT,
      title: "Why? on the value under the caret",
      sentence: "Why? on the value under the caret",
      description:
        "In Code, says under the caret's line why the value there is what it is: a tuning number (where the project file writes it, whether it was set while the game ran, every line that reads it), or a part's field a line reads or writes, of the picked thing. Pressed again on the same line, the answer shuts.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => peekWhy(),
    },
    {
      id: "studio.code.keepHere",
      keyWhen: CODE_TEXT,
      title: "Keep the change under the caret",
      sentence: "Keep the change on trial under the caret",
      description:
        "In Code, keeps the change on trial the caret stands in, as its Keep does: that change alone where the host decides one by itself, else its file.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => decideHere("kept"),
    },
    {
      id: "studio.code.notHere",
      keyWhen: CODE_TEXT,
      title: "Not this one: the change under the caret",
      sentence: "Not this one: put back the change on trial under the caret",
      description:
        "In Code, puts back the change on trial the caret stands in, as its Not this one does: that change alone where the host decides one by itself, else its file.",
      category: "Game",
      when: RUNNING_CONTEXT,
      run: () => decideHere("putBack"),
    },
    {
      id: "studio.code.pointAtLine",
      keyWhen: CODE_TEXT,
      title: "Point at this line in the conversation",
      sentence: "Point at this line in the conversation",
      description:
        "Puts the caret's line of the file in front (or the lines selected) in the message being written to the agent, as a tag that carries the lines and the step the game is at. Nothing is sent.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        await pointAtLine();
      },
    },
  ];
}

/** Whether something is on trial, for ⌥↓ and ⌥↑. */
export function installCodeKeys(): () => void {
  setContext(ON_TRIAL_CONTEXT, useTrial.getState().changes.length > 0);
  return useTrial.subscribe((s) => setContext(ON_TRIAL_CONTEXT, s.changes.length > 0));
}
