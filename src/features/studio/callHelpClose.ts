/** Takes a script's parameters' card away: Escape (luau.ts), or a stop coming in at a line (pauseLine.ts). */
import { StateEffect } from "@codemirror/state";

export const closeCallHelp = StateEffect.define<null>();
