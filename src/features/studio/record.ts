/**
 * Recording a run and naming it as a test, as the published frame does it ("Record a run,
 * and name it as a test"): Record starts the game again from step 0 and plays it with the
 * person's keys; Stop recording keeps the run (the door holds its keys from then on, whatever
 * the game does meanwhile) and asks for a name; Save the test writes it beside the game's own,
 * holds it to what the run comes to and runs the tests again. Throw away keeps nothing.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { writingForThePerson } from "./forThePerson";
import { shownCanvas } from "./frames";
import { testedNow } from "./gameTest";
import { errorText } from "./model";
import { pause, play, resetGame, setKeyboard, useStudio } from "./store";

/** A moment of the run kept as a picture of the test; `png` is what the rail showed there. */
export interface Shot {
  step: number;
  png: string | null;
}

export type RecordPhase = "idle" | "recording" | "naming" | "saving";

interface RecordState {
  phase: RecordPhase;
  /** How many steps the kept run is. */
  steps: number;
  name: string;
  /** A recording already on disk, kept in place when its test is named. */
  source?: string | null;
  /** The moments picked, besides the end. */
  shots: Shot[];
  /** The run's last picture. */
  end: string | null;
  /** What went wrong saving or keeping the run, in the engine's words. */
  failure: string | null;
  /** What was last done with a run, said in the dock line: saved, or thrown away. */
  done: { saved: string | null; steps: number; shots: number; passed: boolean; source?: string | null } | null;
}

const idle: Pick<RecordState, "phase" | "steps" | "shots" | "end" | "failure" | "source"> = {
  phase: "idle",
  source: null,
  steps: 0,
  shots: [],
  end: null,
  failure: null,
};

/** The picture on screen, small: what a shot of the test looks like in the dialog. */
function thumb(): string | null {
  const shown = shownCanvas();
  if (!shown || !shown.width) return null;
  const small = document.createElement("canvas");
  small.width = 168;
  small.height = Math.round((168 * shown.height) / shown.width);
  const g = small.getContext("2d");
  if (!g) return null;
  g.imageSmoothingEnabled = false;
  g.drawImage(shown, 0, 0, small.width, small.height);
  return small.toDataURL("image/png");
}

export const useRecord = create<RecordState>(() => ({ ...idle, name: "", done: null }));

/** How long what was done with a run stays the dock line's news. */
const DONE_MS = 4500;
let doneTimer: ReturnType<typeof setTimeout> | null = null;

/** What was done with a run is said for a moment, then the dock line has other news again. */
function finished(done: RecordState["done"]) {
  useRecord.setState({ ...idle, done });
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = setTimeout(() => useRecord.setState({ done: null }), DONE_MS);
}

/** A test's name as it may be written: letters, digits, `-` and `_`, lower case. */
export function testName(typed: string): string {
  return typed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

/** The first free name of the kind `run_2`, given the names of the tests there are. */
export function freshName(taken: readonly string[]): string {
  for (let n = 1; ; n++) {
    const name = `run_${n}`;
    if (!taken.includes(name)) return name;
  }
}

/** The moments to keep pictures of: each once, inside the run, in order; the end is always kept. */
export function shotSteps(shots: readonly Shot[], steps: number): number[] {
  return [...new Set(shots.map((s) => s.step))].filter((s) => s > 0 && s < steps).sort((a, b) => a - b);
}

/** Record this run: the game from step 0, playing, with the keys the person's. */
export async function startRecording(): Promise<void> {
  const state = useRecord.getState();
  if (state.phase === "recording" || state.phase === "saving") return;
  if (state.phase === "naming") void call(commands.engineDropRun()).catch(() => {});
  useRecord.setState({ ...idle, phase: "recording", done: null });
  await resetGame();
  if (useStudio.getState().phase !== "ready") {
    useRecord.setState({ ...idle });
    return;
  }
  setKeyboard(true);
  await play();
}

/** Stop recording: the run is kept as it stands, and asks for a name. */
export async function stopRecording(): Promise<void> {
  if (useRecord.getState().phase !== "recording") return;
  await pause();
  try {
    const steps = await call(commands.engineKeepRun());
    useRecord.setState({
      phase: "naming",
      steps,
      // A name already taken is said so on Save, in the door's words.
      name: freshName([]),
      shots: [],
      end: thumb(),
      failure: null,
    });
  } catch (e) {
    useRecord.setState({ ...idle, failure: errorText(e) });
  }
}

/** The record button: starts a run, or stops the one being recorded. */
export function toggleRecording(): Promise<void> {
  return useRecord.getState().phase === "recording" ? stopRecording() : startRecording();
}

export function nameTest(typed: string) {
  useRecord.setState({ name: typed, failure: null });
}

/** A picture of the moment on the rail, as one of the test's. */
export function addShot() {
  const { phase, steps, shots } = useRecord.getState();
  const step = useStudio.getState().step;
  if (phase !== "naming" || step <= 0 || step >= steps || shots.some((s) => s.step === step)) return;
  useRecord.setState({ shots: [...shots, { step, png: thumb() }].sort((a, b) => a.step - b.step) });
}

export function removeShot(step: number) {
  useRecord.setState({ shots: useRecord.getState().shots.filter((s) => s.step !== step) });
}

/** Save the test: written beside the game's own, held to the run, and the tests run again. */
export async function saveTest(): Promise<void> {
  const { phase, name, shots, steps, source } = useRecord.getState();
  const clean = testName(name);
  if (phase !== "naming") return;
  if (!clean) {
    useRecord.setState({ failure: "A test needs a name." });
    return;
  }
  useRecord.setState({ phase: "saving", name: clean, failure: null });
  const picked = shotSteps(shots, steps);
  try {
    // The test's files are the person's: the door keeps them as written, never on trial.
    const tested = await writingForThePerson(call(commands.engineSaveTest(clean, picked)));
    testedNow(tested);
    finished({ saved: clean, steps, shots: picked.length + 1, passed: tested.passed, source });
  } catch (e) {
    useRecord.setState({ phase: "naming", failure: errorText(e) });
  }
}

/** Throw away: nothing is kept. */
export async function dropRun(): Promise<void> {
  if (useRecord.getState().phase !== "naming") return;
  finished({ saved: null, steps: 0, shots: 0, passed: false });
  await call(commands.engineDropRun()).catch(() => {});
}

/** Test helper. */
export function resetRecord() {
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = null;
  useRecord.setState({ ...idle, name: "", done: null });
}
