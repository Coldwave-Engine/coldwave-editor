import { evaluateWhen } from "@/platform/context";
import { eclipseMacos } from "@/platform/keymaps/eclipse-macos";
import { eclipseWindows } from "@/platform/keymaps/eclipse-windows";
import { intellijMacos } from "@/platform/keymaps/intellij-macos";
import { intellijWindows } from "@/platform/keymaps/intellij-windows";
import { vscodeMacos } from "@/platform/keymaps/vscode-macos";
import { vscodeWindows } from "@/platform/keymaps/vscode-windows";
import { describe, expect, it } from "vitest";
import { CAN_REDO_CONTEXT, CAN_UNDO_CONTEXT, OVER_GAME_CONTEXT, studioActions, TYPING_CONTEXT } from "./actions";

describe("undo and redo of the game's steps", () => {
  it("are keymap entries in every preset, so Shortcuts lists them and they can be rebound", () => {
    for (const [preset, mod] of [
      [eclipseMacos, "Meta"],
      [intellijMacos, "Meta"],
      [vscodeMacos, "Meta"],
      [eclipseWindows, "Ctrl"],
      [intellijWindows, "Ctrl"],
      [vscodeWindows, "Ctrl"],
    ] as const) {
      expect(preset["studio.step.undo"]).toEqual([`${mod}+Z`]);
      expect(preset["studio.step.redo"]).toEqual([`${mod}+Shift+Z`]);
    }
  });

  it("are the only entries on those keys on a Mac, where the Edit menu's own Undo and Redo hold them for text", () => {
    // The page sees a key before the menu: these two take it over the game, and when they
    // decline it (text being typed, nothing to undo) the menu's Undo acts on the text. Another
    // entry on the same key, with no such condition, would take the key from text.
    for (const preset of [eclipseMacos, intellijMacos, vscodeMacos]) {
      for (const [key, id] of [
        ["Meta+Z", "studio.step.undo"],
        ["Meta+Shift+Z", "studio.step.redo"],
      ] as const) {
        const bound = Object.entries(preset).filter(([, keys]) => (keys as readonly string[]).includes(key));
        expect(bound.map(([action]) => action)).toEqual([id]);
      }
    }
  });

  it("have the keys wherever the window has them, with a step to move and no text being typed", () => {
    const actions = studioActions(() => {});
    for (const [id, can] of [
      ["studio.step.undo", CAN_UNDO_CONTEXT],
      ["studio.step.redo", CAN_REDO_CONTEXT],
    ] as const) {
      const when = actions.find((a) => a.id === id)!.keyWhen;
      expect(evaluateWhen(when, { [OVER_GAME_CONTEXT]: true, [can]: true })).toBe(true);
      // Off the game too: on the conversation's buttons, the dock, the title bar.
      expect(evaluateWhen(when, { [can]: true })).toBe(true);
      // Typing: the key is the text's. With nothing to move: nobody's here.
      expect(evaluateWhen(when, { [OVER_GAME_CONTEXT]: true, [can]: true, [TYPING_CONTEXT]: true })).toBe(false);
      expect(evaluateWhen(when, { [can]: true, [TYPING_CONTEXT]: true })).toBe(false);
      expect(evaluateWhen(when, { [OVER_GAME_CONTEXT]: true })).toBe(false);
    }
  });
});
