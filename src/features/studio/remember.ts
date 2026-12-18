/**
 * The start screen shows a game as it last looked, and Continue comes back to that moment. The
 * picture, and the moment with what was played to it, are kept when a playing game pauses, now
 * and then while it plays, and when a paused game moves (a step, a seek).
 */
import { keepGamePicture } from "@/platform/gamePictures";
import { call, commands, type EngineMomentNotes } from "@/platform/ipc";
import { useGameTest } from "./gameTest";
import { ownUnrecorded, recordedCount } from "./testRecorded";
import { useTrial } from "./trial";
import { shownCanvas } from "./frames";
import { useStudio } from "./store";
import { keepNotes } from "./keepNotes";
import { useCopies } from "./copies";

/** While playing, and at most this often otherwise. */
export const KEEP_EVERY_MS = 15_000;
const SETTLE_MS = 400;

/** The folder of a project file: what the list of recent games knows a game by. */
export const gameFolder = (projectFile: string) => projectFile.replace(/[\\/][^\\/]*$/, "");

/**
 * What the editor knows of the game now, kept with its moment for the landing. A file with no
 * recorded run played nothing: it is counted apart (`noReplay`), and the game's own run is "the
 * test" only when it has a recording.
 */
export function notes(): EngineMomentNotes {
  const result = useGameTest.getState().result;
  const changes = useTrial.getState().changes;
  const own = useStudio.getState().project?.replace(/^.*[\\/]/, "") ?? null;
  return {
    test: result
      ? {
          passed: result.passed,
          runs: result.runs,
          failed: result.failed,
          noReplay: result.runs - recordedCount(result).played,
          step: result.step,
          line: result.line,
          own: result.own && !ownUnrecorded(result, own),
        }
      : null,
    trial: changes.length,
    trialFile: changes[0]?.path ?? null,
  };
}

export function installPictureKeeping(): () => void {
  let settle: ReturnType<typeof setTimeout> | null = null;
  const keep = () => {
    const { project, phase } = useStudio.getState();
    const canvas = shownCanvas();
    if (!project || phase !== "ready" || !canvas) return;
    keepGamePicture(gameFolder(project), canvas);
    // And what it knows of the game's agents: the change on trial, and what their hands are on.
    void keepNotes(gameFolder(project)).catch(() => {});
    // And the moment itself, with what was played to it, so Continue can come back to it, and
    // what the landing says of the game: its last test, its changes on trial.
    void call(commands.engineKeepMoment(notes())).catch(() => {});
  };
  const timer = setInterval(() => useStudio.getState().playing && keep(), KEEP_EVERY_MS);
  const off = useStudio.subscribe((s, was) => {
    if (s.playing || (s.playing === was.playing && s.step === was.step && s.phase === was.phase)) return;
    // The picture of the new moment is drawn a little after the store hears of it.
    if (settle) clearTimeout(settle);
    settle = setTimeout(keep, SETTLE_MS);
  });
  // The engine's records (the line of landings, the copies' tests, the game's test) are kept as
  // they come, the moment not: what the agents do while the person is away is said on the landing.
  let records: ReturnType<typeof setTimeout> | null = null;
  const keepRecords = () => {
    if (records) clearTimeout(records);
    records = setTimeout(() => {
      const project = useStudio.getState().project;
      if (project) void keepNotes(gameFolder(project)).catch(() => {});
    }, SETTLE_MS);
  };
  const offCopies = useCopies.subscribe((s, was) => {
    if (s.log !== was.log || s.copies !== was.copies) keepRecords();
  });
  const offTest = useGameTest.subscribe((s, was) => s.result !== was.result && keepRecords());
  return () => {
    off();
    offCopies();
    offTest();
    clearInterval(timer);
    if (settle) clearTimeout(settle);
    if (records) clearTimeout(records);
  };
}
