/**
 * What each player held since the game's start, as the engine recorded it (`input.history`,
 * read through `engine_input`): the timeline's Input row. Read again when the game stops at
 * a step, and once a second while it plays; an engine that cannot say leaves the row empty.
 */
import { create } from "zustand";
import { call, commands, type EngineInputRun } from "@/platform/ipc";
import type { InputValue } from "./keyboard";
import { kept } from "./settled";
import { useStudio } from "./store";

export const useInput = create<{ runs: EngineInputRun[] }>(() => ({ runs: [] }));

/** While the game plays, the record is read again this often. */
const PLAYING_MS = 1000;

let asked = 0;

/** Reads the record again; an answer older than one asked after it is dropped. */
export async function readInput(): Promise<void> {
  const mine = ++asked;
  const runs = await call(commands.engineInput()).catch(() => null);
  if (mine !== asked) return;
  if (useStudio.getState().phase !== "ready") {
    useInput.setState({ runs: [] });
    return;
  }
  // Read once a second while playing: a record as it was is the one held, and draws nothing.
  if (runs) useInput.setState((s) => ({ runs: kept(s.runs, runs) }));
}

/** Keeps the Input row in step with the game. */
export function installInput(): () => void {
  let playing: ReturnType<typeof setInterval> | null = null;
  const stopPlaying = () => {
    if (playing) clearInterval(playing);
    playing = null;
  };
  const off = useStudio.subscribe((s, was) => {
    if (s.phase !== "ready") {
      stopPlaying();
      if (useInput.getState().runs.length) useInput.setState({ runs: [] });
      return;
    }
    if (s.playing && !playing) playing = setInterval(() => void readInput(), PLAYING_MS);
    if (!s.playing) stopPlaying();
    if (!s.playing && (s.step !== was.step || was.playing || was.phase !== "ready" || s.project !== was.project)) {
      void readInput();
    }
  });
  return () => {
    off();
    stopPlaying();
  };
}

/** Sends changed held values together; callers can wait until every live key is released. */
export async function sendInputChanges(
  changes: readonly InputValue[],
  refused: (error: unknown) => void,
): Promise<void> {
  await Promise.all(
    changes.map((input) => call(commands.engineSetInput(input.player, input.action, input.value)).catch(refused)),
  );
}
