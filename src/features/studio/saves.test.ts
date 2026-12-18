import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: { method: string; args: unknown[] }[] = [];
let answer: (method: string, args: unknown[]) => unknown = () => "{}";

vi.mock("@/platform/ipc", () => ({
  call: async (got: Promise<unknown>) => got,
  commands: new Proxy(
    {},
    {
      get:
        (_, method: string) =>
        async (...args: unknown[]) => {
          sent.push({ method, args });
          const said = answer(method, args);
          if (said instanceof Error) throw said;
          return said;
        },
    },
  ),
}));

import {
  changedKey,
  clearSave,
  parseSaveValue,
  pathText,
  readSaves,
  saveRows,
  setSaveValue,
  undoClear,
  useSaves,
  withValue,
} from "./saves";

const TALLY = {
  step: 0,
  place: null,
  slots: { profile: { best: 12, launches: 3 }, settings: { keys: ["Space", "M"], loud: false } },
};

beforeEach(() => {
  sent.length = 0;
  useSaves.setState({ saves: null, problem: null, older: false, changed: [], cleared: {}, told: null });
  answer = () => JSON.stringify(TALLY);
});

describe("the game's saves", () => {
  it("are a row a value, lists counted from 1 as a script counts them", () => {
    const rows = saveRows(TALLY.slots.settings);
    expect(rows.map((row) => [pathText(row.path), row.value])).toEqual([
      ["keys[1]", "Space"],
      ["keys[2]", "M"],
      ["loud", false],
    ]);
    expect(saveRows({ a: { b: { c: 1 } } }).map((row) => pathText(row.path))).toEqual(["a.b.c"]);
  });

  it("change one value and keep the rest of the slot", () => {
    expect(withValue(TALLY.slots.settings, ["keys", 1], "N")).toEqual({ keys: ["Space", "N"], loud: false });
    expect(withValue(TALLY.slots.profile, ["best"], 20)).toEqual({ best: 20, launches: 3 });
  });

  it("read typed text as the kind of value it replaces", () => {
    expect(parseSaveValue(" 41.5 ", 12)).toBe(41.5);
    expect(parseSaveValue("many", 12)).toBeNull();
    expect(parseSaveValue("", 12)).toBeNull();
    expect(parseSaveValue("true", false)).toBe(true);
    expect(parseSaveValue("12", "Space")).toBe("12");
  });

  it("are the engine's answer, before and after a change", async () => {
    await readSaves();
    expect(sent[0]).toEqual({ method: "engineRead", args: ["save.list", "{}"] });
    expect(useSaves.getState().saves?.slots.profile?.best).toBe(12);
    answer = () => JSON.stringify({ ...TALLY, slots: { ...TALLY.slots, profile: { best: 20, launches: 3 } } });
    expect(await setSaveValue("profile", ["best"], 20)).toBe(true);
    expect(sent[1]).toEqual({ method: "engineSaveSet", args: ["profile", '{"best":20,"launches":3}'] });
    expect(useSaves.getState().saves?.slots.profile?.best).toBe(20);
    answer = () => JSON.stringify({ ...TALLY, slots: {} });
    await clearSave("settings");
    expect(sent[2]).toEqual({ method: "engineSaveSet", args: ["settings", null] });
    expect(useSaves.getState().saves?.slots).toEqual({});
  });

  it("say the engine's refusal, and an engine without saves is older", async () => {
    await readSaves();
    answer = () => new Error("E0450: the save was not kept");
    expect(await setSaveValue("profile", ["best"], 1)).toBe(false);
    expect(useSaves.getState().problem).toContain("E0450");
    expect(useSaves.getState().saves?.slots.profile?.best).toBe(12);
    answer = () => new Error("E0412: no such command: save.list");
    await readSaves();
    expect(useSaves.getState()).toMatchObject({ saves: null, older: true });
  });

  it("mark a value changed here, and put an emptied slot back through the engine", async () => {
    await readSaves();
    answer = () => JSON.stringify({ ...TALLY, slots: { ...TALLY.slots, profile: { best: 20, launches: 3 } } });
    await setSaveValue("profile", ["best"], 20);
    expect(useSaves.getState().changed).toEqual([changedKey("profile", ["best"])]);
    expect(useSaves.getState().told).toMatchObject({ kind: "set", slot: "profile", key: "best", value: "20" });
    // Emptied: the engine no longer lists it, and what it held is kept for Undo.
    answer = () => JSON.stringify({ ...TALLY, slots: { profile: { best: 20, launches: 3 } } });
    await clearSave("settings");
    expect(useSaves.getState().cleared).toEqual({ settings: TALLY.slots.settings });
    expect(useSaves.getState().told).toMatchObject({ kind: "emptied", slot: "settings" });
    answer = () => JSON.stringify(TALLY);
    expect(await undoClear("settings")).toBe(true);
    expect(sent.at(-1)).toEqual({
      method: "engineSaveSet",
      args: ["settings", JSON.stringify(TALLY.slots.settings)],
    });
    expect(useSaves.getState().cleared).toEqual({});
    expect(useSaves.getState().told).toMatchObject({ kind: "back", slot: "settings" });
  });
});
