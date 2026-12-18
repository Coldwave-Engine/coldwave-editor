/**
 * The fork's look has rules a machine can read: no decoration that carries no meaning.
 * This scans the styles of the features the fork owns.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FOLDERS = ["src/features/studio", "src/features/start"];
const sheets = FOLDERS.flatMap((folder) =>
  readdirSync(folder)
    .filter((name) => name.endsWith(".css"))
    .map((name) => ({ file: `${folder}/${name}`, css: readFileSync(`${folder}/${name}`, "utf8") })),
);

/** `file:line` of every declaration that matches. */
function uses(pattern: RegExp): string[] {
  return sheets.flatMap(({ file, css }) =>
    css
      .split("\n")
      .map((line, at) => (pattern.test(line) ? `${file}:${at + 1}  ${line.trim()}` : null))
      .filter((hit): hit is string => hit !== null),
  );
}

describe("the look of the fork's features", () => {
  it("reads some styles", () => {
    expect(sheets.length).toBeGreaterThan(1);
  });

  it("draws no accent stripe on a row or a card", () => {
    expect(uses(/box-shadow:[^;]*\binset\b/)).toEqual([]);
    expect(uses(/border-(left|inline-start):[^;]*var\(--(accent|danger|ok|warn)/)).toEqual([]);
  });

  it("writes labels in normal case, with normal spacing", () => {
    expect(uses(/text-transform:\s*uppercase/)).toEqual([]);
    expect(uses(/letter-spacing:\s*0?\.[0-9]+em/)).toEqual([]);
  });

  it("has no glow and no gradient", () => {
    expect(uses(/(linear|radial|conic)-gradient\(/)).toEqual([]);
    expect(uses(/text-shadow:/)).toEqual([]);
    expect(uses(/filter:[^;]*drop-shadow/)).toEqual([]);
  });

  it("makes nothing a pill", () => {
    expect(uses(/border-radius:\s*(999|9999|100)px/)).toEqual([]);
  });
});

/** Source of the fork's features, tests left out. */
const sources = FOLDERS.flatMap((folder) =>
  readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."))
    .map((name) => ({ file: `${folder}/${name}`, text: readFileSync(`${folder}/${name}`, "utf8") })),
);

describe("one composer", () => {
  it("has no second place to write to an agent", () => {
    // A field of several lines is a place to write. The fork has two, and neither sends
    // to an agent by itself: a text value of a thing, and the home's description of a game,
    // which makes the project and puts the words in upstream's composer.
    const fields = sources.flatMap(({ file, text }) => (text.match(/<textarea/g) ?? []).map(() => file));
    expect(fields.sort()).toEqual(["src/features/start/StartComposer.tsx", "src/features/studio/InspectorField.tsx"]);
    const forms = sources.filter(({ text }) => /<form\b/.test(text)).map(({ file }) => file);
    expect(forms.sort()).toEqual(["src/features/start/NamePanel.tsx"]);
  });

  it("starts no agent itself: words go to upstream's composer by its action", () => {
    // Asking which agents are installed is not starting one.
    const direct = sources
      .filter(({ text }) => /commands\.agent(?!Providers\b)[A-Z]\w*\(/.test(text))
      .map(({ file }) => file);
    expect(direct).toEqual([]);
    const handing = sources.filter(({ text }) => text.includes('"agents.newTaskWithContext"')).map(({ file }) => file);
    expect(handing.sort()).toEqual(["src/features/start/model.ts", "src/features/studio/actions.ts"]);
  });
});
