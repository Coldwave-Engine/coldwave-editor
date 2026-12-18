/**
 * The kit's rules for Settings (kit.css, "Settings, in its own window …") find it by two marks of
 * upstream's: the tree of pages, named "Settings pages" as written, and the class of a group page's
 * list of pages. An import that renames either would leave Settings in upstream's red, or its
 * group pages 32 in, without a word: this says so first.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the marks the kit finds Settings by", () => {
  it("are still upstream's", () => {
    expect(read("src/features/settings/dialog/SettingsDialog.tsx")).toContain('aria-label="Settings pages"');
    expect(read("src/features/settings/dialog/SettingsDialog.module.css")).toMatch(/^\.groupLinks \{/m);
    const kit = read("src/styles/kit.css");
    expect(kit).toContain('[aria-label="Settings pages"]');
    expect(kit).toContain('[class*="_groupLinks_"]');
  });
});
