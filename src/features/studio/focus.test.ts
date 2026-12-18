import { afterEach, describe, expect, it, vi } from "vitest";
import { keepKeysWithGame, whenLeft } from "./focus";

function page() {
  document.body.innerHTML = `<div id="game" tabindex="0"></div><div data-toolwindow="agents"><input id="composer" /></div>`;
  return { game: document.getElementById("game")!, composer: document.getElementById("composer")! };
}
const key = (init: KeyboardEventInit) =>
  document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));

afterEach(() => {
  // End whatever guard a test left: a click in the side window does.
  document.querySelector("[data-toolwindow]")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  vi.useRealTimers();
});

describe("the keys stay with the game", () => {
  it("however late the composer reaches for the focus: it waits on the person, not on a clock", () => {
    vi.useFakeTimers();
    const { game, composer } = page();
    game.focus();
    keepKeysWithGame();
    vi.advanceTimersByTime(60_000);
    composer.focus();
    expect(document.activeElement).toBe(game);
  });

  it("through Ctrl or Cmd going down by itself, until a shortcut, Tab or a click in the side window", () => {
    const { game, composer } = page();
    game.focus();
    keepKeysWithGame();
    // Ctrl held for a wheel that looks closer is not a shortcut.
    key({ key: "Control", ctrlKey: true });
    composer.focus();
    expect(document.activeElement).toBe(game);
    key({ key: "l", metaKey: true });
    composer.focus();
    expect(document.activeElement).toBe(composer);

    game.focus();
    keepKeysWithGame();
    key({ key: "Tab" });
    composer.focus();
    expect(document.activeElement).toBe(composer);

    game.focus();
    keepKeysWithGame();
    composer.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    composer.focus();
    expect(document.activeElement).toBe(composer);
  });
});

describe("a side window the person went to themselves", () => {
  function sides() {
    document.body.innerHTML = `<div id="game" tabindex="0"></div><div id="viewer" tabindex="-1"></div><div data-toolwindow="studio.things"><button id="first">a</button><button id="second">b</button></div><div data-toolwindow="agents"><input id="composer" /></div>`;
    const at = (id: string) => document.getElementById(id)!;
    return {
      game: at("game"),
      viewer: at("viewer"),
      first: at("first"),
      second: at("second"),
      composer: at("composer"),
    };
  }
  const press = (el: HTMLElement) => el.dispatchEvent(new Event("pointerdown", { bubbles: true }));

  it("keeps the focus there when the guard comes up after the click, as it does on a slow machine", () => {
    const { first, second, composer } = sides();
    press(first);
    first.focus();
    keepKeysWithGame();
    expect(document.activeElement).toBe(first);
    // The arrows of the list move the focus within it: still theirs.
    second.focus();
    expect(document.activeElement).toBe(second);
    // The composer coming up late hands the keys back there, not to nowhere.
    composer.focus();
    expect(document.activeElement).toBe(second);
  });

  it("is not the conversation: what was opened from there keeps the keys when the composer reaches for them", () => {
    const { game, viewer, first, composer } = sides();
    game.focus();
    keepKeysWithGame();
    press(first);
    viewer.focus();
    composer.focus();
    expect(document.activeElement).toBe(viewer);
  });

  it("makes the side windows theirs, focus moved there from another by a press included", () => {
    document.body.innerHTML = `<div data-toolwindow="dock"><button id="note">n</button></div><div data-toolwindow="files"><button id="row">r</button></div><div data-toolwindow="agents"><input id="composer" /></div>`;
    const [note, row, composer] = ["note", "row", "composer"].map((id) => document.getElementById(id)!);
    keepKeysWithGame();
    press(note!);
    row!.focus();
    expect(document.activeElement).toBe(row);
    composer!.focus();
    expect(document.activeElement).toBe(row);
  });
});

describe("a field that takes what was typed when the person leaves it", () => {
  function fields() {
    document.body.innerHTML = `<div data-toolwindow="studio.inspector"><input id="field" /></div><div id="game" tabindex="0"></div><div data-toolwindow="agents"><input id="composer" /></div>`;
    const field = document.getElementById("field")!;
    const left = vi.fn();
    field.addEventListener("blur", () => whenLeft(field, left));
    return { field, left, composer: document.getElementById("composer")!, game: document.getElementById("game")! };
  }

  it("is not left when the composer reaches for the focus and the guard hands it back", async () => {
    const { field, left, composer } = fields();
    field.focus();
    keepKeysWithGame();
    composer.focus();
    await Promise.resolve();
    expect(document.activeElement).toBe(field);
    expect(left).not.toHaveBeenCalled();
  });

  it("is left when the person goes elsewhere", async () => {
    const { field, left, game } = fields();
    field.focus();
    keepKeysWithGame();
    game.focus();
    await Promise.resolve();
    expect(left).toHaveBeenCalledTimes(1);
  });
});
