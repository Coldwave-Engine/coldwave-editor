/**
 * Code's inline layer over the game's own files: a script's tuning numbers with what they run at
 * and their ⌥ drag (codeTuning.ts), any number of a script scrubbed into the running game (codeScrub.ts),
 * each line's script work in the gutter (lineWork.ts), what each line last wrote (lineWrote.ts), Why? under a line
 * (codePeek.tsx), and at a stop the values beside the lines that made them (stopValues.ts); the project file's `[tuning]` numbers and their Why? too, and in a scene or the project file what the engine's check finds, under its line (codeProblems.ts). And the keys of
 * Code (codeKeys.ts). Each asks as it draws whether its file is the game's. And in every editor, the
 * lines stay level with their numbers when a row between them grows after it was drawn (rowHeights.ts).
 */
import { registerEditorContribution } from "@/editor/api";
import { installCodeKeys } from "./codeKeys";
import { installPeek, peekLine } from "./codePeek";
import { tuningInline } from "./codeTuning";
import { installLineWrote, lineWrote } from "./lineWrote";
import { stopValues } from "./stopValues";
import { problemLines } from "./codeProblems";
import { fusionLines } from "./fusionLens";
import { numberScrub } from "./codeScrub";
import { installLineWork, lineWork } from "./lineWork";
import { rowHeights } from "./rowHeights";

export function installCodeInline(): () => void {
  const off = [
    registerEditorContribution({ id: "studio.rowHeights", extensions: () => rowHeights }),
    registerEditorContribution({
      id: "studio.codeInline",
      // Whether the file is the game's is asked as it is drawn: the game may be found after it opened.
      extensions: (ctx) => {
        if (ctx.virtual) return [];
        if (/\.toml$/.test(ctx.path)) return [tuningInline(ctx.path), peekLine(ctx.path), problemLines(ctx.path)];
        // A C# script: what the check finds, under its line, and Fusion's word on each class marked
        // `[FusionCompile]` (fusionLens.ts); its list and hover are the C# language server's.
        if (/\.cs$/.test(ctx.path)) return [problemLines(ctx.path), fusionLines(ctx.path)];
        if (!/\.luau$/.test(ctx.path)) return [];
        return [
          tuningInline(ctx.path),
          numberScrub(ctx.path),
          lineWrote(ctx.path),
          lineWork(ctx.path),
          stopValues(ctx.path),
          peekLine(ctx.path),
        ];
      },
    }),
    installPeek(),
    installLineWrote(),
    installLineWork(),
    installCodeKeys(),
  ];
  return () => off.forEach((f) => f());
}
