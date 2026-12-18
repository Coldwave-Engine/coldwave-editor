/**
 * What each of the engine's parts says of itself when folded, in words: one small clause for
 * each thing its fields mean, as the engine's reference documents them (`frost reference`, and
 * `world.components` for the list). A clause is whole in itself, so a head too narrow for all
 * of them drops the last ones and never cuts one short.
 *
 * A part says what it is made of. What the engine writes as the game steps (whether a walker
 * stands, what a node takes from the nodes it is in) is said only once the game has stepped:
 * before that the engine holds a value it has not worked out.
 */
import { tx } from "@/platform/i18n";
import type { EngineValue } from "@/platform/ipc";
import { colorToHex, fieldText } from "./model";

/** A field of the part by its name; undefined when this engine's part has no such field. */
export type Fields = (name: string) => EngineValue | undefined;
/** A clause, or nothing where there is nothing to say. */
type Clause = string | false | null | undefined;

export const numberOf = (v: EngineValue | undefined) =>
  v && (v.kind === "number" || v.kind === "int") ? (v.value ?? 0) : 0;
export const textOf = (v: EngineValue | undefined) => (v?.kind === "text" ? v.value : "");
export const isTrue = (v: EngineValue | undefined) => v?.kind === "bool" && v.value;
export const fileOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** A number as a field shows it: "0.6", "-20", "240". */
const say = (v: EngineValue | undefined) => (v ? fieldText(v) : "");
const plain = (n: number) => fieldText({ kind: "number", value: n });
const hex = (v: EngineValue | undefined) => (v?.kind === "int" ? colorToHex(v.value) : "");
const percent = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100);
const WHITE = 0xffffff;

/** "2 right, 2 down": how far to the side and up a point is from another; "" when it is on it. */
function offset(x: number, y: number): string {
  return [
    x > 0 && tx`${plain(x)} right`,
    x < 0 && tx`${plain(-x)} left`,
    y > 0 && tx`${plain(y)} up`,
    y < 0 && tx`${plain(-y)} down`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** A size: "36 × 36", or the one side that is given ("240 wide"); null when neither is. */
function size(w: EngineValue | undefined, h: EngineValue | undefined): string | null {
  if (numberOf(w) && numberOf(h)) return `${say(w)} × ${say(h)}`;
  if (numberOf(w)) return tx`${say(w)} wide`;
  return numberOf(h) ? tx`${say(h)} tall` : null;
}

/** The text a Text writes: itself when it is one short line, or how much there is of it. */
function written(text: string): string {
  if (text === "") return tx("no text yet");
  const lines = text.split("\n").length;
  if (lines > 1) return tx`${lines} lines of text`;
  return text.length <= 40 ? tx`“${text}”` : tx`${text.length} characters of text`;
}

/** How much of the thing is drawn: Opacity's alpha, and what a node takes of it. */
const shown = (alpha: number) =>
  alpha <= 0 ? tx("hidden") : alpha >= 1 ? tx("shown in full") : tx`${percent(alpha)}% shown`;

const sends = (event: string) => event !== "" && tx`sends ${event}`;

/** A shape that stops or senses: what it is and how large, a circle by its one size. */
function shapeSays(of: Fields): Clause[] {
  const shape = textOf(of("shape")) || tx("shape");
  const [w, h, d] = [of("w"), of("h"), of("d")];
  const corners = textOf(of("points")).trim().split(/\s+/).filter(Boolean).length;
  const round = shape === "circle" || shape === "sphere";
  const sized =
    shape === "polygon" && corners > 0
      ? tx`polygon of ${corners} corners`
      : `${shape} ${!w ? "" : round || !h ? say(w) : [w, h, ...(d ? [d] : [])].map(say).join(" × ")}`.trim();
  return [isTrue(of("sensor")) && tx("sensor"), isTrue(of("one_way")) && tx("one way"), sized];
}

/** A walker: the slope it walks, the ledge it steps, how hard it pushes, what it weighs; then where it stands. */
function walkerSays(of: Fields, stepped: boolean): Clause[] {
  const [slope, step, push, mass] = [of("slope"), of("step"), of("push"), of("mass")];
  const stands = isTrue(of("crushed"))
    ? tx("crushed")
    : isTrue(of("grounded"))
      ? tx("on the ground")
      : tx("in the air");
  return [
    slope ? tx`walks slopes to ${say(slope)}°` : tx("walks"),
    step && numberOf(step) > 0 && tx`steps of ${say(step)}`,
    push && (numberOf(push) > 0 ? tx`pushes at ${say(push)}` : tx("pushes nothing")),
    mass && numberOf(mass) !== 1 && tx`weighs ${say(mass)}`,
    stepped && stands,
  ];
}

function jointSays(of: Fields): Clause[] {
  const kind = textOf(of("kind"));
  const [to, from] = [textOf(of("to")), textOf(of("from"))];
  // A hinge's limits are a turn, in degrees; a slider's, an axle's and a rod's are a length.
  const [min, max] = [say(of("min")), say(of("max"))];
  return [
    kind,
    to ? tx`to ${to}` : tx("to the world"),
    from !== "" && tx`holds ${from}`,
    isTrue(of("limit")) && (kind === "revolute" ? tx`${min}° to ${max}°` : tx`${min} to ${max}`),
    numberOf(of("power")) > 0 && tx("with a motor"),
    numberOf(of("spring")) > 0 && tx("sprung"),
    isTrue(of("collide")) && tx("the two collide"),
  ];
}

function shapeDrawnSays(of: Fields): Clause[] {
  const kind = textOf(of("kind"));
  const [from, to] = [numberOf(of("from")), numberOf(of("to"))];
  return [
    kind === "line" ? tx`line ${say(of("w"))} long` : `${kind} ${say(of("w"))} × ${say(of("h"))}`,
    kind !== "disc" && tx`${say(of("width"))} thick`,
    kind !== "line" && (from !== 0 || to !== 360) && tx`${plain(from)}° to ${plain(to)}°`,
    numberOf(of("dash")) > 0 && tx`dashes of ${say(of("dash"))}`,
    hex(of("color")),
  ];
}

function nodeSays(of: Fields): Clause[] {
  const parent = textOf(of("parent"));
  return [
    parent ? tx`in ${parent}` : tx("in the frame"),
    size(of("w"), of("h")) ?? tx("sized by what it holds"),
    of("shown")?.value === false && tx("hidden"),
    isTrue(of("modal")) && tx("modal"),
    isTrue(of("locked")) && tx("locked"),
  ];
}

function anchorSays(of: Fields): Clause[] {
  const [x, y] = [numberOf(of("x")), numberOf(of("y"))];
  const across = x === 0 ? tx("left") : x === 0.5 ? tx("centre") : x === 1 ? tx("right") : tx`${percent(x)}% across`;
  const up = y === 0 ? tx("bottom") : y === 0.5 ? tx("middle") : y === 1 ? tx("top") : tx`${percent(y)}% up`;
  return [
    x === 0.5 && y === 0.5 ? tx("centred") : `${across}, ${up}`,
    offset(numberOf(of("dx")), numberOf(of("dy"))),
    isTrue(of("stretch_x")) && tx("stretches across"),
    isTrue(of("stretch_y")) && tx("stretches up"),
  ];
}

function bodySays(of: Fields): Clause[] {
  const gravity = of("gravity");
  return [
    textOf(of("kind")),
    isTrue(of("fixed")) && tx("does not turn"),
    gravity && (numberOf(gravity) === 0 ? tx("no gravity") : numberOf(gravity) !== 1 && tx`gravity ${say(gravity)}×`),
    numberOf(of("damping")) > 0 && tx`damping ${say(of("damping"))}`,
    isTrue(of("bullet")) && tx("a bullet"),
  ];
}

function scaleSays(x: number, y: number): Clause[] {
  if (x === y) return [x === 1 ? tx("its own size") : tx`${plain(x)}× the size`];
  return [tx`${plain(x)}× wide`, tx`${plain(y)}× tall`];
}

function sliceSays(of: Fields): Clause[] {
  const [l, r, t, b] = ["left", "right", "top", "bottom"].map((name) => numberOf(of(name)));
  if (l === r && r === t && t === b) return [l === 0 ? tx("no border") : tx`border of ${l} all round`];
  return [tx`left ${l!}`, tx`right ${r!}`, tx`top ${t!}`, tx`bottom ${b!}`];
}

function optionsSay(options: string): string {
  const count = options === "" ? 0 : options.split("|").length;
  return count === 0 ? tx("no options") : count === 1 ? tx("1 option") : tx`choice of ${count}`;
}

/** What is known of the moment a part is read at. */
interface Moment {
  /** The game has stepped: what the engine writes each step is its own now. */
  stepped: boolean;
  /** How many parts the cook makes of the thing's model, when that has been read. */
  parts?: number | null;
}

/**
 * The engine's parts, each by its name: Transform and Sprite are said by `partSays`, which
 * knows the picture. A marker (Screen, Repeat) has no fields and says nothing.
 */
const WORDS: Readonly<Record<string, (of: Fields, at: Moment) => Clause[]>> = {
  Rect: (of) => [size(of("w"), of("h")), hex(of("color"))],
  Text: (of) => [written(textOf(of("text"))), of("size") && tx`size ${say(of("size"))}`],
  Tilemap: (of) => {
    const lines = textOf(of("rows")).split("\n");
    const [columns, rows] = [Math.max(...lines.map((line) => line.length)), lines.length];
    const wide = numberOf(of("tile"));
    const tall = numberOf(of("tile_h")) || wide;
    return [
      fileOf(textOf(of("image"))) || tx("no picture"),
      textOf(of("rows")) !== "" && tx`${columns} × ${rows} tiles`,
      wide > 0 && tx`tiles of ${wide} × ${tall}`,
    ];
  },
  Camera: (of) => [tx`zoom ${say(of("zoom"))}×`, of("fov") && tx`${say(of("fov"))}° from bottom to top`],
  Pass: (of) => [
    textOf(of("of")) || tx("no pass"),
    tx`threshold ${say(of("threshold"))}`,
    tx`strength ${say(of("strength"))}`,
  ],
  Opacity: (of) => [shown(numberOf(of("alpha")))],
  Tint: (of) => [numberOf(of("color")) === WHITE ? tx("white, which changes nothing") : hex(of("color"))],
  Rotation: (of) => [numberOf(of("angle")) === 0 ? tx("not turned") : tx`turned ${say(of("angle"))}°`],
  Shadow: (of) => [hex(of("color")), offset(numberOf(of("x")), numberOf(of("y")))],
  Pivot: (of) => [offset(numberOf(of("x")), numberOf(of("y"))) || tx("at the centre")],
  Blend: (of) => {
    const add = numberOf(of("add"));
    return [add >= 1 ? tx("adds as light") : add <= 0 ? tx("covers as usual") : tx`${percent(add)}% light`];
  },
  Slice: sliceSays,
  YSort: (of) => {
    const foot = numberOf(of("foot"));
    return [
      foot === 0 ? tx("feet at the centre") : foot < 0 ? tx`feet ${plain(-foot)} below` : tx`feet ${plain(foot)} above`,
    ];
  },
  Scale: (of) => scaleSays(numberOf(of("x")), numberOf(of("y"))),
  Shape: shapeDrawnSays,
  Font: (of) => [textOf(of("style")) ? tx`style ${textOf(of("style"))}` : tx("the built-in font")],
  Wrap: (of) => [numberOf(of("w")) > 0 ? tx`wraps at ${say(of("w"))}` : tx("does not wrap")],
  Spin: (of) => [numberOf(of("rate")) === 0 ? tx("still") : tx`${say(of("rate"))}° a second`],
  Clip: (of) => {
    const speed = numberOf(of("speed"));
    if (textOf(of("name")) === "") return [tx("plays nothing")];
    return [textOf(of("name")), speed <= 0 ? tx("held") : speed !== 1 && tx`${plain(speed)}× speed`];
  },
  Tween: (of) => {
    if (textOf(of("field")) === "") return [tx("changes nothing")];
    return [
      `${textOf(of("component"))} ${textOf(of("field"))}`,
      tx`${say(of("from"))} to ${say(of("to"))}`,
      tx`${say(of("seconds"))} s`,
      textOf(of("ease")),
      textOf(of("loop")),
    ];
  },
  Body: bodySays,
  Collider: shapeSays,
  TileCollider: (of) => [
    textOf(of("solid")) ? tx`solid ${textOf(of("solid"))}` : tx("nothing solid"),
    textOf(of("one_way")) !== "" && tx`one way ${textOf(of("one_way"))}`,
  ],
  Mover: (of, at) => walkerSays(of, at.stepped),
  Joint: jointSays,
  Parent: (of) => [textOf(of("of")) ? tx`under ${textOf(of("of"))}` : tx("under nothing")],
  Node: nodeSays,
  Anchor: anchorSays,
  Stack: (of) => [
    textOf(of("dir")),
    numberOf(of("gap")) > 0 && tx`gap ${say(of("gap"))}`,
    numberOf(of("pad")) > 0 && tx`pad ${say(of("pad"))}`,
  ],
  Grid: (of) => [
    tx`${say(of("columns"))} columns`,
    numberOf(of("row")) > 0 && tx`rows of ${say(of("row"))}`,
    numberOf(of("gap")) > 0 && tx`gap ${say(of("gap"))}`,
    numberOf(of("pad")) > 0 && tx`pad ${say(of("pad"))}`,
  ],
  Button: (of) => [sends(textOf(of("event"))) || tx("sends nothing"), isTrue(of("off")) && tx("off")],
  Slider: (of) => [
    tx`${say(of("min"))} to ${say(of("max"))}`,
    numberOf(of("step")) > 0 && tx`by ${say(of("step"))}`,
    sends(textOf(of("event"))),
  ],
  Choice: (of) => [optionsSay(textOf(of("options"))), sends(textOf(of("event")))],
  Toggle: (of) => [isTrue(of("on")) ? tx("on") : tx("off"), sends(textOf(of("event")))],
  Bar: (of) => [
    tx`${say(of("min"))} to ${say(of("max"))}`,
    textOf(of("fill")) !== "" && tx`fills ${textOf(of("fill"))}`,
  ],
  // The interface writes all of it, a step at a time: what the node takes from those it is in.
  Inherit: (of, at) =>
    at.stepped
      ? [
          shown(numberOf(of("alpha"))),
          ...(numberOf(of("x")) !== 1 || numberOf(of("y")) !== 1
            ? scaleSays(numberOf(of("x")), numberOf(of("y")))
            : []),
        ]
      : [tx("written by the interface")],
  // A 3D game's.
  // As the frame says a model: its file and how many parts the cook makes of it, once that is
  // read; its material and tint are the Material group's (MeshMaterial.tsx).
  Mesh: (of, at) => [
    fileOf(textOf(of("file"))) || tx("no model"),
    at.parts === 1 ? tx("1 part") : at.parts ? tx`${at.parts} parts` : false,
  ],
  // As the frame says a light: its kind and its colour's six letters.
  Light: (of) => [textOf(of("kind")), hex(of("color")).replace("#", "")],
  Material: (of) => [textOf(of("of")) || tx("no material")],
};

/** The engine's parts that are said in words here. */
export const WORDED: readonly string[] = Object.keys(WORDS);

/** An engine part's clauses, in the order they are dropped from the end; null for a part not known here. */
export function engineWords(part: string, of: Fields, stepped: boolean, parts?: number | null): string[] | null {
  const says = WORDS[part];
  return says ? says(of, { stepped, parts }).filter((clause): clause is string => Boolean(clause)) : null;
}
