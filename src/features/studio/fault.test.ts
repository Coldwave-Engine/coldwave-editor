import { expect, test } from "vitest";
import { faultSpan, firstSentence, partsOf, quotedNames } from "./fault";

const E0103 =
  "entity `player` uses component `Playr`, which is not declared. Declared components: Player, Solid, Sprite.";

test("the engine's first sentence is apart from the rest, and a stop inside a quoted name ends nothing", () => {
  expect(firstSentence(E0103)).toEqual([
    "entity `player` uses component `Playr`, which is not declared.",
    "Declared components: Player, Solid, Sprite.",
  ]);
  expect(firstSentence("`art/slime.pgn is` not there. Look again.")).toEqual([
    "`art/slime.pgn is` not there.",
    "Look again.",
  ]);
  expect(firstSentence("one sentence only.")).toEqual(["one sentence only.", ""]);
});

test("the name the engine quotes is found whole on the line it gives", () => {
  expect(quotedNames(E0103)).toEqual(["player", "Playr"]);
  const line = "Playr = { grounded = true }";
  expect(faultSpan(line, E0103)).toEqual([0, 5]);
  // A name inside a longer word is not it, and a line holding none of them is not marked.
  expect(faultSpan("Playrs = {}", E0103)).toBeNull();
  expect(faultSpan('Sprite = { image = "art/slime.pgn" }', "picture `art/slime.pgn` is not there")).toEqual([20, 33]);
});

test("a thing's parts are read from its table, inline or in tables of their own", () => {
  const lines = [
    "[ground]",
    "Solid = {}",
    "",
    "[slime]",
    "Transform = { x = 45, y = 40 }",
    'Sprite = { image = "art/slime.pgn", tint = [1, 2, 3] }',
    'tags = ["enemy"]',
    "[slime.Body]",
    'kind = "moving"',
  ];
  expect(partsOf(lines, "slime")).toEqual([
    {
      name: "Transform",
      value: "{ x = 45, y = 40 }",
      line: 4,
      fields: [
        { key: "x", value: "45", line: 4 },
        { key: "y", value: "40", line: 4 },
      ],
    },
    {
      name: "Sprite",
      value: '{ image = "art/slime.pgn", tint = [1, 2, 3] }',
      line: 5,
      fields: [
        { key: "image", value: '"art/slime.pgn"', line: 5 },
        { key: "tint", value: "[1, 2, 3]", line: 5 },
      ],
    },
    { name: "tags", value: '["enemy"]', line: 6, fields: [] },
    { name: "Body", value: "", line: 7, fields: [{ key: "kind", value: '"moving"', line: 8 }] },
  ]);
  expect(partsOf(lines, "ground")).toEqual([{ name: "Solid", value: "{}", line: 1, fields: [] }]);
});
