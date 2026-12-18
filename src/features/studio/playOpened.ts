/**
 * The one rule for when a game starts playing by itself: when the person asked for it to play,
 * not only to open it. "Make it and play" asks it of the game it makes, and "Open and run" of
 * the game it lets run (a maintainer's decision of 8 Dec 2026); a game opened any other way
 * stands at its start. Either says so before the game is opened, or looked at again; the wish
 * holds for the next game opened only, and not at all when that is another game.
 *
 * The wish is kept until that game is ready: the open is looked at while the engine may still
 * be starting it, and the game plays the moment it is ready, however much later that is.
 */
import { onlyRead } from "./onlyRead";
import { play, startGame, useStudio, type StudioState } from "./store";

/** The folder of the game to play as soon as it is opened and runs; null: none. */
let wished: string | null = null;
let watching: (() => void) | null = null;

const slashes = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");
const inFolder = (file: string, folder: string) => slashes(file).startsWith(`${slashes(folder)}/`);

function forget(): void {
  wished = null;
  watching?.();
  watching = null;
}

/** What the store now says of the wished game: it plays once ready; another game ends the wish. */
function look(s: Pick<StudioState, "project" | "phase" | "playing">): void {
  // Between two games (the store emptied as the next is looked for) nothing is known yet.
  if (wished === null || s.project === null) return;
  if (!inFolder(s.project, wished) || onlyRead()) return forget();
  if (s.phase !== "ready") return;
  forget();
  if (!s.playing) void play();
}

/** The game in `folder` is to play once it is opened and runs. */
export function playWhenOpened(folder: string): void {
  forget();
  wished = folder;
  watching = useStudio.subscribe(look);
}

/**
 * A game was opened: when it is the one wished for it plays, started first where games are
 * set not to start on opening. One opened only to read, or one that does not start, is left.
 * One the engine is still starting plays once it is ready.
 */
export async function playIfWished(): Promise<void> {
  if (wished === null) return;
  const { project, phase, problem } = useStudio.getState();
  if (project === null || !inFolder(project, wished) || onlyRead()) return forget();
  if (phase === "stopped" && problem) return forget();
  if (phase === "stopped") await startGame();
  look(useStudio.getState());
}
