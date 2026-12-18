import { describe, expect, it } from "vitest";
import { isRedoKey, isUndoKey } from "./undoThrough";

const press = (key: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>> = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe("the undo key an untouched editor lets through", () => {
  it("is ⌘Z on macOS and Ctrl+Z elsewhere, and nothing else", () => {
    expect(isUndoKey(press("z", { metaKey: true }), true)).toBe(true);
    expect(isUndoKey(press("Z", { metaKey: true }), true)).toBe(true);
    expect(isUndoKey(press("z", { ctrlKey: true }), false)).toBe(true);
    expect(isUndoKey(press("z", { ctrlKey: true }), true)).toBe(false);
    expect(isUndoKey(press("z", { metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isUndoKey(press("y", { metaKey: true }), true)).toBe(false);
  });

  it("lets redo through as ⇧⌘Z on macOS, and Ctrl+Shift+Z or Ctrl+Y elsewhere", () => {
    expect(isRedoKey(press("z", { metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isRedoKey(press("Z", { metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isRedoKey(press("z", { metaKey: true }), true)).toBe(false);
    expect(isRedoKey(press("y", { metaKey: true }), true)).toBe(false);
    expect(isRedoKey(press("z", { ctrlKey: true, shiftKey: true }), false)).toBe(true);
    expect(isRedoKey(press("y", { ctrlKey: true }), false)).toBe(true);
    expect(isRedoKey(press("y", { ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isRedoKey(press("z", { metaKey: true, shiftKey: true }), false)).toBe(false);
  });
});
