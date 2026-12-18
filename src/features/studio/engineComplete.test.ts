import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";

const engine = vi.hoisted(() => ({ asked: [] as Record<string, unknown>[], refuse: null as string | null }));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineRead: (method: string, params: string) => {
      const asked = JSON.parse(params) as Record<string, unknown>;
      engine.asked.push({ method, ...asked });
      if (engine.refuse) return Promise.reject(new Error(engine.refuse));
      // As the engine answers inside `find("pl`: the things of the scene that begin so.
      const line = String(asked.source).split("\n")[Number(asked.line) - 1]!;
      const quote = line.slice(0, Number(asked.column) - 1).lastIndexOf('"');
      const items =
        quote < 0 ? [] : [{ label: "player", kind: "thing", detail: "", about: "A thing of the scene, by its name." }];
      return Promise.resolve(JSON.stringify({ from: quote + 2, items, read: "text", columns: "utf16" }));
    },
  },
  call: <T>(result: Promise<T>) => result,
}));

import { engineSpot, forgetEngineCompletes, withEngine } from "./engineComplete";
import { resetStudio, useStudio } from "./store";

const PATH = "/games/hero/main.luau";

/** The list at the end of `text`, with `local` the editor's own. */
function at(text: string, local: CompletionResult | null = null) {
  const state = EditorState.create({ doc: text });
  return withEngine(PATH, new CompletionContext(state, text.length, false), local);
}

beforeEach(() => {
  resetStudio();
  useStudio.setState({ phase: "ready" });
  engine.asked = [];
  engine.refuse = null;
  forgetEngineCompletes();
});

describe("the engine's names inside a script's strings", () => {
  it("are asked of the buffer at the place, in lines and UTF-16 columns from 1, and replace what was half typed", async () => {
    const text = '-- the hero\nlocal hero = find("pl';
    const got = (await at(text))!;
    expect(engine.asked).toEqual([{ method: "script.complete", file: PATH, source: text, line: 2, column: 22 }]);
    // From the name's start, after the quote.
    expect(got.from).toBe(text.indexOf('"') + 1);
    expect(got.options.map((o) => [o.label, o.type])).toEqual([["player", "variable"]]);
  });

  it("come first, with the editor's own after them, each name once", async () => {
    const text = 'local hero = find("pl';
    const from = text.indexOf('"') + 1;
    const local = { from, options: [{ label: "player" }, { label: "platform" }] };
    const got = (await at(text, local))!;
    expect(got.options.map((o) => o.label)).toEqual(["player", "platform"]);
  });

  it("are not asked outside a string, and an engine that does not answer leaves the editor's own", async () => {
    const local = { from: 6, options: [{ label: "find" }] };
    expect(await at("local fi", local)).toBe(local);
    expect(engine.asked).toEqual([]);
    engine.refuse = 'E0412: there is no command or method named "script.complete".';
    expect(await at('find("pl', local)).toBe(local);
    // Not asked again of that engine.
    engine.refuse = null;
    expect(await at('find("pl', local)).toBe(local);
    expect(engine.asked).toHaveLength(1);
  });

  it("know a string or tuning when they see one", () => {
    expect(engineSpot('get(hero, "Tr')).toBe(true);
    expect(engineSpot("get(hero, 'Tr")).toBe(true);
    expect(engineSpot('get(hero, "Transform", ')).toBe(false);
    expect(engineSpot("local s = tuning.sp")).toBe(true);
    expect(engineSpot("local s = speed")).toBe(false);
  });
});
