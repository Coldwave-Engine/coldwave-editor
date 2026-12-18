/**
 * Find anything (⌘K), as the frame orders it: one query, five kinds of answer in this order,
 * each kind a few: the things of the scene (by name, group, or a value they hold), the lines
 * of the game's scripts and scenes, its assets, the editor's actions, and its settings. With
 * no query: a few things, assets and actions, and no lines or settings. Nothing here knows
 * the page or the engine.
 */

export interface FoundThing {
  id: string;
  name: string;
  /** Its group in the list ("actors"), or "" when it has none. */
  group: string;
  /** The scene file it is written in, and the line of its table there (from 1). */
  scene: string;
  line: number | null;
  /** What draws it: a picture, or anything else. */
  drawn: "image" | "thing";
  /** Its values a query may match, as "field value". */
  values: string[];
}

export interface FoundSource {
  /** The file as the game names it. */
  file: string;
  text: string;
}

export interface FoundAsset {
  path: string;
  icon: "image" | "sound" | "text";
  /** What it is, in a few words ("art · 12 × 17", "sounds · 0.2 s"). */
  says: string;
  /** What uses it, in a word ("on hero", "chest.luau:13"). */
  usedBy: string;
  /** The same without the "on": the thing's name, or the line that plays it. */
  user: string;
  /** When its file last changed, as the assets say it ("today 09:05"); "" when not known. */
  changed: string;
}

export interface FoundAction {
  id: string;
  title: string;
  key: string | null;
  description: string;
}

export interface FoundSetting {
  title: string;
  /** What it is now ("on", "5 actions"). */
  now: string;
  /** Where it is written ("game.toml:24"), or "". */
  place: string;
  description: string;
  /** The action that turns it or opens it, when one does. */
  action?: string;
  /** A switch: on or off, which ↵ turns the other way. */
  on?: boolean;
  /** A switch that cannot be turned in this game (Grid with no tiles): ↵ does nothing. */
  idle?: boolean;
  /** Where it is written, opened by ↵, with the lines shown in the preview (from 1). */
  at?: { file: string; line: number; lines: string[] };
}

export type Found =
  | { kind: "thing"; thing: FoundThing; said: string }
  | { kind: "line"; file: string; line: number; text: string }
  | { kind: "asset"; asset: FoundAsset }
  | { kind: "action"; action: FoundAction }
  | { kind: "setting"; setting: FoundSetting };

export type Section = { head: "Things" | "Scripts and lines" | "Assets" | "Actions" | "Settings"; found: Found[] };

export interface Sources {
  things: readonly FoundThing[];
  sources: readonly FoundSource[];
  assets: readonly FoundAsset[];
  actions: readonly FoundAction[];
  settings: readonly FoundSetting[];
}

/** How many of each kind, with a query and without. */
const MOST = {
  things: [5, 4],
  lines: [0, 5],
  assets: [2, 3],
  actions: [3, 4],
  settings: [0, 3],
} as const;

export function findAll(query: string, from: Sources): Section[] {
  const q = query.trim().toLowerCase();
  const has = (text: string) => !q || text.toLowerCase().includes(q);
  const most = (kind: keyof typeof MOST) => MOST[kind][q ? 1 : 0];
  const out: Section[] = [];

  // Things: a match in the name first, then in the group, then in a value they hold.
  const things = from.things
    .map((thing) => {
      const value = q ? thing.values.find(has) : undefined;
      const rank = has(thing.name) ? 0 : thing.group && has(thing.group) ? 1 : value ? 2 : -1;
      return { thing, value, rank };
    })
    .filter((x) => x.rank >= 0)
    .sort((a, b) => (a.rank === 0 ? 0 : 1) - (b.rank === 0 ? 0 : 1))
    .slice(0, most("things"));
  if (things.length)
    out.push({
      head: "Things",
      found: things.map(({ thing, value, rank }) => ({
        kind: "thing",
        thing,
        said:
          rank === 2 && value ? value : [thing.group, thing.scene.replace(/\.toml$/, "")].filter(Boolean).join(" · "),
      })),
    });

  // Lines of the scripts and scenes: only for a query, comments left out. The scripts first,
  // and every file that has the words gets its first line in before any file gets a second:
  // a name a scene writes many times never hides the scripts that use it.
  if (q) {
    const hits = [...from.sources]
      .sort((a, b) => Number(!a.file.endsWith(".luau")) - Number(!b.file.endsWith(".luau")))
      .map((source) => {
        const found: Found[] = [];
        const all = source.text.split("\n");
        for (let i = 0; i < all.length && found.length < most("lines"); i++) {
          const line = all[i]!;
          if (!line.trim() || /^\s*(--|#)/.test(line) || !has(line)) continue;
          found.push({ kind: "line", file: source.file, line: i + 1, text: line.trim() });
        }
        return found;
      });
    const taken = hits.map(() => 0);
    for (let round = 0, count = 0; count < most("lines"); round++) {
      const before = count;
      hits.forEach((found, i) => {
        if (count >= most("lines") || !found[round]) return;
        taken[i] = round + 1;
        count += 1;
      });
      if (count === before) break;
    }
    const lines = hits.flatMap((found, i) => found.slice(0, taken[i]));
    if (lines.length) out.push({ head: "Scripts and lines", found: lines });
  }

  const assets = from.assets.filter((a) => has(a.path.replace(/^.*\//, ""))).slice(0, most("assets"));
  if (assets.length) out.push({ head: "Assets", found: assets.map((asset) => ({ kind: "asset", asset })) });

  const actions = from.actions.filter((a) => has(a.title)).slice(0, most("actions"));
  if (actions.length) out.push({ head: "Actions", found: actions.map((action) => ({ kind: "action", action })) });

  if (q) {
    const settings = from.settings.filter((s) => has(s.title) || has(s.now)).slice(0, most("settings"));
    if (settings.length)
      out.push({ head: "Settings", found: settings.map((setting) => ({ kind: "setting", setting })) });
  }
  return out;
}

/** The text with each place the query is, marked: pieces, the found ones `true`. */
export function marked(text: string, query: string): [string, boolean][] {
  const q = query.trim().toLowerCase();
  if (!q) return [[text, false]];
  const out: [string, boolean][] = [];
  let at = 0;
  const low = text.toLowerCase();
  for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, at)) {
    if (i > at) out.push([text.slice(at, i), false]);
    out.push([text.slice(i, i + q.length), true]);
    at = i + q.length;
  }
  if (at < text.length) out.push([text.slice(at), false]);
  return out;
}

/** One part of a thing as the engine reads it: its fields and their values. */
export interface PartValues {
  component: string;
  fields: readonly { name: string; value: { kind: string; value: unknown } }[];
}

/**
 * What the preview says under a thing's name, as the frame does for one: where it is, what
 * draws it, the game's own part (its script's file when the engine says where it is declared)
 * with its values, and its body. `own` tells the game's own parts from the engine's.
 */
export function thingFacts(
  parts: readonly PartValues[],
  own: (component: string) => boolean,
  fileOf: (component: string) => string | null,
): { name: string; value: string; asName?: true; marker?: true }[] {
  const part = (name: string) => parts.find((p) => p.component === name);
  const get = (p: PartValues | undefined, field: string) => p?.fields.find((f) => f.name === field)?.value.value;
  const num = (p: PartValues | undefined, field: string) => {
    const v = get(p, field);
    return typeof v === "number" ? v : null;
  };
  const size = (w: number | null, h: number | null) => (w && h ? `${w} × ${h}` : "");
  const out: { name: string; value: string; asName?: true; marker?: true }[] = [];
  const at = part("Transform");
  const [x, y] = [num(at, "x"), num(at, "y")];
  if (x !== null && y !== null) out.push({ name: "Position", value: `${x.toFixed(1)}, ${y.toFixed(1)}` });
  const sprite = part("Sprite");
  const rect = part("Rect");
  const text = part("Text");
  if (sprite) {
    const cut = size(num(sprite, "src_w"), num(sprite, "src_h")) || size(num(sprite, "w"), num(sprite, "h"));
    out.push({ name: "Image", value: [String(get(sprite, "image") ?? ""), cut].filter(Boolean).join(" · ") });
  } else if (rect) out.push({ name: "Shape", value: size(num(rect, "w"), num(rect, "h")) });
  else if (text) out.push({ name: "Text", value: String(get(text, "text") ?? "") });
  const mine = parts.filter((p) => own(p.component));
  if (!mine.length) out.push({ name: "Script", value: "none" });
  for (const p of mine.slice(0, 2)) {
    const values = p.fields.map((f) => `${f.name} ${String(f.value.value)}`).join(" · ");
    // Named as the inspector names it, or by its script's file when a script declares it; a
    // part with no values of its own is a marker, and says so.
    const file = fileOf(p.component);
    const name = file?.endsWith(".luau") ? file : p.component;
    out.push(
      values ? { name, value: values, asName: true } : { name, value: "Marker: no fields", asName: true, marker: true },
    );
  }
  const body = part("Body");
  const collider = part("Collider");
  if (body || collider) {
    const shape = collider ? [get(collider, "shape"), size(num(collider, "w"), num(collider, "h"))] : [];
    out.push({ name: "Body", value: [get(body, "kind"), ...shape].filter(Boolean).join(" · ") });
  }
  return out;
}
