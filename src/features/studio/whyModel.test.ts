import { describe, expect, it } from "vitest";
import type { EnginePlaced, EngineWriter } from "@/platform/ipc";
import { earlier, placer, ran, standing, stepOf, whereOf, whereText, whyTask, writerOf } from "./whyModel";

const writer = (over: Partial<EngineWriter>): EngineWriter => ({
  kind: "scene",
  file: null,
  line: null,
  function: null,
  callers: [],
  system: null,
  who: null,
  agent: null,
  first: null,
  last: null,
  writes: null,
  old: null,
  new: null,
  ...over,
});
const script = writer({
  kind: "script",
  file: "lib/kit.luau",
  line: 84,
  function: "push",
  callers: [{ file: "main.luau", line: 140, function: "step" }],
  first: 430,
  last: 444,
  writes: 15,
  old: { kind: "number", value: 300 },
  new: { kind: "number", value: 312.5 },
});

describe("why a value is so", () => {
  it("names a line by its file's own name, and only when there is a line", () => {
    expect(whereText(whereOf(script)!)).toBe("kit.luau:84");
    expect(whereOf(writer({ kind: "system", system: "physics" }))).toBeNull();
    expect(whereOf(writer({ file: "room.toml", line: null }))).toBeNull();
  });

  it("leads back to the step a run of writes began; nowhere for a value nobody wrote", () => {
    expect(stepOf(script)).toBe(430);
    expect(ran(script)).toBe(true);
    expect(ran(writer({ first: 0, last: 0, writes: 1 }))).toBe(false);
    expect(stepOf(writer({ kind: "default" }))).toBeNull();
    expect(stepOf(writer({ kind: "unknown", first: 3 }))).toBeNull();
  });

  it("explains a drawn thing by the value of its place written last, a script's before the scene's", () => {
    const placed = (field: string, w: EngineWriter): EnginePlaced => ({
      component: "Transform",
      field,
      value: null,
      writer: w,
    });
    const scene = writer({ kind: "scene", file: "room.toml", line: 4, first: 0, last: 0 });
    expect(placer({ placed: [placed("x", scene), placed("y", script)] })?.field).toBe("y");
    expect(
      placer({ placed: [placed("x", scene), placed("y", writer({ kind: "system", first: 0, last: 0 }))] })?.field,
    ).toBe("y");
    expect(placer({ placed: [placed("x", scene), placed("y", scene)] })?.field).toBe("x");
    expect(placer({ placed: [] })).toBeNull();
  });

  it("names the line that wrote before a system took over, and none when a line wrote last", () => {
    const physics = writer({ kind: "system", system: "physics", first: 151, last: 198, writes: 48 });
    const scene = writer({ file: "room.toml", line: 4, first: 0 });
    expect(earlier(physics, [script, physics, scene])).toBe(script);
    expect(earlier(script, [scene])).toBeNull();
    expect(earlier(physics, [])).toBeNull();
  });

  it("tells the agent the chain in words, with what is not known", () => {
    const physics = writer({
      kind: "system",
      system: "physics",
      first: 151,
      last: 198,
      writes: 48,
      old: { kind: "number", value: 64 },
    });
    const scene = writer({ file: "room.toml", line: 4, first: 0, last: 0, writes: 1 });
    expect(
      whyTask({
        label: "crate",
        what: "Transform.y is 24",
        writer: physics,
        history: [script, scene],
        made: scene,
        step: 300,
        since: 200,
        whole: false,
      }),
    ).toBe(
      [
        "Why Transform.y is 24 on crate, at step 300 of the running game.",
        "Written last by: the engine's physics system, steps 151 to 198, 48 writes, was 64",
        "Written before that by:",
        "  lib/kit.luau, line 84 (push), steps 430 to 444, 15 writes, was 300",
        "  the scene file room.toml, line 4, step 0",
        "Made by: the scene file room.toml, line 4, step 0",
        "Writes are known only since step 200.",
      ].join("\n"),
    );
    expect(
      whyTask({
        label: "crate",
        what: "Transform.x is 312.5",
        writer: script,
        history: [],
        made: null,
        step: 444,
        since: null,
        whole: true,
      }),
    ).toBe(
      [
        "Why Transform.x is 312.5 on crate, at step 444 of the running game.",
        "Written last by: lib/kit.luau, line 84 (push), steps 430 to 444, 15 writes, was 300",
        "Called by:",
        "  step (main.luau, line 140)",
      ].join("\n"),
    );
  });
});

describe("who wrote a value, as the Why? card says it", () => {
  it("a script's line, at the step it wrote last, with the function it is in", () => {
    expect(writerOf(script)).toEqual({ kind: "line", file: "lib/kit.luau", line: 84, step: 444, fn: "push" });
    // At a script's top level there is no function to name.
    expect(writerOf({ ...script, function: null })).toMatchObject({ kind: "line", fn: null });
  });

  it("a scene file's line, with no function and no words of the editor's", () => {
    expect(writerOf(writer({ kind: "scene", file: "demo.toml", line: 5, first: 0, last: 0 }))).toEqual({
      kind: "line",
      file: "demo.toml",
      line: 5,
      step: 0,
      fn: null,
    });
  });

  it("one of the engine's systems by its name, then the step: never a step before a name", () => {
    expect(writerOf(writer({ kind: "system", system: "physics", first: 140, last: 164 }))).toEqual({
      kind: "system",
      name: "physics",
      step: 164,
    });
  });

  it("a value set by hand through the editor is yours; an agent's is the agent's, by its name", () => {
    expect(writerOf(writer({ kind: "client", who: "You", agent: false, first: 90, last: 90 }))).toEqual({
      kind: "you",
      step: 90,
    });
    expect(writerOf(writer({ kind: "client", who: "Claude", agent: true, first: 90, last: 91 }))).toEqual({
      kind: "hand",
      name: "Claude",
      step: 91,
    });
    // A tool that named itself, not an agent: its name, never the person's.
    expect(writerOf(writer({ kind: "client", who: "frost test", agent: false, last: 4 }))).toEqual({
      kind: "hand",
      name: "frost test",
      step: 4,
    });
    // A connection that gave no name: the editor's, which is true, not "you", which may not be.
    expect(writerOf(writer({ kind: "client", who: "a client", agent: false, last: 4 }))).toEqual({
      kind: "editor",
      step: 4,
    });
    expect(writerOf(writer({ kind: "client", last: 4 }))).toEqual({ kind: "editor", step: 4 });
  });

  it("the engine itself, nobody, or not known", () => {
    expect(writerOf(writer({ kind: "engine", first: 3, last: 3 }))).toEqual({ kind: "engine", step: 3 });
    expect(writerOf(writer({ kind: "default" }))).toEqual({ kind: "nothing" });
    expect(writerOf(writer({ kind: "unknown" }))).toEqual({ kind: "unknown" });
    // A system the engine does not name is the engine's.
    expect(writerOf(writer({ kind: "system", system: null, last: 7 }))).toEqual({ kind: "engine", step: 7 });
  });
});

describe("a value set by hand and taken back", () => {
  // As engine r185 answers `blame.value` of a place set to 140 and back to the file's 120: the
  // taking back is one more write by the same hand, over the 140.
  const n = (value: number) => ({ kind: "number" as const, value });
  const hand = (old: number, to: number) =>
    writer({ kind: "client", who: "You", agent: false, first: 0, last: 0, writes: 1, old: n(old), new: n(to) });
  const file = writer({
    kind: "scene",
    file: "room1.toml",
    line: 64,
    first: 0,
    last: 0,
    writes: 1,
    old: n(0),
    new: n(120),
  });

  it("is the file's again: the writer is the file's line, and the undone value is nowhere before it", () => {
    const said = standing({ writer: hand(140, 120), history: [hand(140, 120), hand(120, 140), file] });
    expect(said.writer).toBe(file);
    expect(said.history).toEqual([file]);
  });

  it("goes back to the hand's own earlier write when only the last of two was taken back", () => {
    const first = hand(120, 130);
    const said = standing({ writer: hand(140, 130), history: [hand(140, 130), hand(130, 140), first, file] });
    expect(said.writer).toBe(first);
    expect(said.history).toEqual([first, file]);
  });

  it("is not known when the engine kept nothing under the set and its taking back: never the undone value", () => {
    const said = standing({ writer: hand(140, 120), history: [hand(140, 120), hand(120, 140)] });
    expect(said.writer.kind).toBe("unknown");
    expect(said.writer.old).toBeNull();
    expect(said.writer.new).toEqual(n(120));
    expect(said.history).toEqual([]);
  });

  it("leaves a value that stands as a hand set it, and another hand's write over a person's", () => {
    const set = { writer: hand(120, 140), history: [hand(120, 140), file] };
    expect(standing(set)).toBe(set);
    // Another hand's write over a person's is not a taking back.
    const agent = { ...hand(140, 120), who: "Mender", agent: true };
    const other = { writer: agent, history: [agent, hand(120, 140), file] };
    expect(standing(other)).toBe(other);
  });
});
