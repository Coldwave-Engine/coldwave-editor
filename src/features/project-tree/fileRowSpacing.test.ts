/**
 * A file row keeps the spacing it had: its icon, its name and what follows the name are 5
 * apart. Upstream sets them 4 apart; the rule that puts 5 back is the last word on both,
 * so it has to stay after upstream's own rules in the stylesheet.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/features/project-tree/ProjectView.module.css", "utf8");

it("sets a row's icon, name and what follows the name 5 apart, after every other rule for them", () => {
  const head = "\n.content,\n.labelGroup {";
  const ours = css.lastIndexOf(`${head}\n  gap: 5px;\n}`);
  expect(ours).toBeGreaterThan(0);
  for (const selector of ["\n.content {", "\n.labelGroup {"]) {
    expect(css.slice(0, ours), selector).toContain(selector);
    expect(css.indexOf(selector, ours + head.length), selector).toBe(-1);
  }
});
