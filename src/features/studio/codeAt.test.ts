import { describe, expect, it } from "vitest";
import { fieldUses, hunkAt, tuningLines, tuningNames, whyAt, writtenFields, wroteByLine } from "./codeAt";

describe("what a place in a script is about", () => {
  it("finds the tuning numbers a line names, not in a comment", () => {
    const line = "x += tuning.speed * dt -- tuning.jump is not read here";
    expect(tuningNames(line)).toEqual([{ name: "speed", from: 5, to: 17 }]);
    expect(tuningNames('local s = "tuning.speed" -- a string')).toEqual([{ name: "speed", from: 11, to: 23 }]);
  });

  it("finds the fields a line reads and writes, with the call's stretch", () => {
    const line = '    set(player, "Transform", "x", get(player, "Transform", "x") + 1)';
    const uses = fieldUses(line);
    expect(uses.map((u) => [u.write, u.component, u.field])).toEqual([
      [true, "Transform", "x"],
      [false, "Transform", "x"],
    ]);
    expect(line.slice(uses[0]!.from, uses[0]!.to)).toBe('set(player, "Transform", "x"');
  });

  it("reads the project file's [tuning] numbers with the stretch of each value", () => {
    const text = 'scene = "a.toml"\n[tuning]\nspeed = 48 # across\njump = { value = 280, min = 1 }\n[window]\nw = 3\n';
    const lines = tuningLines(text);
    expect([...lines.keys()]).toEqual([3, 4]);
    expect(lines.get(3)).toEqual({ name: "speed", from: 8, to: 10 });
    const jump = lines.get(4)!;
    expect("jump = { value = 280, min = 1 }".slice(jump.from, jump.to)).toBe("280");
  });

  it("asks Why? of what the caret is on, else of the line's first", () => {
    const line = 'set(p, "Player", "vy", tuning.jump)';
    expect(whyAt(line, 25)).toEqual({ kind: "tuning", name: "jump" });
    expect(whyAt(line, 2)).toEqual({ kind: "value", component: "Player", field: "vy" });
    expect(whyAt("  vy -= tuning.gravity * dt", 0)).toEqual({ kind: "tuning", name: "gravity" });
    expect(whyAt("local x = 1", 3)).toEqual({ kind: "nothing" });
    expect(whyAt("speed = 48", 9, { name: "speed", from: 8, to: 10 })).toEqual({ kind: "tuning", name: "speed" });
  });

  it("finds the change on trial a line stands in", () => {
    const put = { at: 4, added: 2, was: 4, removed: ["a"] };
    const taken = { at: 9, added: 0, was: 9, removed: ["b"] };
    expect(hunkAt([put, taken], 3)).toBeNull();
    expect(hunkAt([put, taken], 4)).toBe(put);
    expect(hunkAt([put, taken], 5)).toBe(put);
    expect(hunkAt([put, taken], 6)).toBeNull();
    expect(hunkAt([put, taken], 9)).toBe(taken);
  });

  it("says what each line last wrote, only where the line names that field", () => {
    const text = [
      "local function move(p)",
      '  set(p, "Transform", "x", x)',
      '  set(p, "Player", "vy", vy)',
      "end",
    ].join("\n");
    expect(writtenFields(text)).toEqual([
      { component: "Transform", field: "x" },
      { component: "Player", field: "vy" },
    ]);
    const wrote = wroteByLine("demo.luau", text, [
      { component: "Transform", field: "x", file: "demo.luau", line: 2, value: "412.5" },
      { component: "Player", field: "vy", file: "demo.luau", line: 3, value: "-312" },
      // Another file's line, a line that does not write the field, and a line out of the text.
      { component: "Transform", field: "y", file: "demo.toml", line: 2, value: "1" },
      { component: "Transform", field: "y", file: "demo.luau", line: 2, value: "1" },
      { component: "Transform", field: "x", file: "demo.luau", line: 40, value: "1" },
    ]);
    expect([...wrote.entries()]).toEqual([
      [2, [{ field: "x", value: "412.5" }]],
      [3, [{ field: "vy", value: "-312" }]],
    ]);
  });
});
