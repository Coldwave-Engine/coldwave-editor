/**
 * The game's things, read sparingly: the list of them, what the nameless ones are made of and
 * where the ones in view stand. The engine answers one command at a time and the picture is
 * one of them, so nothing here is asked once a thing, and what is as long as the world is
 * asked no more often than a share of the engine's time allows (`sparing.ts`). The session
 * itself is `store.ts`.
 */
import { call, commands, type EngineEntity } from "@/platform/ipc";
import { drawersOf, readCameras } from "./drawers";
import { countKnown, listing, listSoon, readPaged, useListPages } from "./listPages";
import { sparing } from "./sparing";
import { game, useStudio } from "./store";
import { listedParts, partsByThing, readPictures, readThingParts, thingCount, type Read } from "./thingParts";

const set = (patch: Parameters<typeof game.set>[0]) => game.set(patch);

/** One read of the engine, its parameters and its answer as values. */
const read: Read = async (method, params) =>
  JSON.parse(await call(commands.engineRead(method, JSON.stringify(params)))) as unknown;

/**
 * The whole list of things, and what they are made of, are each read sparingly while the game
 * plays: neither takes more than a share of the engine's time, which is the picture's.
 */
let listRead = sparing();
let partsRead = sparing();
/** Things were seen that are not yet known by their parts: their share of the time had not come. */
let partsOwed = false;
/** Of a playing game's time, the list may take a twentieth when the count of things changed, a hundredth when it did not. */
const LIST_SHARE_CHANGED = 20;
const LIST_SHARE_SAME = 100;
const PARTS_SHARE = 20;

/**
 * The world's revision the list on screen was read at (`world.revision`: another whenever a
 * thing is made or let go, gains or loses a part, or is named, never when a value is written):
 * while it holds, a playing game's list is not read at all. Null when unknown.
 */
let listedAt: string | null = null;
/** This engine says no revision (an engine before it): the things are counted instead. */
let noRevision = false;

/** Another game: what the last one's reads cost says nothing of this one's. */
export function forgetThingCosts() {
  [listRead, partsRead, partsOwed, listedAt, noRevision] = [sparing(), sparing(), false, null, false];
  placing.clear();
  useListPages.setState({ count: null, have: 0, reading: false });
}

/** The world's revision now, in a line; null from an engine that says none. */
async function revisionNow(): Promise<string | null> {
  if (noRevision) return null;
  try {
    const said = (await read("world.revision", {})) as { revision?: unknown; count?: unknown } | null;
    // The engine's own count of things comes with it: what the list will have once it is read.
    if (typeof said?.count === "number") countKnown(said.count);
    if (typeof said?.revision === "string") return said.revision;
  } catch {
    // An engine before world.revision: counted from now on.
  }
  noRevision = true;
  return null;
}

export { listing, listSoon } from "./listPages";

/**
 * The whole list of things, timed: what it cost says how soon a playing game is asked it again.
 * The world's revision is asked first, so the list is known to be at least as new as it, and its
 * count said. It comes in pages (listPages.ts): while the list on screen is empty (a game just
 * opened) each page is shown as it comes, so the first things can be picked while the engine
 * reads the rest; a list on screen stays as it is until the new one is whole.
 */
export async function readList(): Promise<EngineEntity[]> {
  const read = listSoon();
  try {
    const at = await revisionNow();
    const mine = game.generation();
    const shown = useStudio.getState().entities.length === 0 ? showPage(mine) : null;
    const listed = await listRead.run(() => readPaged(shown));
    listedAt = at;
    return listed;
  } finally {
    read();
  }
}

/**
 * Shows the things come so far, with what draws each, while they are this game's. Pages that
 * came while one was being drawn are drawn once, as the newest: each draw is of the whole list so
 * far. An engine that answers a page in a few milliseconds (r542) has all thirteen pages of
 * 100,000 things out in a fifth of a second; drawn one by one, each longer than the last, the
 * app's list was whole 25 s after the game opened, its count moving 1.1 s to 4.2 s a page.
 */
function showPage(mine: number) {
  let drawn = Promise.resolve();
  let newest: EngineEntity[] = [];
  return (soFar: EngineEntity[]) => {
    newest = soFar;
    drawn = drawn.then(async () => {
      if (soFar !== newest) return;
      const drawers = await drawersOf(soFar);
      // A later page, another game, or the list already whole and set: this page is not shown.
      if (mine !== game.generation() || useStudio.getState().entities.length >= soFar.length) return;
      set({ entities: soFar, drawers });
    });
  };
}

/**
 * What the nameless things are made of, and the pictures of the nameless sprites; the named
 * ones are called by their names. Asked by the part, in about as many requests as the engine
 * has parts (`thingParts.ts`), never one request a thing. `whole` reads them although every
 * nameless thing is known (the game was loaded again, a part was put on by hand); without it
 * only a list with a thing not yet known is read, and while the game plays not more often
 * than its share.
 */
export async function loadHints(mine: number, entities: EngineEntity[], whole = false): Promise<void> {
  const nameless = entities.filter((e) => !e.name).map((e) => e.id);
  const { hints: known, places: knownPlaces, components, playing } = useStudio.getState();
  const fresh = nameless.some((id) => !known[id]);
  const gone = Object.keys(known).length !== nameless.length;
  let hints = known;
  let images = useStudio.getState().images;
  partsOwed = false;
  if (nameless.length === 0) {
    if (gone) [hints, images] = [{}, {}];
  } else if (fresh && !whole && playing && !partsRead.due(PARTS_SHARE)) {
    partsOwed = true;
  } else if (whole || fresh) {
    try {
      [hints, images] = await partsRead.run(async () => {
        // The engine listed each thing's parts with the list: nothing more to ask but the pictures.
        const listed = listedParts(entities);
        const said = listed
          ? null
          : await readThingParts(
              read,
              components.map((c) => c.name),
            );
        const sprites = listed
          ? entities.filter((e) => e.parts?.includes("Sprite")).length
          : (said!.parts.find((part) => part.name === "Sprite")?.count ?? 0);
        const pictures = await readPictures(read, sprites);
        const images: Record<string, string> = {};
        for (const id of nameless) if (pictures[id]) images[id] = pictures[id];
        if (!listed) return [partsByThing(nameless, said!), images];
        const hints: Record<string, string[]> = {};
        for (const id of nameless) hints[id] = listed[id]!;
        return [hints, images];
      });
    } catch {
      // An engine that cannot say: the nameless things are told apart by nothing.
    }
  } else if (gone && !fresh) {
    // Only things that went: what is known of the rest stays, asking nothing.
    const kept: Record<string, string[]> = {};
    for (const id of nameless) kept[id] = known[id]!;
    hints = kept;
  }
  const cameras = await readCameras();
  if (mine !== game.generation()) return;
  const sameCameras = cameras.join() === useStudio.getState().cameras.join();
  if (!sameCameras) set({ cameras });
  if (hints === known) return;
  // Where a thing stood when first seen stays with it for as long as it is in the game.
  const places: Record<string, string> = {};
  for (const id of Object.keys(knownPlaces)) if (hints[id]) places[id] = knownPlaces[id]!;
  set({ hints, images, places });
}

/** Things whose place is being asked: asked once. */
const placing = new Set<string>();

/**
 * Where nameless things stand, for the rows that show them: asked for the things in view (an
 * open group's rows, the picked thing), never for a whole world. A place once seen is kept:
 * it tells one row of a group from the next, it does not follow the thing.
 */
export async function seePlaces(ids: readonly string[]): Promise<void> {
  const mine = game.generation();
  const { hints, places: known } = useStudio.getState();
  const wanted = ids.filter((id) => hints[id] && known[id] === undefined && !placing.has(id));
  if (wanted.length === 0) return;
  for (const id of wanted) placing.add(id);
  const seen: Record<string, string> = {};
  await Promise.all(
    wanted.map(async (id) => {
      const values = await call(commands.engineEntity(id)).catch(() => null);
      const at = values?.find((c) => c.component === "Transform")?.fields ?? [];
      const [px, py] = ["x", "y"].map((name) => at.find((f) => f.name === name)?.value);
      if ((px?.kind === "number" || px?.kind === "int") && (py?.kind === "number" || py?.kind === "int"))
        seen[id] = `${Math.round(px.value ?? 0)}, ${Math.round(py.value ?? 0)}`;
    }),
  );
  for (const id of wanted) placing.delete(id);
  if (mine !== game.generation() || Object.keys(seen).length === 0) return;
  set({ places: { ...useStudio.getState().places, ...seen } });
}

/**
 * The entity list again while the game plays: scripts spawn and remove entities. The engine is
 * first asked the world's revision, a line: while it is the one the list was read at, nothing
 * was made, removed or named, and the list is not read at all; when it moved, the list (as
 * long as the world, in pages) is read when its share of the engine's time allows, a twentieth.
 * An engine that says no revision is asked how many things there are instead, and the list
 * read at a twentieth when the count changed, a hundredth when it did not (things made and
 * removed in equal number). A small game's list costs so little that this is every time it is
 * asked. A paused game's list is always read.
 */
export async function refreshEntities(paused = false): Promise<void> {
  const mine = game.generation();
  let entities: EngineEntity[];
  try {
    if (!paused) {
      // A list already on its way is the list: megabytes are not asked for twice at once.
      if (listing()) return;
      const revision = await revisionNow();
      if (revision !== null && revision === listedAt) {
        if (partsOwed) void loadHints(mine, useStudio.getState().entities);
        return;
      }
      // An engine that cannot count is taken to have changed.
      const count = revision === null ? await thingCount(read).catch(() => null) : null;
      const same = count === useStudio.getState().entities.length;
      if (!listRead.due(same ? LIST_SHARE_SAME : LIST_SHARE_CHANGED)) return;
    }
    entities = await readList();
  } catch {
    return; // the play loop reports a game that stopped
  }
  const state = useStudio.getState();
  if (mine !== game.generation() || (!state.playing && !paused)) return;
  const before = state.entities;
  if (
    entities.length === before.length &&
    entities.every((e, i) => e.id === before[i]!.id && e.name === before[i]!.name)
  ) {
    if (partsOwed) void loadHints(mine, before);
    return;
  }
  const drawers = await drawersOf(entities);
  if (mine !== game.generation()) return;
  const kept = game.pickedIn(entities);
  const also = keptAlso(state.also, kept, entities);
  set(
    kept
      ? { entities, drawers, selection: kept, also }
      : { entities, drawers, selection: null, also: [], values: [], live: false },
  );
  // Made again under its name: its values are read from the thing it now is.
  if (kept && kept !== state.selection) void game.loadSelection();
  void loadHints(mine, entities);
  // Other things may be another scene: the game's script loaded it.
  void game.readScene(mine);
}

/** The other picked things that are still in the game, while the picked one is. */
export function keptAlso(also: string[], kept: string | null, entities: EngineEntity[]): string[] {
  if (!kept || also.length === 0) return [];
  const living = new Set(entities.map((e) => e.id));
  return also.filter((id) => living.has(id));
}
