/**
 * A thing of the game looked up by its id or its name, in an index made once for each list of
 * things the engine sent: a selector that runs at each change of the store (each picture of a
 * playing game) costs the same with a hundred thousand things as with ten, where searching the
 * list cost each of them a pass over every thing.
 */
interface Named {
  id: string;
  name: string | null;
}

const indexes = new WeakMap<readonly Named[], { byId: Map<string, Named>; byName: Map<string, Named> }>();

function indexOf(things: readonly Named[]) {
  let index = indexes.get(things);
  if (!index) {
    index = { byId: new Map(), byName: new Map() };
    for (const thing of things) {
      index.byId.set(thing.id, thing);
      // The first of a name, as a search from the list's start finds it.
      if (thing.name !== null && !index.byName.has(thing.name)) index.byName.set(thing.name, thing);
    }
    indexes.set(things, index);
  }
  return index;
}

/** The thing with this id, as `things.find((e) => e.id === id)` finds it. */
export function thingById<T extends Named>(things: readonly T[], id: string | null | undefined): T | undefined {
  return id == null ? undefined : (indexOf(things).byId.get(id) as T | undefined);
}

/** The first thing with this name, as `things.find((e) => e.name === name)` finds it. */
export function thingNamed<T extends Named>(things: readonly T[], name: string | null | undefined): T | undefined {
  return name == null ? undefined : (indexOf(things).byName.get(name) as T | undefined);
}
