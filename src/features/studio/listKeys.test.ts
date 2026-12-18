// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { inList, listArrow } from "./listKeys";

function list() {
  document.body.innerHTML = `<div role="listbox">
    <button role="option" data-thing="a">a</button>
    <button role="option" data-thing="b" aria-selected="true">b</button>
    <button role="option" data-thing="c">c</button></div><div id="game"></div>`;
  return document.querySelector<HTMLElement>('[role="listbox"]')!;
}
const idOf = (o: HTMLElement) => o.dataset.thing ?? null;

describe("the arrows in a list are the list's", () => {
  it("moves the selection from the picked option, and to the ends", () => {
    const box = list();
    const pick = vi.fn();
    expect(listArrow("ArrowDown", box, pick, idOf)).toBe(true);
    expect(pick).toHaveBeenLastCalledWith("c");
    expect(listArrow("ArrowDown", box, pick, idOf)).toBe(true);
    expect(pick).toHaveBeenLastCalledWith("c");
    listArrow("Home", box, pick, idOf);
    expect(pick).toHaveBeenLastCalledWith("a");
    listArrow("ArrowUp", box, pick, idOf);
    expect(pick).toHaveBeenLastCalledWith("a");
    listArrow("End", box, pick, idOf);
    expect(pick).toHaveBeenLastCalledWith("c");
  });

  it("keeps Left and Right from the game, and leaves other keys alone", () => {
    const box = list();
    const pick = vi.fn();
    expect(listArrow("ArrowLeft", box, pick, idOf)).toBe(true);
    expect(listArrow("ArrowRight", box, pick, idOf)).toBe(true);
    expect(listArrow("a", box, pick, idOf)).toBe(false);
    expect(pick).not.toHaveBeenCalled();
  });

  it("knows a list from the game", () => {
    list();
    expect(inList(document.querySelector('[data-thing="a"]'))).toBe(true);
    expect(inList(document.getElementById("game"))).toBe(false);
    expect(inList(null)).toBe(false);
  });
});
