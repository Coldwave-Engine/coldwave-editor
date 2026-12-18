/**
 * While the game plays, the Inspector and the Scene keep up with it: the selected entity is
 * read again up to ten times a second (only while the Inspector shows and something is
 * selected), and the entity list twice a second. The sound requests are read twice a second,
 * and at every tick while the game is heard (`sound.ts`), so a sound comes soon after the
 * game asks. A read still on its way is never doubled, so a slow engine is asked less often, not more.
 */
import { useHearing } from "./sound";
import { refreshEntities, refreshSelection, refreshSounds, useStudio } from "./store";

export const SELECTION_READ_MS = 100;
/** The entity list and the sound requests are read on every fifth tick. */
const ENTITY_READ_TICKS = 5;

export function installLiveReads(inspectorShows: () => boolean): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  let ticks = 0;
  let reading = false;
  let listing = false;
  let hearing = false;
  const tick = () => {
    const state = useStudio.getState();
    if (!state.playing) return;
    ticks++;
    if (state.selection === null || !inspectorShows()) {
      if (state.live) useStudio.setState({ live: false });
    } else if (!reading) {
      reading = true;
      void refreshSelection().finally(() => (reading = false));
    }
    if (ticks % ENTITY_READ_TICKS === 0 && !listing) {
      listing = true;
      void refreshEntities().finally(() => (listing = false));
    }
    if ((useHearing.getState().on || ticks % ENTITY_READ_TICKS === 0) && !hearing) {
      hearing = true;
      void refreshSounds().finally(() => (hearing = false));
    }
  };
  const stop = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const follow = (playing: boolean) => {
    if (playing === (timer !== null)) return;
    stop();
    ticks = 0;
    if (playing) timer = setInterval(tick, SELECTION_READ_MS);
  };
  const off = useStudio.subscribe((s) => follow(s.playing));
  follow(useStudio.getState().playing);
  return () => {
    off();
    stop();
  };
}
