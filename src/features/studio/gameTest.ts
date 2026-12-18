/**
 * The game's own test: the recorded run is played and must come to what the project
 * records. The run is the test: it is tested when the game is up and again once its files
 * are quiet after a change. Its answer is one line at the end of the transport, and a card
 * over the picture when it differs (the first step that differs, the value that differs
 * there and the line of the script that wrote it, Go there and Accept). A failure is also one
 * row in the Problems window. Accept writes what the game comes to now into the project file.
 */
import { create } from "zustand";
import { executeAction } from "@/platform/actions";
import { onEditorEvent } from "@/editor/api";
import { setFileDiagnostics } from "@/editor/lsp/diagnostics";
import { currentEngineSettings } from "@/platform/engineSettings";
import { call, commands, onIdeEvent, type EngineTest } from "@/platform/ipc";
import { writingForThePerson } from "./forThePerson";
import { errorText, projectFolder, relativeTo } from "./model";
import { problemsByFile } from "./problems";
import { useStudio } from "./store";
import { recordedDiff, withRecording } from "./testDiff";

/** The folder in the game that holds its exports (`ide_engine::EXPORTS`). */
const EXPORTS = "export";

/** The producer the Problems window names. */
export const TEST_SOURCE = "test";
/** How long the game's files are quiet after a change before the run is tested again. */
export const AUTO_TEST_MS = 1200;
/** For this long after Accept, the project file changing is the Accept itself. */
const OWN_WRITE_MS = 2000;

interface TestState {
  running: boolean;
  result: EngineTest | null;
  /** The test could not be run: why. */
  failure: string | null;
  /** Another run of the test, pressed in the Tests panel, on screen in the game's own one's place. */
  picked: string | null;
}

export const useGameTest = create<TestState>(() => ({ running: false, result: null, failure: null, picked: null }));

/**
 * The test on screen: the game's own as told, or the run pressed in the Tests panel, in the
 * same shape. A run other than the game's own cannot be gone to (no recording of it is played
 * here) and is `own: false`.
 */
export function shownTest(state: Pick<TestState, "result" | "picked"> = useGameTest.getState()): EngineTest | null {
  const { result, picked } = state;
  const run = picked === null ? undefined : result?.each?.find((one) => one.run === picked);
  if (!result || !run || run.run === result.run) return result;
  const { problem = null, step = null, line, passed } = run;
  // The run's row words: "at step 120: player.Transform.y is 40.0 and was 38.5" is the card's line without its step.
  const said = passed ? line : line.replace(/^at step \d+: /, "");
  // The test's `noReplay` counts its runs with no recording; a run's says whether it is one.
  const noReplay = result.noReplay;
  return { ...result, ...run, noReplay, problem, step, line: said, said: line, own: false, failed: passed ? 0 : 1 };
}

/** Puts the run `run` of the test on screen (the Tests panel's row), or the game's own again. */
export function pickTest(run: string | null): void {
  const { result, picked } = useGameTest.getState();
  useGameTest.setState({ picked: run === picked || run === result?.run ? null : run });
}

/** The file the failure's row is in. */
let shown: string | null = null;
let asked = 0;
/** A test was asked for while one ran: it is run again once that one has answered. */
let testAgain = false;
/** An Accept is on its way (the run it accepts), or when the last one came back. */
let writing: string | null = null;
let wroteAt = -Infinity;
/** The run the last Accept wrote. */
let accepted: string | null = null;

function show(result: EngineTest | null, failure: string | null = null) {
  if (shown !== null) setFileDiagnostics(shown, TEST_SOURCE, []);
  shown = null;
  // A test pressed in the Tests panel stays on screen while the game is tested again, and goes
  // when an answer no longer has it.
  const { picked } = useGameTest.getState();
  const kept = result === null || result.each?.some((run) => run.run === picked) ? picked : null;
  useGameTest.setState({ running: false, result, failure, picked: kept });
  // Placed only in a stretch: the recording may name the step, the value and the line (testDiff.ts).
  if (result && !result.passed && result.own && result.step === null) void fromRecording(result);
  const { project } = useStudio.getState();
  if (!result?.problem || !project) return;
  for (const [path, items] of problemsByFile([result.problem], project)) {
    shown = path;
    setFileDiagnostics(
      path,
      TEST_SOURCE,
      items.map((item) => ({ ...item, source: TEST_SOURCE })),
    );
  }
}

/** The recording's own difference, put in the answer while it is still the one on screen. */
async function fromRecording(result: EngineTest): Promise<void> {
  const named = withRecording(result, await recordedDiff());
  if (named && useGameTest.getState().result === result) show(named);
}

/** The tests were run by something else (a new test saved): their answer is shown as this one's. */
export function testedNow(result: EngineTest) {
  ++asked;
  show(result);
}

/**
 * Plays the recorded runs. `accept` (a run's project file): what the game comes to now in that
 * one run is written into its file as what it is held to from then on.
 */
export async function testGame(accept: string | null = null, take = false): Promise<void> {
  const { project } = useStudio.getState();
  if (!project) return;
  // Asked while a run is on its way: that answer may be of the files before this change, so the
  // game is tested once more when it comes (never dropped, never two at once).
  if (useGameTest.getState().running) {
    if (accept === null) testAgain = true;
    return;
  }
  testAgain = false;
  const mine = ++asked;
  show(null);
  useGameTest.setState({ running: true });
  let result: EngineTest | null = null;
  let failure: string | null = null;
  writing = accept;
  try {
    const asked = call(commands.engineTest(currentEngineSettings().frostPath || null, accept, accept !== null && take));
    // An Accept's files are the person's: the trial waits until they are written and kept.
    result = await (accept !== null ? writingForThePerson(asked) : asked);
  } catch (e) {
    failure = errorText(e);
  }
  if (accept !== null) {
    accepted = accept;
    writing = null;
    wroteAt = performance.now();
  }
  // A change to the files, or another project, made this answer old while it was on its way.
  if (mine !== asked) return;
  if (useStudio.getState().project === project) show(result, failure);
  else show(null);
  if (testAgain && useStudio.getState().project === project) void testGame();
}

/**
 * Undo put an Accept's files back (or Redo wrote them again): they are not the Accept's own
 * writing any more, and the game is tested as it is now.
 */
export function testAfterUndo() {
  accepted = null;
  wroteAt = -Infinity;
  void testGame();
}

/** The value a failing test names, as the engine says it: "hero.Hero.vx is 90.0 and was 100.0". */
export interface TestFinding {
  /** The thing's scene name. */
  thing: string;
  component: string;
  field: string;
  now: string;
  was: string;
}

/** The value in the engine's words of a failure, when it names one field of one thing. */
export function testFinding(line: string): TestFinding | null {
  const found = /^([\w.-]+?)\.([A-Z]\w*)\.(\w+) is (.+?) and was (.+?)(?: \(.*\))?$/.exec(line.trim());
  if (!found) return null;
  const [, thing, component, field, now, was] = found;
  return { thing: thing!, component: component!, field: field!, now: now!, was: was! };
}

/** Where the failing test's value was written: the file and its 0-based line. */
export function testPlace(): { file: string; line: number | null } | null {
  const problem = shownTest()?.problem;
  return problem?.file ? { file: problem.file, line: problem.line } : null;
}

/** Takes the answer away when the game it was about is no longer the one on disk. */
export function installGameTest(): () => void {
  // Escape puts the game's own test on screen again, when another is and nothing typed in takes the key.
  const escape = (event: KeyboardEvent) => {
    const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]");
    if (event.key !== "Escape" || event.defaultPrevented || typing || useGameTest.getState().picked === null) return;
    pickTest(null);
  };
  window.addEventListener("keydown", escape);
  // The run is the test: it is tested when the game is up, and again once its files have
  // been quiet for a moment after a change.
  let soon: ReturnType<typeof setTimeout> | null = null;
  const later = () => {
    if (soon !== null) clearTimeout(soon);
    soon = setTimeout(() => {
      soon = null;
      // The same action as the palette's Test the Game.
      if (useStudio.getState().phase === "ready") void executeAction("studio.game.test");
    }, AUTO_TEST_MS);
  };
  const old = () => {
    asked++;
    const { running, result, failure } = useGameTest.getState();
    if (running || result || failure) show(null);
    later();
  };
  const changed = (paths: readonly string[]) => {
    const { project } = useStudio.getState();
    if (!project) return;
    const folder = projectFolder(project);
    // The engine writes the project file while the Accept runs; word of it may come after.
    const own = writing ?? (performance.now() - wroteAt < OWN_WRITE_MS ? accepted : null);
    const ofTheGame = (path: string) => {
      const inside = relativeTo(folder, path);
      // What the editor and other tools keep beside the game (folders named with a dot) is not the
      // game, and neither are its exports: the engine's test passes over its `export` folder.
      if (inside === null || inside.split("/").some((part) => part.startsWith("."))) return false;
      if (inside.split("/")[0] === EXPORTS) return false;
      // An Accept writes its run's file and the run's pictures (`shots/NAME.png` beside it).
      const pictures = own === null ? null : `${own.slice(0, own.lastIndexOf("/") + 1)}shots/`;
      return !(own !== null && (path === project || inside === own || inside.startsWith(pictures!)));
    };
    if (paths.some(ofTheGame)) old();
  };
  const offEditor = onEditorEvent((e) => {
    if (e.type === "docSaved") changed([e.path]);
  });
  const offFiles = onIdeEvent("fsChanged", (e) => changed([...e.created, ...e.modified, ...e.removed]));
  const offGame = useStudio.subscribe((s, prev) => {
    if (s.project !== prev.project) old();
    else if (s.phase === "ready" && prev.phase !== "ready") later();
  });
  return () => {
    offEditor();
    offFiles();
    offGame();
    window.removeEventListener("keydown", escape);
    useGameTest.setState({ picked: null });
    old();
    if (soon !== null) clearTimeout(soon);
    soon = null;
    writing = null;
    accepted = null;
    wroteAt = -Infinity;
  };
}
