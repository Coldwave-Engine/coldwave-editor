import { afterEach, describe, expect, it } from "vitest";
import { keepKeysWithGame } from "./focus";

afterEach(() => {
  // End whatever guard a test left: a click in the side window does.
  document.querySelector("[data-toolwindow]")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
});

/** Counts the focus moves the guard and the page make between them, for as long as a test runs. */
function moves() {
  let count = 0;
  const note = () => count++;
  document.addEventListener("focusin", note, true);
  return () => {
    document.removeEventListener("focusin", note, true);
    return count;
  };
}

describe("the guard hands the focus back once", () => {
  it("between two places of the side windows it lets the focus go, and does not hand it back and forth", () => {
    document.body.innerHTML = `<button id="tab">Stopped</button>
      <section id="window" data-toolwindow="agents" tabindex="-1"><input id="composer" /></section>
      <div data-toolwindow="project"><input id="filter" /></div>`;
    const el = (id: string) => document.getElementById(id) as HTMLButtonElement;
    const [tab, side, composer, filter] = [el("tab"), el("window"), el("composer"), el("filter")];
    tab.focus();
    keepKeysWithGame();
    // The conversation takes the whole window: the button the person pressed is no longer
    // there to take the focus back, so the window that reached for it has it.
    tab.disabled = true;
    side.focus();
    const count = moves();
    // Now its composer reaches too, from a place that is the guard's as well.
    composer.focus();
    expect(document.activeElement).toBe(document.body);
    // And another side window after it.
    filter.focus();
    expect(document.activeElement).toBe(document.body);
    expect(count()).toBeLessThan(6);
  });

  it("a place that cannot take the focus back does not leave it in the side window", () => {
    document.body.innerHTML = `<button id="tab">Stopped</button><div data-toolwindow="agents"><input id="composer" /></div>`;
    const tab = document.getElementById("tab") as HTMLButtonElement;
    tab.focus();
    keepKeysWithGame();
    tab.disabled = true;
    document.getElementById("composer")!.focus();
    expect(document.activeElement).toBe(document.body);
  });

  it("still goes back to where the person was, when that place can take it", () => {
    document.body.innerHTML = `<button id="tab">Stopped</button><div data-toolwindow="agents"><input id="composer" /></div>`;
    const tab = document.getElementById("tab")!;
    tab.focus();
    keepKeysWithGame();
    const count = moves();
    document.getElementById("composer")!.focus();
    expect(document.activeElement).toBe(tab);
    expect(count()).toBe(2);
  });
});
