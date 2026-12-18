import { describe, expect, it } from "vitest";
import { StreamLanguage } from "@codemirror/language";
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";
import { readApi, signature } from "./luauApi";
import { aboutAt, callAt, declarationAt, suggestionsAt } from "./luauAssist";
import { luauMode } from "./luauMode";

/** What `frost reference --types` writes, cut down to one of each kind of line. */
const TYPES = `-- The Coldwave script API as types.
export type Entity = number
export type Sent = number | boolean | string
declare state: { [string]: any }

declare function find(name: string): Entity?
declare function send(event: string, entity: Entity?, value: Sent?)
declare function tween(entity: Entity, component: ComponentName, field: string, to: number, seconds: number, options: TweenOptions?): Entity
declare physics: {
    ray: (x1: number, y1: number, x2: number, y2: number, mask: number?, ignore: Entity?) -> RayHit?,
    pause: (on: boolean) -> (),
}
export type Ease = "linear" | "out_quad"
export type ComponentName = "Transform" | "Sprite" | "Screen" | "Hero" | "Ember"
export type Transform = { x: number?, y: number? }
export type Sprite = { image: string?, w: number?, flip_x: boolean? }
export type Screen = {}
export type Hero = { grounded: boolean?, vx: number? }
export type Ember = {}
declare function each(...: ComponentName): { Entity }
declare function spawn(...: ComponentName | Parts): Entity
declare get: ((entity: Entity, component: string, field: string) -> Sent)
    & ((entity: Entity, component: "Transform", field: "x" | "y") -> number)
declare set: ((entity: Entity, component: string, field: string, value: Sent) -> ())
    & ((entity: Entity, component: "Transform", field: "x" | "y", value: number) -> ())
`;

/** The tables of `frost reference`, cut down the same way. */
const PAGE = `## Scripts

| In a script | Does |
| --- | --- |
| \`function step(dt)\` | Defined by the script. Called once per fixed step |
| \`state\` | A table that belongs to the script |
| \`find("name")\` | The entity that has that name, or nil |
| \`get(entity, "Component", "field")\` | Reads one field |
| \`spawn("A", "B", ...)\` | Creates an entity with the named components |
| \`spawn("A", { name = "boss" })\` | The same with a name |
| \`physics.pause(on)\`, \`physics.paused()\` | Holds the simulation |

| Component | Field | Type | Default | Meaning |
| --- | --- | --- | --- | --- |
| \`Transform\` | \`x\` | number | 0 | The centre, from the left edge |
| \`Sprite\` | \`image\` | text | \`""\` | The picture, or \`a\\|b\` |
| \`Screen\` | | | | No fields. Placed in frame units |
`;

const api = readApi(TYPES, PAGE);

/** `source` with `|` where the caret is. */
function at(source: string): [string, number] {
  const pos = source.indexOf("|");
  return [source.slice(0, pos) + source.slice(pos + 1), pos];
}
const labels = (source: string) => suggestionsAt(api, ...at(source))?.options.map((o) => o.label) ?? null;

describe("the reference as the tool writes it", () => {
  it("has every function, table member, value and hook with what the page says", () => {
    expect(signature(api.functions.get("find")!)).toBe("find(name: string): Entity?");
    expect(signature(api.functions.get("send")!)).toBe("send(event: string, entity: Entity?, value: Sent?)");
    expect(signature(api.functions.get("get")!)).toBe("get(entity: Entity, component: string, field: string): Sent");
    expect(signature(api.functions.get("set")!)).toBe(
      "set(entity: Entity, component: string, field: string, value: Sent)",
    );
    expect(signature(api.functions.get("physics.pause")!)).toBe("physics.pause(on: boolean)");
    expect(api.tables.get("physics")).toEqual(["ray", "pause"]);
    expect(api.functions.get("find")!.notes).toEqual([
      { call: 'find("name")', does: "The entity that has that name, or nil" },
    ]);
    expect(api.functions.get("spawn")!.notes.map((n) => n.call)).toEqual([
      'spawn("A", "B", ...)',
      'spawn("A", { name = "boss" })',
    ]);
    expect(api.functions.get("physics.pause")!.notes[0]!.does).toBe("Holds the simulation");
    expect(api.values.get("state")!.notes[0]!.does).toBe("A table that belongs to the script");
    expect(api.hooks.get("step")!.call).toBe("function step(dt)");
    expect(api.eases).toEqual(["linear", "out_quad"]);
  });

  it("has the engine's components with the page's words and the game's own without", () => {
    expect([...api.components.keys()]).toEqual(["Transform", "Sprite", "Screen", "Hero", "Ember"]);
    expect(api.components.get("Sprite")).toMatchObject({ own: false });
    expect(api.components.get("Sprite")!.fields[0]).toEqual({
      name: "image",
      type: "string",
      kind: "text",
      initial: '`""`',
      meaning: "The picture, or `a|b`",
    });
    expect(api.components.get("Screen")).toMatchObject({ own: false, meaning: "No fields. Placed in frame units" });
    expect(api.components.get("Hero")).toMatchObject({ own: true });
    expect(api.components.get("Hero")!.fields.map((f) => `${f.name}: ${f.type}`)).toEqual([
      "grounded: boolean",
      "vx: number",
    ]);
    expect(api.components.get("Ember")!.fields).toEqual([]);
  });

  it("is empty for text that is no reference", () => {
    const none = readApi("frost: no such command", "");
    expect([none.functions.size, none.components.size]).toEqual([0, 0]);
  });
});

describe("what can be written", () => {
  it("is the engine's names where a name starts, with the file's own first", () => {
    expect(labels("local hero = 1\nlocal x = fi|")).toEqual([
      "hero",
      "x",
      "find",
      "send",
      "tween",
      "each",
      "spawn",
      "get",
      "set",
      "physics",
      "state",
    ]);
    expect(labels("local function find() end\nfi|")!.filter((l) => l === "find")).toHaveLength(1);
    const find = suggestionsAt(api, ...at("fi|"))!.options.find((o) => o.label === "find")!;
    expect(find).toMatchObject({ detail: "(name: string)", type: "Entity?", insert: "find(|)" });
    expect(find.about).toContain("The entity that has that name, or nil");
  });

  it("is nothing where nothing was typed, in a comment, or where a new name is given", () => {
    expect(labels("local x = |")).toBeNull();
    expect(labels("-- fi|")).toBeNull();
    expect(labels("--[[ a\nfi|")).toBeNull();
    expect(labels("local fi|")).toBeNull();
    expect(labels("local a, fi|")).toBeNull();
    expect(labels("local function go(fi|")).toBeNull();
    expect(labels("for i, fi|")).toBeNull();
    expect(labels('print("fi|')).toBeNull();
    expect(labels("hero:fi|")).toBeNull();
    expect(labels("kit.fi|")).toBeNull();
  });

  it("is a table's members after its dot", () => {
    const found = suggestionsAt(api, ...at("local hit = physics.|"))!;
    expect(found.options.map((o) => o.label)).toEqual(["ray", "pause"]);
    expect(found).toMatchObject({ from: 20, unasked: true });
    expect(found.options[1]).toMatchObject({ insert: "pause(|)", detail: "(on: boolean)" });
    expect(suggestionsAt(api, ...at("physics.ra|"))!.from).toBe(8);
  });

  it("is the components inside the quotes of an argument that names one", () => {
    expect(labels('get(hero, "|')).toEqual(["Hero", "Ember", "Transform", "Sprite", "Screen"]);
    expect(labels('set(find("hero"), "Sp|')).toContain("Sprite");
    expect(labels('each("Hero", "|')).toEqual(["Ember", "Transform", "Sprite", "Screen"]);
    expect(labels('spawn("|')).toHaveLength(5);
    expect(labels('tween(e, "|')).toHaveLength(5);
    expect(labels('get("|')).toBeNull();
    expect(labels('find("|')).toBeNull();
    const hero = suggestionsAt(api, ...at('each("|'))!.options.find((o) => o.label === "Hero")!;
    expect(hero).toMatchObject({ type: "this game" });
    expect(hero.about).toBe("A component of this game\n\n`grounded`, `vx`");
  });

  it("is that component's fields in the argument after it", () => {
    expect(labels('get(hero, "Sprite", "|')).toEqual(["image", "w", "flip_x"]);
    expect(labels('set(hero, "Hero", "v|')).toEqual(["grounded", "vx"]);
    expect(labels('if get(find("hero"), "Transform", "|')).toEqual(["x", "y"]);
    // A tween moves a number.
    expect(labels('tween(hero, "Sprite", "|')).toEqual(["w"]);
    expect(labels('get(hero, "Nothing", "|')).toBeNull();
    expect(labels('get(hero, kind, "|')).toBeNull();
    const image = suggestionsAt(api, ...at('get(e, "Sprite", "|'))!.options[0]!;
    expect(image).toMatchObject({ type: "text" });
    expect(image.about).toBe('`Sprite.image`: text = `""`\n\nThe picture, or `a|b`');
  });

  it("is components and their fields as keys of what spawn takes", () => {
    const keys = suggestionsAt(api, ...at('spawn("Hero", { |'))!;
    expect(keys.options.map((o) => o.label)).toEqual(["name", "Hero", "Ember", "Transform", "Sprite", "Screen"]);
    expect(keys.unasked).toBe(false);
    expect(keys.options[3]).toMatchObject({ insert: "Transform = { | }" });
    expect(keys.options[2]).toMatchObject({ insert: "Ember = {}" });
    expect(labels("spawn({ Transform = { x = 1 }, Sp|")).toContain("Sprite");
    expect(labels("spawn({ Transform = { |")).toEqual(["x", "y"]);
    expect(labels("spawn({\n  Transform = { x = 1, |")).toEqual(["x", "y"]);
    // After the `=` a value is written: names again.
    expect(labels("spawn({ Transform = { x = fi|")).toContain("find");
    expect(labels("local t = { fi|")).toContain("find");
  });

  it("is the easings for a tween's ease", () => {
    expect(labels('tween(e, "Transform", "x", 10, 1, { ease = "|')).toEqual(["linear", "out_quad"]);
    expect(labels('tween(e, "Transform", "x", 10, 1, { done = "|')).toBeNull();
  });

  it("is the functions the engine calls after `function`", () => {
    const hooks = suggestionsAt(api, ...at("function st|"))!;
    expect(hooks.options).toMatchObject([{ label: "step", detail: "(dt)", insert: "step(dt)\n\t|\nend" }]);
    expect(labels("function step(dt)\nend\nfunction st|")).toBeNull();
  });
});

describe("what a name is", () => {
  const about = (source: string) => aboutAt(api, ...at(source))?.markdown ?? null;

  it("says a function's parameters and what the page says of it", () => {
    expect(about("local hero = fi|nd(name)")).toBe(
      "```luau\nfind(name: string): Entity?\n```\n\nThe entity that has that name, or nil",
    );
    expect(aboutAt(api, ...at("x = physics.pa|use(true)"))).toMatchObject({ from: 4, to: 17 });
    expect(about("x = phy|sics.pause(true)")).toBe("`physics.ray`, `physics.pause`");
    expect(about('spa|wn("A")')).toBe(
      "```luau\nspawn(...: ComponentName | Parts): Entity\n```\n\nCreates an entity with the named components",
    );
    expect(about("function st|ep(dt)")).toContain("Called once per fixed step");
    expect(about("st|ate.score = 1")).toBe("A table that belongs to the script");
  });

  it("says nothing of the file's own names, of members of other things, or in a comment", () => {
    expect(about("local function find() end\nfi|nd()")).toBeNull();
    expect(about("kit.fi|nd()")).toBeNull();
    expect(about("-- fi|nd")).toBeNull();
    expect(about("local her|o = 1")).toBeNull();
  });

  it("says a component and a field where a text names one", () => {
    expect(about('get(e, "Spr|ite", "image")')).toBe("`Sprite`\n\n`image`, `w`, `flip_x`");
    expect(about('get(e, "Sprite", "im|age")')).toContain("`Sprite.image`: text");
    expect(about('each("He|ro")')).toContain("A component of this game");
    expect(about('each("Scr|een")')).toContain("No fields. Placed in frame units");
    expect(about('print("Spr|ite")')).toBeNull();
    expect(about("spawn({ Trans|form = { x = 1 } })")).toBe("`Transform`\n\n`x`, `y`");
    expect(about("spawn({ Transform = { |x = 1 } })")).toContain("`Transform.x`: number = 0");
  });
});

describe("the call being written", () => {
  const help = (source: string) => callAt(api, ...at(source));

  it("is the engine call the caret is in, and the parameter", () => {
    expect(help("set(hero, |")).toMatchObject({ name: "set", active: 1, at: 3 });
    expect(help('set(hero, "Sprite", "w", 4|')).toMatchObject({ active: 3 });
    expect(help('set(hero, "Sprite", "w", 4, |')).toMatchObject({ active: -1 });
    expect(help("physics.ray(0, 0, |")).toMatchObject({ name: "physics.ray", active: 2 });
    expect(help('each("A", "B", |')).toMatchObject({ name: "each", active: 0 });
    expect(help("set(find(|")).toMatchObject({ name: "find", active: 0 });
    expect(help('set(find("hero"), |')).toMatchObject({ name: "set", active: 1 });
    expect(help("spawn({ Transform = { x = |")).toMatchObject({ name: "spawn" });
  });

  it("is none outside a call, in a call of the file's own, or in a function's parameters", () => {
    expect(help("set(hero, 1)|")).toBeNull();
    expect(help("place(hero, |")).toBeNull();
    expect(help("local function find(a, |")).toBeNull();
    expect(help("local function find(a) end\nfind(|")).toBeNull();
    expect(help("if (|")).toBeNull();
  });
});

describe("where a name was declared", () => {
  const source = [
    "local SPEED: number = 4",
    "local function place(e, x: number, y)",
    "    set(e, 'Transform', 'x', x)",
    "end",
    "for i, ember in each('Ember') do",
    "    place(ember, SPEED, i)",
    "end",
    "function step(dt) place(find('hero'), dt, 0) end",
  ].join("\n");
  const go = (marked: string) => {
    const pos = source.indexOf(marked.replace("|", "")) + marked.indexOf("|");
    const found = declarationAt(source, pos);
    return found === null ? null : source.slice(found, found + 8);
  };

  it("is the nearest declaration before: a local, a function, a parameter, a loop's name", () => {
    expect(go("place(ember, SP|EED")).toBe("SPEED: n");
    expect(go("pl|ace(ember")).toBe("place(e,");
    expect(go("'x', |x)")).toBe("x: numbe");
    expect(go("place(em|ber")).toBe("ember in");
    expect(go("SPEED, |i)")).toBe("i, ember");
    expect(go("place(find('hero'), d|t")).toBe("dt) plac");
  });

  it("is the declaration the place can see, not one of a block that ended", () => {
    const source = [
      "local speed = 1", // 0
      "local function a(speed)", // 16
      "  local n = speed", // 40
      "  for n = 1, 3 do print(n) end", // 58
      "  return n", // 89
      "end", // 100
      "local function b()", // 104
      "  if speed > 0 then local n = 2 end", // 123
      "  local v = if speed > 0 then 1 else 2", // 159
      "  return speed + n + v", // 198
      "end",
    ].join("\n");
    const from = (text: string, nth = 0) => {
      let i = -1;
      for (let k = 0; k <= nth; k++) i = source.indexOf(text, i + 1);
      return i;
    };
    const declared = (pos: number) => declarationAt(source, pos);
    // Inside `a`, `speed` is its parameter; inside `b`, the file's.
    expect(declared(from("= speed") + 2)).toBe(from("(speed") + 1);
    expect(declared(from("return speed") + 7)).toBe(from("speed"));
    // The loop's `n` is the loop's; after it, `n` is the function's again.
    expect(declared(from("print(n)") + 6)).toBe(from("for n") + 4);
    expect(declared(from("return n") + 7)).toBe(from("local n") + 6);
    // `b` sees no `n`: `a`'s ended with `a`, and the branch's with the branch.
    expect(declared(from("+ n") + 2)).toBeNull();
    // An `if` that is a value ends no block: `v` is still there after it.
    expect(declared(from("+ v") + 2)).toBe(from("local v") + 6);
    expect(suggestionsAt(api, source + "\nlocal z = s", source.length + 12)!.options.map((o) => o.label)).toContain(
      "speed",
    );
    const inB = source.slice(0, from("  return speed")) + "  local q = n";
    expect(suggestionsAt(api, inB, inB.length)!.options.map((o) => o.label)).not.toContain("n");
  });

  it("is none for the engine's names, a type, a member, a text, or the declaration itself", () => {
    expect(go("fi|nd('hero')")).toBeNull();
    expect(go("SPEED: num|ber")).toBeNull();
    expect(go("'Trans|form'")).toBeNull();
    expect(go("local function pl|ace")).toBeNull();
    expect(declarationAt("local t = {}\nt.place = 1\nkit.pl|ace".replace("|", ""), 30)).toBeNull();
  });
});

/** What a newer engine writes: a `---` comment above each declaration, and the game's libraries. */
const TYPES_SAID = `--- What an event carries.
export type Sent = number | boolean | string
--- The script's own table: it survives a reload and is saved with the world.
declare state: { [string]: any }

--- The entity that has that name, from the scene file or from \`spawn\`, or nil when
--- there is none or it was despawned.
declare function find(name: string): Entity?
--- What the players do this step, by the action names of the project file.
declare input: {
    --- A player's value for an action this step. Players count from 0.
    get: (player: number, action: string) -> number,
    held: (player: number, action: string) -> boolean,
}
declare sound: {
    --- Plays a sound once. The table and both keys are optional.
    play: (name: string, options: { volume: number?, pitch: number? }?) -> (),
}
declare scene: {
    load: (name: string) -> (),
}
export type ComponentName = "Transform" | "Hero"
export type Transform = { x: number?, y: number? }
export type Hero = { vx: number? }
--- What \`spawn\` takes in place of a name.
export type Parts = {
    name: string?,
    Transform: Transform?,
}
--- Reads one field.
declare get: ((entity: Entity, component: string, field: string) -> Sent)
    & ((entity: Entity, component: "Transform", field: "x" | "y") -> number)
    & ((entity: Entity, component: "Hero", field: "vx") -> number)

--- What \`library("kit.luau")\` returns, as the library made it when these types were written.
export type Library1_kit_luau = {
    --- \`value\` moved toward \`target\` by at most \`by\`, never past it.
    approach: (value: any, target: any, by: any) -> ...any,
    --- Reads an entity's Tilemap once into a table the other functions take (\`tile\` is a
    --- tile's width, \`tall\` its height). \`solid\` is the characters a body cannot enter. Rows
    --- are counted from the bottom, columns from the left, both from 0. Read it again after
    --- anything else changes the Tilemap.
    clamp: (value: any, low: any, high: any) -> ...any,
    ease: {
        --- No easing.
        linear: (t: any) -> ...any,
        out_back: (t: any) -> ...any,
    },
    write: (map: any) -> ...any,
}

--- Runs a library of the project and returns what it returns.
declare library: ((name: "kit.luau") -> Library1_kit_luau)
    & ((name: string) -> any)
`;

const NAMES = {
  actions: ["move", "jump"],
  sounds: ["sounds/jump.wav", "sounds/hurt.wav"],
  libraries: ["kit.luau"],
  scenes: ["level.toml", "level2.toml"],
  entities: ["camera", "hero"],
};
const said = readApi(TYPES_SAID, PAGE, NAMES);
const saidLabels = (source: string) => suggestionsAt(said, ...at(source))?.options.map((o) => o.label) ?? null;
const KIT = `local kit = library("kit.luau")\n`;

describe("what the definitions say above a declaration", () => {
  it("is what a name's hover and a list's side text say, before the page's words", () => {
    expect(said.functions.get("find")!.doc).toBe(
      "The entity that has that name, from the scene file or from `spawn`, or nil when there is none or it was despawned.",
    );
    expect(aboutAt(said, "local e = find()", 11)!.markdown).toBe(
      "```luau\nfind(name: string): Entity?\n```\n\nThe entity that has that name, from the scene file or from `spawn`, or nil when there is none or it was despawned.",
    );
    expect(aboutAt(said, "input.get(0)", 8)!.markdown).toContain("A player's value for an action this step.");
    expect(aboutAt(said, "input.get(0)", 2)!.markdown).toBe(
      "What the players do this step, by the action names of the project file.\n\n`input.get`, `input.held`",
    );
    expect(aboutAt(said, "state.n = 1", 2)!.markdown).toBe(
      "The script's own table: it survives a reload and is saved with the world.",
    );
    // A function written in several ways is shown as the one that takes any name.
    expect(signature(said.functions.get("get")!)).toBe("get(entity: Entity, component: string, field: string): Sent");
    expect(signature(said.functions.get("library")!)).toBe("library(name: string): any");
    expect(said.functions.get("get")!.doc).toBe("Reads one field.");
  });
});

describe("what a component is", () => {
  const types = (sprite: string) =>
    readApi(
      `export type ComponentName = "Transform" | "Sprite" | "Hero"
--- The \`Transform\` component as \`spawn\` takes it: the fields to set.
export type Transform = { x: number? }
--- ${sprite}
export type Sprite = { image: string? }
--- The \`Hero\` component as \`spawn\` takes it: the fields to set.
export type Hero = { vx: number? }
declare function each(...: ComponentName): { Entity }
`,
      PAGE,
    );

  it("is the sentence the definitions write for it, before its fields", () => {
    const told = types("A picture, or part of one.");
    expect(aboutAt(told, 'each("Sprite")', 8)!.markdown).toBe("A picture, or part of one.\n\n`image`");
    // A sentence every component has but for its name says nothing of this one.
    expect(aboutAt(told, 'each("Transform")', 8)!.markdown).toBe("`Transform`\n\n`x`");
    expect(aboutAt(told, 'each("Hero")', 8)!.markdown).toBe("A component of this game\n\n`vx`");
    const untold = types("The `Sprite` component as `spawn` takes it: the fields to set.");
    expect(aboutAt(untold, 'each("Sprite")', 8)!.markdown).toBe("`Sprite`\n\n`image`");
  });
});

describe("a library of the game", () => {
  it("is read from its type: its functions, the tables in it, and what each does", () => {
    const kit = said.libraries.get("kit.luau")!;
    expect(kit.tables.get("")).toEqual(["approach", "clamp", "ease", "write"]);
    expect(kit.tables.get("ease")).toEqual(["linear", "out_back"]);
    expect(signature(kit.functions.get("approach")!)).toBe("approach(value, target, by)");
    expect(kit.functions.get("ease.linear")!.doc).toBe("No easing.");
    expect([...said.libraries.keys()]).toEqual(["kit.luau"]);
  });

  it("offers its members after the local that holds it, and says where they are from", () => {
    const found = suggestionsAt(said, ...at(`${KIT}local x = kit.|`))!;
    expect(found.options.map((o) => [o.label, o.kind, o.type])).toEqual([
      ["approach", "function", ""],
      ["clamp", "function", ""],
      ["ease", "table", ""],
      ["write", "function", ""],
    ]);
    expect(found.options[0]!.detail).toBe("(value, target, by)");
    expect(found.options[0]!.about).toContain("moved toward `target`");
    expect(found.options[0]!.about.endsWith("\n\nfrom kit.luau")).toBe(true);
    expect(found.options[2]!.about).toBe("from kit.luau");
    expect(saidLabels(`${KIT}local x = kit.ease.o|`)).toEqual(["linear", "out_back"]);
    // Another local of that name is not the library, and a local that holds none has no members here.
    expect(saidLabels(`${KIT}local function f(kit)\n  kit.|`)).toEqual(["approach", "clamp", "ease", "write"]);
    expect(saidLabels(`local kit = {}\nlocal x = kit.|`)).toBeNull();
    expect(saidLabels(`local input = {}\nlocal x = input.|`)).toBeNull();
  });

  it("says a member's parameters under the pointer and while its arguments are written", () => {
    const source = `${KIT}local x = kit.approach(1, 2, 3)`;
    expect(aboutAt(said, source, source.indexOf("approach") + 2)!.markdown).toBe(
      "```luau\nkit.approach(value, target, by)\n```\n\n`value` moved toward `target` by at most `by`, never past it.",
    );
    expect(aboutAt(said, source, source.indexOf("kit.a") + 1)).toBeNull();
    const [text, pos] = at(`${KIT}local x = kit.approach(1, |`);
    expect(callAt(said, text, pos)).toMatchObject({
      name: "kit.approach",
      params: ["value", "target", "by"],
      active: 1,
    });
    // A long comment is cut to the sentences that fit two lines.
    const long = `${KIT}kit.clamp(1, 2, 3)`;
    expect(aboutAt(said, long, long.indexOf("clamp") + 1)!.markdown).toBe(
      "```luau\nkit.clamp(value, low, high)\n```\n\nReads an entity's Tilemap once into a table the other functions take (`tile` is a tile's width, `tall` its height). `solid` is the characters a body cannot enter.",
    );
    const ease = `${KIT}local x = kit.ease.linear(1)`;
    expect(aboutAt(said, ease, ease.indexOf("ease") + 1)!.markdown).toBe("`kit.ease.linear`, `kit.ease.out_back`");
  });
});

describe("what the project names", () => {
  it("is offered inside the quotes of the argument that takes it", () => {
    expect(saidLabels('local m = input.get(0, "|")')).toEqual(["move", "jump"]);
    expect(saidLabels('if input.held(0, "ju|')).toEqual(["move", "jump"]);
    expect(saidLabels('sound.play("|")')).toEqual(["sounds/jump.wav", "sounds/hurt.wav"]);
    expect(saidLabels('scene.load("|")')).toEqual(["level.toml", "level2.toml"]);
    expect(saidLabels('local kit = library("|")')).toEqual(["kit.luau"]);
    expect(saidLabels('local e = find("|")')).toEqual(["camera", "hero"]);
  });

  it("goes on as a path is typed, and is one whole text", () => {
    const found = suggestionsAt(said, ...at('sound.play("sounds/ju|")'))!;
    expect(found.from).toBe(12);
    expect(found.text).toBe(true);
    expect(found.options.every((o) => o.kind === "text")).toBe(true);
  });

  it("is not offered in another argument, a text of no call, or a comment", () => {
    expect(saidLabels('input.get("|")')).toBeNull();
    expect(saidLabels('local s = "|"')).toBeNull();
    expect(saidLabels('print("|")')).toBeNull();
    expect(saidLabels('-- find("|")')).toBeNull();
    expect(saidLabels('local function find(n) end\nfind("|")')).toBeNull();
  });
});

describe("how Luau is coloured", () => {
  const language = StreamLanguage.define(luauMode);
  const classes = tagHighlighter([
    { tag: tags.keyword, class: "keyword" },
    { tag: tags.string, class: "string" },
    { tag: tags.comment, class: "comment" },
    { tag: tags.number, class: "number" },
    { tag: tags.typeName, class: "type" },
    { tag: tags.atom, class: "atom" },
    { tag: tags.standard(tags.variableName), class: "standard" },
    { tag: tags.definition(tags.variableName), class: "def" },
  ]);
  const coloured = (source: string) => {
    const out: string[] = [];
    highlightTree(language.parser.parse(source), classes, (from, to, cls) =>
      out.push(`${cls}:${source.slice(from, to)}`),
    );
    return out;
  };

  it("reads what Lua's mode does not", () => {
    expect(coloured("continue")).toEqual(["keyword:continue"]);
    expect(coloured("local continue = 1")).toEqual(["keyword:local", "number:1"]);
    expect(coloured("export type Hit = { x: number }")).toEqual(["keyword:export", "keyword:type", "type:Hit"]);
    expect(coloured("print(type(x))")).toEqual(["standard:type"]);
    expect(coloured("x = `a {b} c` -- note")).toEqual(["string:`a {b} c`", "comment:-- note"]);
    expect(coloured("x = 0b1010 + 1_000 + 0xFF + 1.5e3")).toEqual([
      "number:0b1010",
      "number:1_000",
      "number:0xFF",
      "number:1.5e3",
    ]);
    expect(coloured("--[==[ a\nb ]==] nil")).toEqual(["comment:--[==[ a", "comment:b ]==]", "atom:nil"]);
    expect(coloured("x = [[a\nb]] y")).toEqual(["string:[[a", "string:b]]"]);
    expect(coloured("local function place(e) end")).toEqual([
      "keyword:local",
      "keyword:function",
      "def:place",
      "keyword:end",
    ]);
  });

  it("indents by blocks, and an if inside an expression opens none", () => {
    const depth = (source: string) => {
      const state = luauMode.startState!(2);
      for (const line of source.split("\n")) {
        const stream = new (StreamLanguageStream())(line);
        while (!stream.eol()) {
          luauMode.token(stream, state);
          stream.start = stream.pos;
        }
      }
      return state.depth;
    };
    expect(depth("function step(dt)\n  if a then")).toBe(2);
    expect(depth("function step(dt)\n  if a then\n  end\nend")).toBe(0);
    expect(depth("local x = if a then 1 else 2")).toBe(0);
    expect(depth('set(e, "Opacity", "alpha", if shown then 1 else if dim then 0.5 else 0)')).toBe(0);
    expect(depth("for i = 1, 3 do if a then b() end")).toBe(1);
    expect(depth("if a then\nelse if b then")).toBe(2);
    expect(depth("local t = {\n  f = function()")).toBe(2);
  });
});

/** The stream class the mode's tokenizer reads from, which the package does not export by name. */
function StreamLanguageStream(): new (line: string) => import("@codemirror/language").StringStream {
  return class {
    pos = 0;
    start = 0;
    constructor(readonly string: string) {}
    eol() {
      return this.pos >= this.string.length;
    }
    sol() {
      return this.pos === 0;
    }
    peek() {
      return this.string.charAt(this.pos) || undefined;
    }
    next() {
      if (this.pos < this.string.length) return this.string.charAt(this.pos++);
    }
    eatSpace() {
      const start = this.pos;
      while (/\s/.test(this.string.charAt(this.pos))) this.pos++;
      return this.pos > start;
    }
    skipToEnd() {
      this.pos = this.string.length;
    }
    match(pattern: string | RegExp, consume = true) {
      if (typeof pattern === "string") {
        if (!this.string.startsWith(pattern, this.pos)) return false;
        if (consume) this.pos += pattern.length;
        return true;
      }
      const found = this.string.slice(this.pos).match(pattern);
      if (found && found.index! > 0) return null;
      if (found && consume) this.pos += found[0].length;
      return found;
    }
    current() {
      return this.string.slice(this.start, this.pos);
    }
  } as never;
}

/** Well inside a keystroke. */
const KEYSTROKE_MS = 50;
/**
 * A plain pass over the long script, ten times, takes 12.5 to 12.8 ms on the machine the gate runs on
 * when it keeps time (11 Dec 2026, a load of 49). Past twice that, the machine is too busy to judge a time.
 */
const CALM_MS = 25;

/** Milliseconds `work` took. */
function timed(work: () => unknown): number {
  const started = performance.now();
  work();
  return performance.now() - started;
}

/** Ten plain passes over `text`, the same kind of work as reading it, and none of the reading's own. */
function passes(text: string): number {
  let sum = 0;
  for (let pass = 0; pass < 10; pass++) for (let i = 0; i < text.length; i++) sum = (sum * 31 + text.charCodeAt(i)) | 0;
  return sum;
}

describe("how long it takes", () => {
  it("answers in a long script well inside a keystroke", () => {
    const line = 'local function place(e, x, y)\n    set(e, "Transform", "x", x) -- note\nend\n';
    const long = `${line.repeat(3000)}set(hero, "Sprite", "`;
    expect(long.length).toBeGreaterThan(200_000);
    // The quickest of a few, each beside the plain passes: a busy machine or a first run says nothing of
    // the reading itself, and a busy machine slows both where a slow reading slows only the reading.
    let quickest = Infinity;
    let calm = Infinity;
    for (let run = 0; run < 5; run++) {
      calm = Math.min(
        calm,
        timed(() => passes(long)),
      );
      quickest = Math.min(
        quickest,
        timed(() => expect(suggestionsAt(api, long, long.length)!.options).toHaveLength(3)),
      );
    }
    if (quickest >= KEYSTROKE_MS && calm > CALM_MS) {
      // The gate's line shows this (scripts/verify, `judged`): the test passes on what it judged, never in silence.
      process.stderr.write(
        `NOT JUDGED: the machine was busy (the plain passes took ${calm.toFixed(1)} ms, over ${CALM_MS}): ` +
          `the reading's ${KEYSTROKE_MS} ms is not judged in this run (it took ${quickest.toFixed(1)} ms)\n`,
      );
      return;
    }
    expect(quickest).toBeLessThan(KEYSTROKE_MS);
  });
});
