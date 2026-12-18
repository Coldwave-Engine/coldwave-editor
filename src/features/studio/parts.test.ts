import { describe, expect, it } from "vitest";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import { readFileSync } from "node:fs";
import { inOurWords, namesOf, partMark, partsToAdd } from "./parts";
import type { TrialDecision } from "./trial";

const part = (name: string, declared = false): EngineComponent =>
  ({ name, fields: [], declared: declared ? { file: "game.toml", line: 11 } : null }) as EngineComponent;
const has = (...names: string[]): EngineComponentValues[] => names.map((component) => ({ component, fields: [] }));

describe("the parts a thing can be given", () => {
  const listed = [
    part("Transform"),
    part("Rect"),
    part("Opacity"),
    part("Tween"),
    part("Player", true),
    part("Note", true),
  ];

  it("are the ones it lacks, the game's own apart from the engine's", () => {
    expect(partsToAdd(listed, has("Transform", "Rect", "Player"))).toEqual({ own: ["Note"], engine: ["Opacity"] });
  });

  it("leave out a Tween: it moves the thing its slot names, not the one it is on", () => {
    expect(partsToAdd(listed, has("Transform")).engine).toEqual(["Rect", "Opacity"]);
  });
});

describe("the engine's sentences, as the editor shows them", () => {
  it("say thing for entity, and a named thing by its name", () => {
    expect(inOurWords("Makes the entity the camera")).toBe("Makes the thing the camera");
    expect(inOurWords("Changes one number of an entity to another value")).toBe(
      "Changes one number of a thing to another value",
    );
    expect(inOurWords("E1111: the `Joint` of entity player is on an entity with no `Collider`")).toBe(
      "E1111: the `Joint` of player is on a thing with no `Collider`",
    );
    expect(inOurWords("the entity e3.0 has no `Rect`; entity e12.4 neither")).toBe(
      "a thing with no name has no `Rect`; a thing with no name neither",
    );
    expect(inOurWords("joins the entity `Joint.from` names to the entity `Joint.to` names")).toBe(
      "joins the thing `Joint.from` names to the thing `Joint.to` names",
    );
    expect(inOurWords("Entities that move; the entity's text; entity with no name")).toBe(
      "Things that move; the thing's text; thing with no name",
    );
    // Only the whole word: a name that holds it stays.
    expect(inOurWords("`entity_count` and Identity")).toBe("`entity_count` and Identity");
  });

  it("never say entity, in anything the engine was recorded saying", () => {
    for (const file of ["parts.json", "parts-remade.json"]) {
      const said = JSON.parse(readFileSync(`e2e/fixtures/studio/${file}`, "utf8")) as {
        components: { about?: string | null }[];
        refused: string;
      };
      for (const text of [...said.components.map((c) => c.about ?? ""), said.refused]) {
        expect(inOurWords(text).replace(/`[^`]*`/g, "")).not.toMatch(/\bentit/i);
      }
    }
  });
});

describe("the rail's words for a part", () => {
  const decision = (kind: TrialDecision["kind"], what?: TrialDecision["what"]): TrialDecision => ({
    id: 1,
    step: 40,
    at: 0,
    kind,
    files: ["player", "Opacity", "demo.toml"],
    ...(what ? { what } : null),
  });

  it("name the thing and the part, and what undo and redo did", () => {
    expect(partMark(decision("partAdded"))).toBe("Added Opacity to player");
    expect(partMark(decision("partRemoved"))).toBe("Removed Opacity from player");
    expect(partMark(decision("thingBack", "partAdded"))).toBe("Undone: Add Opacity to player");
    expect(partMark(decision("thingAgain", "partRemoved"))).toBe("Redone: Remove Opacity from player");
  });

  it("name a thing made by hand, and count the names before the files", () => {
    const made = { id: 2, step: 40, at: 0, kind: "added", files: ["thing_2", "demo.toml"] } as TrialDecision;
    expect(partMark(made)).toBe("Added thing_2");
    expect(partMark({ ...made, kind: "thingBack", what: "added" })).toBe("Undone: Add thing_2");
    expect(namesOf(made)).toBe(1);
    expect(namesOf(decision("partAdded"))).toBe(2);
    expect(namesOf(decision("thingAgain", "partRemoved"))).toBe(2);
    expect(namesOf(decision("kept"))).toBe(0);
  });

  it("say nothing of any other mark", () => {
    expect(partMark(decision("removed"))).toBeNull();
    expect(partMark(decision("thingBack", "copied"))).toBeNull();
    expect(partMark(decision("kept"))).toBeNull();
  });
});
