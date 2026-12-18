/**
 * A stylesheet module imported for its rules alone (`import "./X.module.css"`) is left out of the
 * production build when no file uses a class of it: the build sees a module with nothing used
 * and drops it, its rules with it, while the development server still injects them. So the
 * code text's look (12 on 18) and the narrow window's folds were in every browser test and
 * never in the app. A sheet of rules alone is a plain `.css` file, which the build keeps.
 */
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("stylesheets the production build keeps", () => {
  const files = sources(SRC).map((path) => ({ path, text: readFileSync(path, "utf8") }));
  /** The sheets some file uses a class of: `import name from "…/X.module.css"`. */
  const bound = new Set(
    files.flatMap(({ text }) =>
      [...text.matchAll(/^import\s+\w+\s+from\s+"[^"]*?([\w.-]+\.module\.css)";/gm)].map((m) => m[1]!),
    ),
  );

  it("imports a stylesheet module for its rules alone only when another file uses its classes", () => {
    const dropped = files.flatMap(({ path, text }) =>
      [...text.matchAll(/^import\s+"[^"]*?([\w.-]+\.module\.css)";/gm)]
        .filter((m) => !bound.has(m[1]!))
        .map((m) => `${basename(path)}: ${m[1]}`),
    );
    expect(dropped).toEqual([]);
  });

  it("finds the imports it looks for", () => {
    // The code text's look and the narrow window's are plain sheets, imported for their rules.
    const plain = files.filter(({ text }) => /^import\s+"\.\/(CodeText|Narrow)\.css";/m.test(text));
    expect(plain.map(({ path }) => basename(path)).sort()).toEqual(["layout.ts", "narrow.ts"]);
    expect(bound.has("CodeGame.module.css")).toBe(true);
  });
});
