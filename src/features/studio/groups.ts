/**
 * The things of the running game as a short list a person can read: the named ones each on
 * a row, the rest in groups with a count. A game that spawns sixty sparks shows one row.
 */

/**
 * The parts the engine itself brings; a game's own parts are every other one. `Order` and `Mask`
 * (engine r542 on) say how a picture is drawn, as `Opacity` does: a sprite with them is a sprite.
 */
export const ENGINE_PARTS = new Set([
  "Transform",
  "Rect",
  "Sprite",
  "Text",
  "Tilemap",
  "Camera",
  "Screen",
  "Opacity",
  "Order",
  "Mask",
]);

/** The engine's physics parts, its turn, and what a 3D game draws and lights with: not the game's own either. */
const ENGINE_MORE = new Set(["Rotation", "Body", "Collider", "Joint", "Mover", "Vehicle", "Mesh", "Light", "Material"]);

/** What of a thing a person changes most: where it is, how big, how turned, what kind of body. */
const PLACE: [component: string, fields: string[]][] = [
  ["Transform", ["x", "y"]],
  ["Rect", ["w", "h"]],
  ["Sprite", ["w", "h"]],
  ["Rotation", ["angle"]],
  ["Body", ["kind"]],
];

/** The fields whose value says what a part is, in the order they are looked for. */
const SAYS = ["kind", "shape", "image", "text"];

export interface ShortCard {
  /** Shown as fields, with no heading: [component, field] in reading order. */
  place: [component: string, field: string][];
  /** The game's own components: shown whole. */
  own: string[];
  /** Every other part, one line each: its name and what it is, opened in place for the rest. */
  lines: { component: string; says: string }[];
}

type Parts = readonly {
  component: string;
  fields: readonly { name: string; value: { kind: string; value: unknown } }[];
}[];

/**
 * The short card of a thing. The rule: place, size, angle and a body's kind are fields; a
 * component the game itself declares is shown whole (it is why the card was opened); every
 * engine part is one line that says what it is. So no engine field at its default takes a row.
 */
/**
 * Whether a part is the game's own: the engine says where the game declares it, or (an
 * engine that says nothing of where) it is none of the engine's.
 */
export function gamesOwn(name: string, declared: ReadonlySet<string> | null): boolean {
  return declared ? declared.has(name) : !ENGINE_PARTS.has(name) && !ENGINE_MORE.has(name);
}

export function shortCard(values: Parts, declared: ReadonlySet<string> | null): ShortCard {
  const number = (c: Parts[number], name: string) => {
    const v = c.fields.find((f) => f.name === name)?.value;
    return v && (v.kind === "number" || v.kind === "int") ? (v.value as number) : null;
  };
  const place: ShortCard["place"] = [];
  let sized = false;
  for (const [component, fields] of PLACE) {
    const part = values.find((c) => c.component === component);
    if (!part) continue;
    const size = component === "Rect" || component === "Sprite";
    // One size: a rectangle's, else a sprite's own (0 is "as its picture is").
    if (size && (sized || !number(part, "w") || !number(part, "h"))) continue;
    sized ||= size;
    for (const field of fields) if (part.fields.some((f) => f.name === field)) place.push([component, field]);
  }
  const isOwn = (name: string) => gamesOwn(name, declared);
  const own = values.filter((c) => isOwn(c.component) && c.fields.length > 0).map((c) => c.component);
  const lines = values
    .filter((c) => !own.includes(c.component))
    // A part the fields above show whole needs no line.
    .filter(
      (c) => !c.fields.length || c.fields.some((f) => !place.some(([pc, pf]) => pc === c.component && pf === f.name)),
    )
    .map((c) => {
      const said = SAYS.map((name) => c.fields.find((f) => f.name === name)?.value)
        .filter((v) => v?.kind === "text" && v.value !== "")
        .map((v) => String(v!.value).split("/").pop()!)
        .slice(0, 1);
      const [w, h] = [number(c, "w"), number(c, "h")];
      if (w && h) said.push(`${+w.toFixed(2)}×${+h.toFixed(2)}`);
      // A map says how many cells it has.
      const rows = c.fields.find((f) => f.name === "rows")?.value;
      if (c.component === "Tilemap" && rows?.kind === "text") {
        const lines = String(rows.value).replace(/\n$/, "").split("\n");
        said.push(`${Math.max(...lines.map((line) => line.length))}×${lines.length}`);
      }
      return { component: c.component, says: said.join(" ") };
    });
  return { place, own, lines };
}

export interface Thing {
  id: string;
  name: string | null;
}

export interface Member {
  id: string;
  /** What tells it from the others of its group: its number in the name, or its place in the list. */
  label: string;
}

export type Row =
  | { kind: "thing"; id: string; label: string; nameless?: boolean }
  | { kind: "group"; key: string; label: string; members: Member[]; picture?: string };

/** `hud_count` as a person writes it: "Hud count". */
export function plainName(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

/** More than one of `name`: "Embers", "Boxes", "Enemies". */
export function plural(name: string): string {
  if (/(s|x|z|ch|sh)$/i.test(name)) return `${name}es`;
  if (/[^aeiou]y$/i.test(name)) return `${name.slice(0, -1)}ies`;
  return `${name}s`;
}

/** What a thing with only the engine's parts is, by what it draws. */
function drawn(parts: readonly string[]): string {
  if (parts.includes("Tilemap")) return "Tile maps";
  if (parts.includes("Sprite")) return "Sprites";
  if (parts.includes("Text")) return "Texts";
  if (parts.includes("Rect")) return "Rectangles";
  if (parts.includes("Camera")) return "Cameras";
  return "Other things";
}

/** A sheet as a person names it: `art/props.png` is "Props". */
const fileName = (picture: string) =>
  plainName((picture.split("#")[0]!.split(/[\\/]/).pop() ?? picture).replace(/\.[a-z0-9]+$/i, ""));

/** A sprite's picture as the store keeps it: the file, and the part of it when it is cut out of a sheet. */
export function pictureOf(picture: string): { path: string; cut: [number, number, number, number] | null } {
  const [path, cut] = picture.split("#");
  const numbers = cut?.split(",").map(Number);
  return { path: path!, cut: numbers?.length === 4 ? (numbers as [number, number, number, number]) : null };
}
/** `ember_12` is one of the "ember"s, number 12. */
const NUMBERED = /^(.*?)[_\-. ]?(\d+)$/;
/** Fewer numbered names than this stay rows of their own. */
const SERIES_MIN = 3;

export function groupThings(
  things: readonly Thing[],
  parts: Readonly<Record<string, readonly string[]>>,
  images: Readonly<Record<string, string>> = {},
  places: Readonly<Record<string, string>> = {},
): Row[] {
  const series = new Map<string, Thing[]>();
  for (const thing of things) {
    const stem = thing.name ? NUMBERED.exec(thing.name)?.[1] : undefined;
    if (!stem) continue;
    // Counted in place: a list copied for each of ninety thousand of one name is never done.
    const of = series.get(stem);
    if (of) of.push(thing);
    else series.set(stem, [thing]);
  }
  const rows: Row[] = [];
  const groups = new Map<string, Extract<Row, { kind: "group" }>>();
  const into = (key: string, label: string, member: Member, picture?: string) => {
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { kind: "group", key, label, members: [], ...(picture ? { picture } : {}) }));
    group.members.push(member);
  };
  // Of a thing's own parts the rarest says most about it: a hero that the kit also marked is a hero.
  const carried = new Map<string, number>();
  for (const thing of things) for (const part of parts[thing.id] ?? []) carried.set(part, (carried.get(part) ?? 0) + 1);
  const telling = (has: readonly string[]) =>
    has
      .filter((part) => !ENGINE_PARTS.has(part))
      .reduce<string | undefined>(
        (best, part) => (best && carried.get(best)! <= carried.get(part)! ? best : part),
        undefined,
      );
  // Sprites are told apart by their picture only when there is more than one picture.
  const pictures = new Set(things.filter((t) => !t.name && images[t.id]).map((t) => images[t.id]!));
  for (const thing of things) {
    if (thing.name) {
      const numbered = NUMBERED.exec(thing.name);
      const stem = numbered?.[1];
      if (stem && (series.get(stem)?.length ?? 0) >= SERIES_MIN) {
        into(`name:${stem}`, plural(stem), { id: thing.id, label: numbered![2]! });
      } else rows.push({ kind: "thing", id: thing.id, label: thing.name });
      continue;
    }
    const has = parts[thing.id] ?? [];
    const own = telling(has);
    const image = images[thing.id];
    if (own) into(`part:${own}`, plural(plainName(own)), { id: thing.id, label: "" });
    // Like things of one name are one row: every cut of a sheet, and pictures of one name, together.
    else if (image && pictures.size > 1)
      into(`image:${fileName(image)}`, fileName(image), { id: thing.id, label: "" }, image);
    else into(`drawn:${drawn(has)}`, drawn(has), { id: thing.id, label: "" });
  }
  // Groups come after the named things, in an order that does not move while the game plays.
  // The only one of its kind is a thing with a name, not a group of one.
  for (const [key, group] of groups) {
    if (group.members.length !== 1 || !key.startsWith("part:")) continue;
    rows.push({ kind: "thing", id: group.members[0]!.id, label: plainName(key.slice("part:".length)) });
    groups.delete(key);
  }
  const sorted = [...groups.values()].sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
  for (const group of sorted) {
    // One number looks like the next: where each stood when first seen tells them apart.
    group.members.forEach((member, i) => {
      if (member.label) return;
      const place = places[member.id];
      member.label = place ? `${i + 1} · ${place}` : String(i + 1);
    });
    // Things of one kind drawn from one sheet show what they look like.
    const sheets = new Set(group.members.map((member) => images[member.id]?.split("#")[0]));
    const first = images[group.members[0]!.id];
    if (!group.picture && first && sheets.size === 1) group.picture = first;
  }
  return [...rows, ...sorted];
}

/** The rows last made, and what they were made of. */
let made: { of: readonly unknown[]; rows: Row[] } | null = null;

/**
 * [`groupThings`] for what the engine last said, made once and shared: seven windows read the
 * rows, and a world of ninety thousand things is grouped once, not once a window.
 */
export function rowsOf(
  things: readonly Thing[],
  parts: Readonly<Record<string, readonly string[]>>,
  images: Readonly<Record<string, string>>,
  places: Readonly<Record<string, string>>,
): Row[] {
  const of = [things, parts, images, places];
  if (!made || made.of.some((was, i) => was !== of[i])) made = { of, rows: groupThings(things, parts, images, places) };
  return made.rows;
}

/** The group a thing is in, when it has no row of its own. */
export function groupOf(rows: readonly Row[], id: string): string | null {
  for (const row of rows) if (row.kind === "group" && row.members.some((m) => m.id === id)) return row.key;
  return null;
}

/** What to call one thing, wherever it is shown alone (the card, the outline). */
export function thingLabel(rows: readonly Row[], id: string): string | null {
  for (const row of rows) {
    if (row.kind === "thing" && row.id === id) return row.label;
    if (row.kind === "group") {
      const member = row.members.find((m) => m.id === id);
      if (member) return `${row.label} · ${member.label}`;
    }
  }
  return null;
}

/** A list of this many rows gets a field to search it. */
export const SEARCH_FROM = 12;

export interface Arranged {
  /** Groups first: they say what the game is made of. */
  groups: Extract<Row, { kind: "group" }>[];
  /** Each thing with a name of its own, by the name the scene gives it: never folded away. */
  singles: Extract<Row, { kind: "thing" }>[];
  /** The list is long enough to be searched. */
  search: boolean;
}

/**
 * The rows as the list shows them: groups, then the single things, every one of them: a
 * game's named things are never folded away. A search shows what matches, a group by its
 * name or by a member.
 */
export function arrangeRows(rows: readonly Row[], query = ""): Arranged {
  const wanted = query.trim().toLowerCase();
  // A name as written ("hud_time") is found by its words too ("hud time").
  const has = (label: string) => {
    const name = label.toLowerCase();
    return name.includes(wanted) || name.replace(/[_-]+/g, " ").includes(wanted);
  };
  let groups = rows.filter((row) => row.kind === "group");
  let singles = rows.filter((row) => row.kind === "thing");
  const search = rows.length >= SEARCH_FROM;
  if (wanted) {
    groups = groups.filter((row) => has(row.label) || row.members.some((member) => has(member.label)));
    singles = singles.filter((row) => has(row.label));
  }
  return { groups, singles, search };
}
