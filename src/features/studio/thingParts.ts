/**
 * What the game's things are made of, asked of the engine by the part and never by the thing:
 * how many things have each part (`world.query` with `limit: 0` answers a count and no rows),
 * then which things have it, as a list of ids. A part most things have is listed the other way
 * round, by the few things without it, and a part every thing has is not listed at all. So a
 * world of ninety thousand things costs about as many requests as the engine has parts, where
 * one request a thing (`world.get`) kept the engine's door shut for minutes.
 *
 * The pictures of the sprites come the same way, in one answer for all of them.
 */

/** One read of the engine: a command that only reads, its parameters, its answer. */
export type Read = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export interface PartOf {
  name: string;
  /** How many things have it. */
  count: number;
  /** `ids` are the things WITHOUT the part: every other thing has it. */
  rest: boolean;
  ids: string[];
}

export interface ThingParts {
  /** How many things the game has. */
  total: number;
  /** The parts some thing has, in the order the engine lists its parts. */
  parts: PartOf[];
}

/** Things may be made between a count and its list: the list is asked with room for these. */
const ROOM = 256;

interface Queried {
  total?: unknown;
  entities?: { id?: unknown; name?: unknown; components?: Record<string, Record<string, unknown> | undefined> }[];
}

const totalOf = (said: unknown): number => {
  const total = (said as Queried | null)?.total;
  return typeof total === "number" ? total : 0;
};

const idsOf = (said: unknown): string[] =>
  ((said as Queried | null)?.entities ?? []).flatMap((e) => (typeof e.id === "string" ? [e.id] : []));

/** How many things the game has now: one small answer, whatever the world's size. */
export async function thingCount(read: Read): Promise<number> {
  return totalOf(await read("world.query", { limit: 0 }));
}

/**
 * Which things have which of the parts `names`. The counts are asked together (each is a line
 * of text); the lists one after another, so a playing game's pictures go between them.
 */
export async function readThingParts(read: Read, names: readonly string[]): Promise<ThingParts> {
  const [total, ...counts] = await Promise.all([
    thingCount(read),
    ...names.map(async (name) => totalOf(await read("world.query", { with: [name], fields: [], limit: 0 }))),
  ]);
  const parts: PartOf[] = [];
  for (const [i, name] of names.entries()) {
    const count = counts[i]!;
    if (count === 0) continue;
    if (count >= total!) {
      parts.push({ name, count, rest: true, ids: [] });
      continue;
    }
    const rest = count * 2 > total!;
    const said = rest
      ? // oxlint-disable-next-line no-await-in-loop -- one engine request at a time, in order, on the game's one session
        await read("world.query", { without: [name], fields: [], limit: total! - count + ROOM })
      : // oxlint-disable-next-line no-await-in-loop -- one engine request at a time, in order, on the game's one session
        await read("world.query", { with: [name], fields: [], limit: count + ROOM });
    parts.push({ name, count, rest, ids: idsOf(said) });
  }
  return { total: total!, parts };
}

/**
 * The parts of each of `things`, by id, in the order of `said.parts`. Things made of the same
 * parts share one list: ninety thousand things of five kinds are five lists.
 */
export function partsByThing(things: readonly string[], said: ThingParts): Record<string, string[]> {
  const at = new Map<string, number>();
  things.forEach((id, i) => at.set(id, i));
  const words = Math.max(1, Math.ceil(said.parts.length / 32));
  const has = new Uint32Array(things.length * words);
  said.parts.forEach((part, p) => {
    const [word, bit] = [p >>> 5, 1 << (p & 31)];
    if (part.rest) for (let i = 0; i < things.length; i++) has[i * words + word]! |= bit;
    for (const id of part.ids) {
      const i = at.get(id);
      if (i === undefined) continue;
      if (part.rest) has[i * words + word]! &= ~bit;
      else has[i * words + word]! |= bit;
    }
  });
  const lists = new Map<string, string[]>();
  const by: Record<string, string[]> = {};
  things.forEach((id, i) => {
    const mine = has.subarray(i * words, (i + 1) * words);
    const key = mine.join();
    let list = lists.get(key);
    if (!list) {
      list = said.parts.filter((_, p) => (mine[p >>> 5]! & (1 << (p & 31))) !== 0).map((part) => part.name);
      lists.set(key, list);
    }
    by[id] = list;
  });
  return by;
}

/**
 * The parts of each of `things` as the engine listed them with the list (`world.entities` with
 * `parts`), in the order it declares them; things of the same parts share one list, as
 * `partsByThing` gives them. Null when a thing came without its parts (an engine before them):
 * they are asked by the part then.
 */
export function listedParts(
  things: readonly { id: string; parts?: string[] | null }[],
): Record<string, string[]> | null {
  const lists = new Map<string, string[]>();
  const by: Record<string, string[]> = {};
  for (const thing of things) {
    if (!thing.parts) return null;
    const key = thing.parts.join();
    let list = lists.get(key);
    if (!list) lists.set(key, (list = thing.parts));
    by[thing.id] = list;
  }
  return by;
}

const SPRITE_FIELDS = ["image", "src_x", "src_y", "src_w", "src_h"] as const;

/**
 * The picture each sprite draws, by id: its file, and `#x,y,w,h` when it is cut out of a sheet
 * (the cut tells the sprites of one sheet apart). `count` is how many things have a Sprite.
 */
export async function readPictures(read: Read, count: number): Promise<Record<string, string>> {
  const pictures: Record<string, string> = {};
  if (count === 0) return pictures;
  const said = (await read("world.query", {
    with: ["Sprite"],
    fields: SPRITE_FIELDS.map((field) => `Sprite.${field}`),
    limit: count + ROOM,
  })) as Queried | null;
  for (const e of said?.entities ?? []) {
    const sprite = e.components?.Sprite;
    const image = sprite?.image;
    if (typeof e.id !== "string" || typeof image !== "string" || !image) continue;
    const [x, y, w, h] = SPRITE_FIELDS.slice(1).map((field) => {
      const value = sprite?.[field];
      return typeof value === "number" ? value : 0;
    });
    pictures[e.id] = w! > 0 && h! > 0 ? `${image}#${x},${y},${w},${h}` : image;
  }
  return pictures;
}
