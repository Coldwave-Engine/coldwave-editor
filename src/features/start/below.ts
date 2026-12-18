/**
 * A folder opened that is not a game itself (a repository whose game is
 * `harbor/harbor.toml`): the games inside it, three levels down (within.ts). One is opened,
 * with its project file, and the start screen says so in one line, and the window once the
 * game is in it. Several are offered to choose from, the one chosen before for that folder
 * first. None: that is said with what to do about it, never a dead end.
 */
import { create } from "zustand";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { call, commands, type EngineBrokenProject } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { notifications } from "@/workbench/contributions";
import { chosenWithin, gamesWithin, keepWithin, type GameWithin } from "./within";

/** The upstream action that opens a folder as File › Open does once one is picked (in this window, from the start screen). */
const OPEN_PATH_ACTION = "file.openProjectPath";
/** The game's own action that finds the game in the open folder again (studio's): it then starts on the file chosen. */
const DETECT_ACTION = "studio.game.detect";

/** A project file that is not valid TOML: its name and path, the line, and the reader's words. */
export type BrokenProject = EngineBrokenProject;

interface Below {
  /** "Opened harbor/harbor.toml": said once a game inside was opened. */
  note: string | null;
  /** Several games inside: the folder asked about (its path, and as the screen says it), to choose from. */
  choice: { root: string; folder: string; games: GameWithin[]; chosen: { folder: string; file: string } | null } | null;
  /**
   * No game inside: the folder asked about, to make one in or to choose another. Or its project
   * file is there but is not valid TOML (`broken`): that is said with its line, and it is opened
   * to mend, never a new game made over it.
   */
  none: { root: string; folder: string; broken?: BrokenProject | null } | null;
}

export const useBelow = create<Below>(() => ({ note: null, choice: null, none: null }));

/** "harbor/harbor.toml": a game inside, as the screen names it. */
export function gameName(game: Pick<GameWithin, "under" | "file">): string {
  return game.under ? `${game.under}/${game.file}` : game.file;
}

/**
 * Opens `game`: its folder as the game's, with its project file, and says so. The choice is
 * kept for the folder it was found in, so that folder offers it first next time.
 */
export function openWithin(root: string, game: GameWithin): void {
  const note = tx`Opened ${gameName(game)}`;
  keepWithin(root, game);
  useBelow.setState({ note, choice: null, none: null });
  // After the question about the folder above has been answered "open nothing": one opening at a time.
  setTimeout(() => {
    void (async () => {
      await executeAction(OPEN_PATH_ACTION, game.folder);
      // The folder opens with the file it opens with; another one of its files is chosen once it is open.
      const listed = await call(commands.engineProjectFiles(game.folder)).catch(() => null);
      if (listed?.open && listed.open !== game.file && (await opened(game.folder))) {
        // Kept in the folder by the engine door, so a restart and the start screen open it so too.
        await call(commands.engineChooseProjectFile(game.file)).catch(() => {});
        await executeAction(DETECT_ACTION);
      }
      notifications().notify({ level: "info", title: note, key: `start.below:${game.folder}` });
    })();
  }, 0);
}

/**
 * What the start screen does with a folder: true when it is not a game itself and has been
 * answered for here (one game inside opened, several offered, or none said with what to do);
 * false for a folder that is a game, which opens as it is.
 */
export async function lookBelow(path: string, folder: string): Promise<boolean> {
  const games = await gamesWithin(path);
  if (games.some((g) => g.under === "")) return false;
  if (games.length === 0) {
    const broken = (await call(commands.engineProjectFiles(path)).catch(() => null))?.broken ?? null;
    useBelow.setState({ note: null, choice: null, none: { root: path, folder, broken } });
    return true;
  }
  if (games.length === 1) {
    openWithin(path, games[0]!);
    return true;
  }
  // The one chosen before for this folder first, while it is still there.
  const kept = chosenWithin(path);
  const before = kept && games.find((g) => g.folder === kept.folder && g.file === kept.file);
  const offered = before ? [before, ...games.filter((g) => g !== before)] : games;
  useBelow.setState({
    note: null,
    none: null,
    choice: { root: path, folder, games: offered, chosen: before ? kept : null },
  });
  return true;
}

/** Whether the folder is opened as the window's project within a while (the trust question may come first). */
function opened(folder: string, ms = 60_000): Promise<boolean> {
  if (useProject.getState().project?.root === folder) return Promise.resolve(true);
  return new Promise((done) => {
    const timer = setTimeout(() => {
      off();
      done(false);
    }, ms);
    const off = useProject.subscribe((s) => {
      if (s.project?.root !== folder) return;
      clearTimeout(timer);
      off();
      done(true);
    });
  });
}

/** Forgets what was said of the last folder asked about. */
export function forgetBelow(): void {
  useBelow.setState({ note: null, choice: null, none: null });
}
