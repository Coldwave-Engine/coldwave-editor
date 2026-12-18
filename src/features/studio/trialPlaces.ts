/**
 * The places the files on trial differ, for the tab strip's "Change 1 of 2 on trial" and its two
 * steps: in the file in front the same places the text draws (trialLines.ts), and before and
 * after them the other files' on trial, so the count is of everything on trial. A step past the
 * file's last place goes to the next file on trial; before its first, to the one before.
 */
import { editorsFor } from "@/editor/api";
import { useEditorStatus } from "@/editor/core/controller";
import { editorService } from "@/workbench/contributions";
import { trialText } from "./door";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";
import { useTrial } from "./trial";
import { hunksOf } from "./trialDiff";
import { diffLines } from "./trialFiles";

/** `path` (a full path) as the game names it when it is on trial, else null. */
export function trialName(path: string | null): string | null {
  const { project } = useStudio.getState();
  const name = project && path ? relativeTo(projectFolder(project), path) : null;
  return name !== null && useTrial.getState().changes.some((c) => c.path === name) ? name : null;
}

/** The lines (from 1) where `text` differs from the kept text of the file `name`. */
export async function placesOf(name: string, text: string): Promise<number[]> {
  const said = await trialText(name).catch(() => null);
  if (!said || !said.text) return [];
  return hunksOf(diffLines(said.before ?? "", text)).map((h) => h.at);
}

/**
 * How many changes each of the other files on trial is, in the order the host lists them: the
 * places its text differs (as the host has it on disk), and one for a file that is not text or
 * is new or gone as a whole. `front` is left out: its places are counted from the text open.
 */
export async function placesAround(
  paths: readonly string[],
  front: string,
): Promise<{ before: number; after: number }> {
  const counts = await Promise.all(
    paths.map(async (path) => {
      if (path === front) return 0;
      const said = await trialText(path).catch(() => null);
      if (!said || !said.text || said.before === null || said.after === null) return 1;
      return Math.max(1, hunksOf(diffLines(said.before, said.after)).length);
    }),
  );
  const at = paths.indexOf(front);
  const sum = (some: number[]) => some.reduce((a, b) => a + b, 0);
  return { before: sum(counts.slice(0, Math.max(0, at))), after: sum(counts.slice(at + 1)) };
}

/** Which place the caret is at or after: the first, before any. */
export const placeAt = (places: readonly number[], line: number): number =>
  Math.max(
    0,
    places.findLastIndex((at) => at <= line),
  );

/** Goes to the place after (`by` 1) or before (-1) the caret's, in the file in front or the next on trial. */
export async function stepPlace(by: 1 | -1): Promise<void> {
  const status = useEditorStatus.getState().status;
  const { project } = useStudio.getState();
  const changes = useTrial.getState().changes;
  if (!project || changes.length === 0) return;
  const folder = projectFolder(project);
  const name = trialName(status?.path ?? null);
  const editor = name && status ? editorsFor(status.path)[0] : null;
  if (name && status && editor) {
    const text = editor.view.state.doc.toString();
    const places = await placesOf(name, text);
    const lines = text.split("\n").length;
    const to = places[placeAt(places, status.line + 1) + by];
    if (to !== undefined) {
      const line = Math.min(to, lines) - 1;
      await editorService().openFile(status.path, { focus: true, selection: { line, col: 0 } });
      return;
    }
  }
  // Out of this file's places (or a file that is not on trial): the file on trial after, or before.
  const at = name ? changes.findIndex((c) => c.path === name) : by > 0 ? -1 : 0;
  const next = changes[(at + by + changes.length) % changes.length];
  if (next && next.path !== name) await editorService().openFile(`${folder}/${next.path}`, { focus: true });
}
