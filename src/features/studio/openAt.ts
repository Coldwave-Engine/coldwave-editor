/**
 * Opening a game at a moment, asked by the start screen before the game opens and kept until
 * the game in that folder is running: a step of its recorded run (a card pressed where its
 * run was scrubbed to: `game.seek` on the project's own recording, as `frost run` reaches it),
 * or the moment it was left (Continue: what was played then, played again). A game opened
 * otherwise forgets the ask.
 */
import type { Action } from "@/platform/actions";
import { gameFolder } from "./remember";
import { comeBack, seekRecorded } from "./scrub";
import { useStudio } from "./store";

let asked: { folder: string; step: number | "left"; at?: number } | null = null;

const plain = (folder: string) => folder.replace(/[\\/]+$/, "");

/** The game in `folder`, once it runs, goes to `step` of its recorded run. */
export function openAtRecordedStep(folder: string, step: number) {
  asked = { folder: plain(folder), step };
  follow(useStudio.getState());
}

/**
 * The game in `folder`, once it runs, comes back to the moment it was left, or to `at`, an
 * earlier step of the same session (a moment pressed on the landing).
 */
export function openWhereLeft(folder: string, at?: number) {
  asked = { folder: plain(folder), step: "left", ...(at !== undefined ? { at } : null) };
  follow(useStudio.getState());
}

/**
 * The game that runs now takes the ask when it is the one asked for. Asked of a game that is
 * not the one running, the ask waits for the next to open (`opened`), and a different one
 * opening then forgets it.
 */
function follow(s: { phase: string; project: string | null }, opened = false) {
  if (!asked || s.phase !== "ready" || !s.project) return;
  const { folder, step, at } = asked;
  if (gameFolder(s.project) !== folder) {
    if (opened) asked = null;
    return;
  }
  asked = null;
  if (step === "left") void comeBack(at);
  else if (step > 0) void seekRecorded(step);
}

export function installOpenAt(): () => void {
  return useStudio.subscribe((s, was) => {
    if (s.phase !== was.phase || s.project !== was.project) follow(s, true);
  });
}

/** Test helper. */
export function resetOpenAt() {
  asked = null;
}

const asObject = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** The start screen's two asks of a game about to open, as actions (the Studio's list takes them in). */
export function openingActions(): Action[] {
  return [
    {
      id: "studio.game.openAtRecordedStep",
      title: "Open a game at a step of its recorded run",
      description:
        "Argument: { folder, step }. The game in that folder, once it runs, is put at that step of the run its project file records, as the engine plays it with no window.",
      category: "Game",
      hidden: true,
      run: ({ arg }) => {
        const at = asObject(arg);
        if (typeof at?.folder === "string" && typeof at.step === "number") openAtRecordedStep(at.folder, at.step);
      },
    },
    {
      id: "studio.game.openWhereLeft",
      title: "Open a game where it was left",
      description:
        "Argument: { folder }, and `step`: an earlier moment of the same session. The game in that folder, once it runs, comes back to the moment it was left: what was played then is played again from its start. A game whose files changed since cannot come to the same moment and stays at its start.",
      category: "Game",
      hidden: true,
      run: ({ arg }) => {
        const at = asObject(arg);
        if (typeof at?.folder === "string") openWhereLeft(at.folder, typeof at.step === "number" ? at.step : undefined);
      },
    },
  ];
}
