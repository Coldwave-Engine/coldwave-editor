/**
 * The game's things as the engine lists them, page by page (the host's `engine_entities_paged`,
 * crates/ide-engine/src/named.rs): a game opened shows its first things as soon as the engine
 * has answered their page, and the rest arrive behind while the person already picks among
 * them. How many there are is the engine's count (`world.revision`), said once it is known;
 * until then the list says it is reading, and while pages arrive, how many of them it has.
 */
import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";
import { call, commands, type EngineEntity } from "@/platform/ipc";

/** The list being read: the engine's count once known, and how many things have come. */
export const useListPages = create<{ count: number | null; have: number; reading: boolean }>(() => ({
  count: null,
  have: 0,
  reading: false,
}));

let lists = 0;
let waiting: (() => void)[] = [];
/** The whole list is being read now: a longer question about the picture waits for it. */
export const listing = (): boolean => lists > 0;

/** The whole list is about to be read (a game opening shows its picture first): `listing` until the answer is called. */
export function listSoon(): () => void {
  lists++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--lists > 0) return;
    const go = waiting;
    waiting = [];
    for (const then of go) then();
  };
}

/**
 * Done once no whole list is being read. The engine answers one question at a time: one about
 * the whole picture costs it as much as the world is large (6 s for 100,000 things at load 55,
 * round eleven), and asked while the list's pages were read, every page after it waited that long.
 * A hold is let go once its list is read, never after what waits for it (the store's
 * `refreshGame` reads the picked thing's box after the list, under its own hold).
 */
export function afterList(): Promise<void> {
  return lists === 0 ? Promise.resolve() : new Promise((then) => waiting.push(then));
}

/** The engine's count of things, said with the world's revision (null until it is). */
export function countKnown(count: number | null) {
  useListPages.setState({ count });
}

/**
 * The whole list of things, read in pages; `onPage` is given the things come so far after each
 * page (a new array each time, the engine's order), unless it is null. Done when every thing
 * the engine said there were has come.
 */
export function readPaged(onPage: ((soFar: EngineEntity[]) => void) | null): Promise<EngineEntity[]> {
  // Only a list shown page by page says how far it is: a list read again behind one on screen
  // (a playing game's) changes nothing a person sees until it is whole.
  const shown = onPage !== null;
  if (shown) useListPages.setState({ have: 0, reading: true });
  return new Promise<EngineEntity[]>((resolve, reject) => {
    let all: EngineEntity[] = [];
    let total: number | null = null;
    const done = () => {
      if (total === null || all.length < total) return;
      if (shown) useListPages.setState({ have: all.length, reading: false });
      resolve(all);
    };
    const channel = new Channel<EngineEntity[]>();
    channel.onmessage = (page) => {
      all = all.concat(page);
      if (shown) useListPages.setState({ have: all.length });
      onPage?.(all);
      done();
    };
    call(commands.engineEntitiesPaged(channel)).then(
      (count) => {
        // Every page is sent before the answer, but it may be heard after it.
        total = count;
        done();
      },
      (e: unknown) => {
        if (shown) useListPages.setState({ reading: false });
        reject(e);
      },
    );
  });
}
