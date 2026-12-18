import { afterEach, describe, expect, it, vi } from "vitest";
import { isActionKeyEnabled, registerAction } from "@/platform/actions";
import { findAction, START_FIND } from "./findAction";
import { toggleFind } from "./findStore";
import { PROJECT_CONTEXT } from "./model";

vi.mock("./findStore", () => ({ toggleFind: vi.fn() }));

describe("⌘K, the bar's find", () => {
  const off: (() => void)[] = [];
  afterEach(() => {
    off.splice(0).forEach((undo) => undo());
    vi.mocked(toggleFind).mockClear();
  });

  it("works on the start screen, before any folder is open, and in an open game", () => {
    const find = findAction();
    expect(isActionKeyEnabled(find, {})).toBe(true);
    expect(isActionKeyEnabled(find, { projectOpen: false })).toBe(true);
    expect(isActionKeyEnabled(find, { projectOpen: true, [PROJECT_CONTEXT]: true })).toBe(true);
  });

  it("leaves a folder that is not a game to the keymap's other uses of the key", () => {
    expect(isActionKeyEnabled(findAction(), { projectOpen: true })).toBe(false);
  });

  it("opens the start screen's own find there, the one its field opens", async () => {
    const opened = vi.fn();
    off.push(registerAction({ id: START_FIND, title: "Find", run: opened }));
    await findAction().run({ ctx: {} });
    expect(opened).toHaveBeenCalledOnce();
    expect(toggleFind).not.toHaveBeenCalled();
  });

  it("opens Find anything in an open game, not the start screen's find", async () => {
    const opened = vi.fn();
    off.push(registerAction({ id: START_FIND, title: "Find", run: opened }));
    await findAction().run({ ctx: { projectOpen: true, [PROJECT_CONTEXT]: true } });
    expect(opened).not.toHaveBeenCalled();
    expect(toggleFind).toHaveBeenCalledOnce();
  });
});
