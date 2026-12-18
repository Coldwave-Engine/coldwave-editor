/**
 * The empty editor's list of shortcuts keeps the look it had: the words at the editor's own
 * size, each set to the right of its keys, the two in columns, the list in the middle of the
 * pane. Upstream draws a larger list set from the left; this build does not take it.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/workbench/EditorArea.module.css", "utf8");
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};

it("sets the list in the middle of the pane, at the size of the words around it", () => {
  const empty = rule(".empty");
  expect(empty).toContain("justify-content: center");
  expect(empty).not.toContain("font-size");
});

it("sets each action to the right of its keys, in two columns", () => {
  expect(rule(".hints")).toContain("grid-template-columns: auto auto");
  expect(rule(".hint")).toContain("display: contents");
  expect(rule(".hint dt")).toContain("text-align: right");
});
