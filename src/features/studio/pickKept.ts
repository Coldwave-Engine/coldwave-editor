/**
 * Which thing stays picked when the game's things are read again. The engine's ids are only
 * good for one loading of the game: loaded again from its files, the same id may be another
 * thing. A thing is the same thing by its name.
 */
interface Thing {
  id: string;
  name: string | null;
  /** The scene file the thing is written in, when the engine says. */
  file?: string | null;
}

/**
 * The picked thing in the things as just read: itself; or the thing that now has its name (made
 * again, or the game loaded again, it is the same thing under a new id); or none. Never another
 * thing: an id that now belongs to a thing known before under another id is not the pick.
 */
export function pickKept(selection: string | null, before: readonly Thing[], now: readonly Thing[]): string | null {
  if (!selection) return null;
  const was = before.find((e) => e.id === selection);
  const there = now.find((e) => e.id === selection);
  const name = was?.name ?? null;
  const byName = () => (name ? (now.find((e) => e.name === name)?.id ?? null) : null);
  if (!there) return byName();
  if (!was || there.name === name) return selection;
  // The id holds another name. A thing that had that name before, under another id, has taken
  // the id: the game was loaded again. Otherwise the picked thing was given a new name.
  // So has a thing written in another scene file than the picked one was.
  const taken = there.name !== null && before.some((e) => e.id !== selection && e.name === there.name);
  const elsewhere = (there.file ?? null) !== (was.file ?? null);
  return taken || elsewhere || there.name === null ? byName() : selection;
}
