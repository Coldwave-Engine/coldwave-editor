/**
 * What the Things list asks of each thing each time it is drawn, counted: a game of 100,000
 * things listed page by page draws the list again for each page, so a pass that looks at every
 * thing again for each thing, or a mark that is worked out for each thing although nothing is on
 * trial, made the list whole 25 to 30 s after the game opened (round ten: 19 s of 28 in
 * `thingsOnTrial`, which copied its list of a file's things once a thing).
 */
import { describe, expect, it } from "vitest";
import type { Row } from "./groups";
import { byKind, type Kind } from "./kinds";
import { nestByParent } from "./thingTree";
import { diffLines, thingsOnTrial } from "./trialFiles";

const MANY = 100_000;

/** `n` things written one after another in `scene.toml`, each read counted by what is read. */
function counted(n: number) {
  const reads = { file: 0, line: 0, name: 0, parent: 0 };
  const things = Array.from({ length: n }, (_, i) => {
    const thing = { id: `e${i}.0`, name: `th_${i}`, parent: null, file: "scene.toml", line: 1 + i * 3 };
    return new Proxy(thing, {
      get(target, key) {
        if (typeof key === "string" && key in reads) reads[key as keyof typeof reads]++;
        return Reflect.get(target, key);
      },
    });
  });
  return { things, reads };
}

describe("the Things list's passes over a large game", () => {
  it("look at no thing for the trial's marks when no file is on trial, and at each once when one is", () => {
    const { things, reads } = counted(MANY);
    expect(thingsOnTrial(things, {})).toEqual(new Set());
    expect(thingsOnTrial(things, { "scene.toml": null })).toEqual(new Set());
    expect(reads.file + reads.line).toBe(0);
    // A line put in under the thing written last: that one is marked, each thing looked at once.
    const before = Array.from({ length: 3 }, (_, i) => `[t${i}]\nx = ${i}\n`).join("\n");
    const lines = diffLines(before, `${before}y = 1\n`);
    const one = counted(3);
    expect(thingsOnTrial(one.things, { "scene.toml": lines })).toEqual(new Set(["e2.0"]));
    const marked = thingsOnTrial(things, { "scene.toml": diffLines("a\n", "a\nb\n") });
    expect(marked).toEqual(new Set(["e0.0"]));
    expect([reads.file, reads.line]).toEqual([MANY, MANY]);
  });

  it("ask each row's kind once, not once a kind", () => {
    const rows: Row[] = Array.from({ length: MANY }, (_, i) => ({ kind: "thing", id: `e${i}.0`, label: `th_${i}` }));
    let asked = 0;
    const kindOf = (id: string): Kind => (asked++, Number(id.slice(1, -2)) % 2 ? "Sprite" : "Rect");
    const kinds = byKind(rows, kindOf);
    expect(kinds.map((k) => [k.kind, k.count])).toEqual([
      ["Sprite", MANY / 2],
      ["Rect", MANY / 2],
    ]);
    expect(asked).toBe(MANY);
  });

  it("index no thing by its name for nesting when no thing is under another", () => {
    const { things, reads } = counted(MANY);
    const rows: Row[] = things.slice(0, 3).map((t) => ({ kind: "thing", id: t.id, label: t.name }));
    reads.name = 0;
    const nested = nestByParent(rows, things);
    expect(nested.rows).toEqual(rows);
    expect(nested.under.size).toBe(0);
    expect(reads.name).toBe(0);
    expect(reads.parent).toBeLessThanOrEqual(MANY);
  });
});
