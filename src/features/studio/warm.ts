/**
 * The first picture of a game waits for the graphics device to build every pipeline the game
 * is drawn with: seconds in a city, the first time a machine sees its shaders. An engine that
 * says how far it is (`game.warm`: `ready` of `of` built, answered at once) is asked that
 * until they are all built, before the picture is asked, so the Game view says real progress
 * where it said only the seconds gone. The picture is asked after: the engine answers one
 * command at a time, and a picture asked before would hold the door until the last was built.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";

export interface Warmth {
  ready: number;
  of: number;
}

/** How far the pipelines are, while the first picture waits for them; null otherwise. */
export const useWarm = create<{ warm: Warmth | null }>(() => ({ warm: null }));

const POLL_MS = 100;
/** No longer than this: past it the picture is asked, and waits for the rest itself. */
const MOST_MS = 120_000;

/** The asking now under way: pictures asked together wait for the one asking, not each their own. */
let asking: Promise<void> | null = null;

/**
 * Asks how far the pipelines are until every one is built, the game goes (`still` false) or
 * the engine cannot say (an engine before `game.warm`, a machine with no graphics adapter).
 */
export function warmUp(still: () => boolean): Promise<void> {
  asking ??= poll(still).finally(() => (asking = null));
  return asking;
}

async function poll(still: () => boolean): Promise<void> {
  const until = Date.now() + MOST_MS;
  try {
    while (still() && Date.now() < until) {
      // oxlint-disable-next-line no-await-in-loop -- a poll: waits between checks until the condition holds or time runs out
      const said = JSON.parse(await call(commands.engineRead("game.warm", "{}"))) as { ready?: unknown; of?: unknown };
      if (typeof said.ready !== "number" || typeof said.of !== "number") return;
      useWarm.setState({ warm: { ready: said.ready, of: said.of } });
      if (said.ready >= said.of) return;
      // oxlint-disable-next-line no-await-in-loop -- a poll: waits between checks until the condition holds or time runs out
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
  } catch {
    // The engine cannot say how far it is: the picture is asked, and the line says the seconds.
  } finally {
    useWarm.setState({ warm: null });
  }
}
