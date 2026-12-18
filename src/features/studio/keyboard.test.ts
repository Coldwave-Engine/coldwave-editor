import { describe, expect, it } from "vitest";
import type { EngineKeys } from "@/platform/ipc";
import { changedInputs, inputValues, isBound, keyLines, resolveKeys } from "./keyboard";

/** The names an engine gives, as `input.keys` lists them. */
const names = [
  ...["A", "D", "Q", "S", "W"].map((name) => ({ name, code: `Key${name}` })),
  ...["Left", "Right", "Up", "Down"].map((name) => ({ name, code: `Arrow${name}` })),
  { name: "Space", code: "Space" },
  { name: "1", code: "Digit1" },
];
const axis = (action: string, player: number, negative: string, positive: string) => ({
  action,
  player,
  key: null,
  negative,
  positive,
});
const button = (action: string, player: number, key: string) => ({
  action,
  player,
  key,
  negative: null,
  positive: null,
});
const answer = (...keys: EngineKeys["keys"]): EngineKeys => ({ keys, names, pointer: null });

const pong = resolveKeys(answer(axis("move", 0, "S", "W"), axis("move", 1, "Down", "Up"), button("serve", 0, "Space")));
const values = (...held: string[]) => [...inputValues(pong, new Set(held)).values()].map((v) => v.value);

describe("the key map", () => {
  it("is the engine's map with the engine's codes for its key names", () => {
    expect(pong).toEqual([
      { action: "move", player: 0, negative: "KeyS", positive: "KeyW" },
      { action: "move", player: 1, negative: "ArrowDown", positive: "ArrowUp" },
      { action: "serve", player: 0, key: "Space" },
    ]);
  });

  it("takes a name in either case, as the engine does", () => {
    expect(resolveKeys(answer(axis("move", 0, "s", "w"), button("serve", 0, "space")))).toEqual([
      { action: "move", player: 0, negative: "KeyS", positive: "KeyW" },
      { action: "serve", player: 0, key: "Space" },
    ]);
  });

  it("knows no key name of its own: one the engine does not list is left out", () => {
    // F5 and Backspace are real keys, but only the engine says which names a project can write.
    expect(resolveKeys(answer(button("save", 0, "F5"), axis("turn", 0, "Backspace", "D")))).toEqual([
      { action: "turn", player: 0, positive: "KeyD" },
    ]);
    expect(resolveKeys({ keys: [button("serve", 0, "Space")], names: [], pointer: null })).toEqual([]);
    expect(resolveKeys({ keys: [], names, pointer: null })).toEqual([]);
  });

  it("knows which keys the game uses, by their place on the keyboard", () => {
    // A French keyboard types "z" on the key with the code KeyW: the code decides.
    expect(["KeyW", "KeyS", "ArrowUp", "Space", "KeyQ", "ArrowLeft", "W"].map((k) => isBound(pong, k))).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});

describe("the key map as a person reads it", () => {
  it("is one line per player and action, with each key by the project's name and an axis as its two keys", () => {
    const map = answer(
      axis("move", 0, "S", "W"),
      axis("move", 0, "Down", "Up"),
      button("serve", 0, "Space"),
      button("serve", 0, "Space"),
      axis("move", 1, "Down", "Up"),
      { action: "aim", player: 0, key: null, negative: null, positive: "D" },
      { action: "none", player: 0, key: null, negative: null, positive: null },
    );
    expect(keyLines(map)).toEqual([
      { player: 0, action: "move", keys: ["S / W", "Down / Up"] },
      { player: 0, action: "serve", keys: ["Space"] },
      { player: 1, action: "move", keys: ["Down / Up"] },
      { player: 0, action: "aim", keys: ["D"] },
    ]);
    // A game aimed with the pointer has a line for where it is, after its keys.
    const aimed = { ...answer(button("fire", 0, "MouseLeft")), pointer: { player: 0, x: "aim_x", y: "aim_y" } };
    expect(keyLines(aimed)).toEqual([
      { player: 0, action: "fire", keys: ["MouseLeft"] },
      { player: 0, action: "aim_x aim_y", keys: [], pointer: true },
    ]);
  });
});

describe("input values", () => {
  it("takes a stick bound by its name at its own value, and a stick at rest as 0", () => {
    const map = resolveKeys({
      keys: [button("steer", 0, "PadLeftX"), axis("steer", 0, "A", "D")],
      names: [...names, { name: "PadLeftX", code: "PadLeftX" }],
      pointer: null,
    });
    const steer = (held: string[], sticks: [string, number][]) =>
      inputValues(map, new Set(held), new Map(sticks)).get("0:steer")?.value;
    expect(steer([], [["PadLeftX", -0.5]])).toBe(-0.5);
    expect(steer(["KeyD"], [["PadLeftX", 0.75]])).toBe(1);
    expect(steer(["KeyA"], [])).toBe(-1);
  });

  it("makes an axis of two keys and a button of one", () => {
    expect(values()).toEqual([0, 0, 0]);
    expect(values("KeyW")).toEqual([1, 0, 0]);
    expect(values("KeyS")).toEqual([-1, 0, 0]);
    expect(values("ArrowDown", "Space")).toEqual([0, -1, 1]);
  });

  it("lets two players hold their keys at once", () => {
    expect(values("KeyW", "ArrowDown")).toEqual([1, -1, 0]);
    expect(values("KeyS", "ArrowUp", "Space")).toEqual([-1, 1, 1]);
  });

  it("gives 0 when both keys of an axis are held", () => {
    expect(values("KeyW", "KeyS")).toEqual([0, 0, 0]);
    expect(values("KeyW", "KeyS", "ArrowUp")).toEqual([0, 1, 0]);
  });

  it("adds two bindings of one action without leaving -1 to 1", () => {
    const both = resolveKeys(
      answer(
        button("jump", 0, "Space"),
        button("jump", 0, "W"),
        axis("steer", 0, "A", "D"),
        axis("steer", 0, "Left", "Right"),
      ),
    );
    const v = (...held: string[]) => [...inputValues(both, new Set(held)).values()].map((x) => x.value);
    expect(v("Space", "KeyW", "KeyD", "ArrowRight")).toEqual([1, 1]);
    expect(v("KeyA", "ArrowRight")).toEqual([0, 0]);
  });

  it("reports only what changed since the last send", () => {
    const none = inputValues(pong, new Set());
    const w = inputValues(pong, new Set(["KeyW"]));
    expect(changedInputs(new Map(), none)).toEqual([]);
    expect(changedInputs(none, w)).toEqual([{ player: 0, action: "move", value: 1 }]);
    expect(changedInputs(w, w)).toEqual([]);
    expect(changedInputs(w, none)).toEqual([{ player: 0, action: "move", value: 0 }]);
  });
});
